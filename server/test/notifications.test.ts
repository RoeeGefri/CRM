import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { createNotification } from '../src/notifications/service.js';
import { adminAgent, buildFlow, loginAs, makeUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => pool.end());

describe('stage 5: notifications', () => {
  it('create, list (own only), unread count, open, mark all read', async () => {
    const a = await adminAgent();
    const { flow } = await buildFlow(a);
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן' })).body;
    const ev = (await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id })).body;
    const dana = await makeUser('dana@gmail.com', 2, 'דנה');
    const n1 = await createNotification({ user_id: dana.id, text: 'דני לא אישר את התור', event_id: ev.id });
    expect(n1.customer_id).toBe(dani.id); // filled from the event
    const n2 = await createNotification({ user_id: dana.id, text: 'לקוח חדש', customer_id: dani.id });
    await createNotification({ user_id: dana.id, text: 'כללי' });
    await createNotification({ user_id: 1, text: 'למנהל' });

    const u = await loginAs('dana@gmail.com');
    const list = (await u.get('/api/notifications')).body;
    expect(list.map((n: any) => n.text)).toEqual(['כללי', 'לקוח חדש', 'דני לא אישר את התור']);
    expect((await u.get('/api/notifications/unread-count')).body.count).toBe(3);

    expect((await u.post(`/api/notifications/${n1.id}/open`)).body.link).toBe(`/events/${ev.id}`);
    expect((await u.post(`/api/notifications/${n2.id}/open`)).body.link).toBe(`/customers/${dani.id}`);
    expect((await u.get('/api/notifications/unread-count')).body.count).toBe(1);
    expect((await u.post('/api/notifications/read-all')).body.marked).toBe(1);
    expect((await u.get('/api/notifications/unread-count')).body.count).toBe(0);
    // admin still has 1 unread: read-all only touches the user's own
    expect((await a.get('/api/notifications/unread-count')).body.count).toBe(1);
  });

  it("opening someone else's notification is an error", async () => {
    const a = await adminAgent();
    await makeUser('dana@gmail.com');
    const n = await createNotification({ user_id: 1, text: 'x' });
    const u = await loginAs('dana@gmail.com');
    expect((await u.post(`/api/notifications/${n.id}/open`)).status).toBe(403);
    expect((await a.post(`/api/notifications/${n.id}/open`)).status).toBe(200);
  });

  it('inactive user is an error; event of another customer is an error', async () => {
    const a = await adminAgent();
    const off = await makeUser('off@gmail.com');
    await pool.query('UPDATE crm_user SET is_active = false WHERE id = $1', [off.id]);
    await expect(createNotification({ user_id: off.id, text: 'x' })).rejects.toMatchObject({ code: 'user_inactive' });
    const { flow } = await buildFlow(a);
    const c1 = (await a.post('/api/customers').send({ first_name: 'א', last_name: 'א' })).body;
    const c2 = (await a.post('/api/customers').send({ first_name: 'ב', last_name: 'ב' })).body;
    const ev = (await a.post('/api/events').send({ customer_id: c1.id, flow_id: flow.id })).body;
    await expect(createNotification({ user_id: 1, text: 'x', customer_id: c2.id, event_id: ev.id })).rejects.toMatchObject({
      code: 'event_other_customer',
    });
  });
});
