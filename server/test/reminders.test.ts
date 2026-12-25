import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { fireDueReminders } from '../src/reminders/service.js';
import { adminAgent, buildFlow, loginAs, makeUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => pool.end());

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
// makes a reminder due without waiting for it
const makeDue = (id: number) => pool.query("UPDATE crm_reminder SET remind_at = now() - interval '1 second' WHERE id = $1", [id]);

async function setup() {
  const a = await adminAgent();
  const { flow } = await buildFlow(a);
  const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן' })).body;
  const ev = (await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id })).body;
  await makeUser('dana@gmail.com', 2, 'דנה');
  const dana = await loginAs('dana@gmail.com');
  return { a, dana, dani, ev };
}

describe('stage 7: reminders', () => {
  it('add: an event fills in the customer, a plain reminder has neither, a past time is an error', async () => {
    const { a, dana, dani, ev } = await setup();
    const r1 = await dana.post('/api/reminders').send({ notes: 'להתקשר לדני', remind_at: inHours(24), event_id: ev.id });
    expect(r1.status).toBe(201);
    expect(r1.body).toMatchObject({ customer_id: dani.id, event_id: ev.id, status: 1, user_id: 2 });
    const r2 = await dana.post('/api/reminders').send({ notes: 'להזמין דפים', remind_at: inHours(48) });
    expect(r2.body).toMatchObject({ customer_id: null, event_id: null });
    expect((await dana.post('/api/reminders').send({ notes: 'x', remind_at: inHours(-1) })).body.error).toBe('past_date');
    expect((await dana.post('/api/reminders').send({ notes: ' ', remind_at: inHours(1) })).body.error).toBe('required');
    expect((await dana.post('/api/reminders').send({ notes: 'x' })).body.error).toBe('required');
    const other = (await a.post('/api/customers').send({ first_name: 'רונית', last_name: 'לוי' })).body;
    const mix = await dana.post('/api/reminders').send({ notes: 'x', remind_at: inHours(1), customer_id: other.id, event_id: ev.id });
    expect(mix.body.error).toBe('event_other_customer');
  });

  it('my reminders: own only, waiting by default, by customer, the nearest first', async () => {
    const { a, dana, dani, ev } = await setup();
    const add = async (u: typeof a, notes: string, h: number, extra = {}) =>
      (await u.post('/api/reminders').send({ notes, remind_at: inHours(h), ...extra })).body;
    await add(dana, 'רחוקה', 48, { customer_id: dani.id });
    await add(dana, 'קרובה', 2);
    const gone = await add(dana, 'בוטלה', 3, { event_id: ev.id });
    await add(a, 'של המנהל', 1);
    await dana.post(`/api/reminders/${gone.id}/cancel`);
    const notes = async (q = '') => (await dana.get(`/api/reminders${q}`)).body.map((r: any) => r.notes);
    expect(await notes()).toEqual(['קרובה', 'רחוקה']);
    expect(await notes(`?customer_id=${dani.id}`)).toEqual(['רחוקה']);
    expect(await notes('?status=3')).toEqual(['בוטלה']);
    expect(await notes(`?status=all&event_id=${ev.id}`)).toEqual(['בוטלה']);
    expect(await notes('?status=all')).toEqual(['קרובה', 'בוטלה', 'רחוקה']);
  });

  it("someone else's reminder can't be updated or canceled, not even by an admin", async () => {
    const { a, dana } = await setup();
    const r = (await dana.post('/api/reminders').send({ notes: 'x', remind_at: inHours(1) })).body;
    expect((await a.patch(`/api/reminders/${r.id}`).send({ notes: 'y' })).status).toBe(403);
    expect((await a.post(`/api/reminders/${r.id}/cancel`)).status).toBe(403);
    expect((await a.get('/api/reminders?status=all')).body).toEqual([]);
  });

  it('fire: a notification with the notes, customer and event, only once', async () => {
    const { dana, dani, ev } = await setup();
    const r = (await dana.post('/api/reminders').send({ notes: 'להתקשר לדני', remind_at: inHours(1), event_id: ev.id })).body;
    expect(await fireDueReminders()).toBe(0); // not due yet
    await makeDue(r.id);
    const [x, y] = await Promise.all([fireDueReminders(), fireDueReminders()]); // two servers at once
    expect(x + y).toBe(1);
    expect(await fireDueReminders()).toBe(0);
    const list = (await dana.get('/api/notifications')).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ text: 'להתקשר לדני', customer_id: dani.id, event_id: ev.id, reminder_id: r.id, run_id: null });
    expect((await dana.post(`/api/notifications/${list[0].id}/open`)).body.link).toBe(`/events/${ev.id}`);
    expect((await dana.get('/api/reminders?status=2')).body.map((q: any) => q.id)).toEqual([r.id]);
  });

  it('a plain reminder: the notification opens the reminder', async () => {
    const { dana } = await setup();
    const r = (await dana.post('/api/reminders').send({ notes: 'להזמין דפים', remind_at: inHours(1) })).body;
    await makeDue(r.id);
    await fireDueReminders();
    const [n] = (await dana.get('/api/notifications')).body;
    expect((await dana.post(`/api/notifications/${n.id}/open`)).body.link).toBe(`/reminders/${r.id}`);
  });

  it('a canceled reminder does not fire; a new time returns it (and a fired one) to waiting', async () => {
    const { dana } = await setup();
    const r = (await dana.post('/api/reminders').send({ notes: 'x', remind_at: inHours(1) })).body;
    expect((await dana.post(`/api/reminders/${r.id}/cancel`)).body.status).toBe(3);
    await makeDue(r.id);
    expect(await fireDueReminders()).toBe(0);
    // notes alone don't bring it back
    expect((await dana.patch(`/api/reminders/${r.id}`).send({ notes: 'y' })).body).toMatchObject({ notes: 'y', status: 3 });
    expect((await dana.patch(`/api/reminders/${r.id}`).send({ remind_at: inHours(-2) })).body.error).toBe('past_date');
    expect((await dana.patch(`/api/reminders/${r.id}`).send({ remind_at: inHours(2) })).body.status).toBe(1);
    await makeDue(r.id);
    expect(await fireDueReminders()).toBe(1);
    expect((await dana.post(`/api/reminders/${r.id}/cancel`)).body.error).toBe('not_waiting');
    expect((await dana.patch(`/api/reminders/${r.id}`).send({ remind_at: inHours(3) })).body.status).toBe(1);
    await makeDue(r.id);
    expect(await fireDueReminders()).toBe(1);
    expect((await dana.get('/api/notifications')).body).toHaveLength(2);
  });

  it('update: links can change and be cleared; a deactivated user gets nothing until active again', async () => {
    const { dana, dani, ev } = await setup();
    const r = (await dana.post('/api/reminders').send({ notes: 'x', remind_at: inHours(1), event_id: ev.id })).body;
    expect((await dana.patch(`/api/reminders/${r.id}`).send({ event_id: null })).body).toMatchObject({ event_id: null, customer_id: dani.id });
    expect((await dana.patch(`/api/reminders/${r.id}`).send({ customer_id: null })).body.customer_id).toBeNull();
    expect((await dana.patch(`/api/reminders/${r.id}`).send({ event_id: ev.id })).body.customer_id).toBe(dani.id);
    await makeDue(r.id);
    await pool.query('UPDATE crm_user SET is_active = false WHERE id = 2');
    expect(await fireDueReminders()).toBe(0);
    await pool.query('UPDATE crm_user SET is_active = true WHERE id = 2');
    expect(await fireDueReminders()).toBe(1);
  });
});
