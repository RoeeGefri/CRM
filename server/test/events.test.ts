import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { adminAgent, buildFlow, loginAs, makeUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => pool.end());

async function setup() {
  const a = await adminAgent();
  const f = await buildFlow(a);
  const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן' })).body;
  return { a, ...f, dani };
}

describe('stage 3: events', () => {
  it('open event: history row 1 with the start state; start may be omitted when there is one', async () => {
    const { a, flow, open, dani } = await setup();
    const r = await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ current_state_id: open.id, current_state_name: 'פתוחה', customer_id: dani.id });
    const h = (await a.get(`/api/events/${r.body.id}/history`)).body;
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ seq: 1, to_state_name: 'פתוחה', from_state_id: null });
  });

  it('open event errors: not a start state, inactive flow, start needed with several starts', async () => {
    const { a, flow, work, dani } = await setup();
    const bad = await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id, start_state_id: work.id });
    expect(bad.status).toBe(400);
    await a.post(`/api/flows/${flow.id}/states`).send({ name: 'הפניה', is_start: true });
    // the new start state is unreachable-safe (it is a start), flow stays active
    const need = await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id });
    expect(need.body.error).toBe('start_required');
    await a.patch(`/api/flows/${flow.id}`).send({ is_active: false });
    const off = await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id });
    expect(off.body.error).toBe('flow_inactive');
  });

  it('a customer may have several open events in the same flow', async () => {
    const { a, flow, dani } = await setup();
    await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id });
    await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id });
    expect((await a.get(`/api/events/by-customer/${dani.id}`)).body).toHaveLength(2);
  });

  it('move only along a transition; seq continues', async () => {
    const { a, flow, work, closed, dani } = await setup();
    const ev = (await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id })).body;
    const noWay = await a.post(`/api/events/${ev.id}/move`).send({ to_state_id: closed.id });
    expect(noWay.status).toBe(400);
    const m = await a.post(`/api/events/${ev.id}/move`).send({ to_state_id: work.id });
    expect(m.body).toMatchObject({ seq: 2, to_state_id: work.id });
    const e = (await a.get(`/api/events/${ev.id}`)).body;
    expect(e.current_state_name).toBe('בטיפול');
    expect(e.next_states.map((s: any) => s.name).sort()).toEqual(['בהמתנה', 'סגורה'].sort());
  });

  it('undo walks back; opening row cannot be undone; seq counts canceled rows', async () => {
    const { a, flow, work, closed, wait, dani } = await setup();
    const ev = (await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id })).body;
    await a.post(`/api/events/${ev.id}/move`).send({ to_state_id: work.id });
    await a.post(`/api/events/${ev.id}/move`).send({ to_state_id: closed.id });
    let u = await a.post(`/api/events/${ev.id}/undo`);
    expect(u.body).toMatchObject({ seq: 3, is_canceled: true });
    expect((await a.get(`/api/events/${ev.id}`)).body.current_state_name).toBe('בטיפול');
    u = await a.post(`/api/events/${ev.id}/undo`);
    expect(u.body.seq).toBe(2);
    expect((await a.get(`/api/events/${ev.id}`)).body.current_state_name).toBe('פתוחה');
    u = await a.post(`/api/events/${ev.id}/undo`);
    expect(u.status).toBe(400);
    expect(u.body.error).toBe('nothing_to_undo');
    // next move gets seq 4 (after canceled 2 and 3)
    const m = await a.post(`/api/events/${ev.id}/move`).send({ to_state_id: work.id });
    expect(m.body.seq).toBe(4);
    await a.post(`/api/events/${ev.id}/move`).send({ to_state_id: wait.id });
    const h = (await a.get(`/api/events/${ev.id}/history`)).body;
    expect(h.map((r: any) => [r.seq, r.from_state_name, r.to_state_name, r.is_canceled])).toEqual([
      [1, null, 'פתוחה', false],
      [2, 'פתוחה', 'בטיפול', true],
      [3, 'בטיפול', 'סגורה', true],
      [4, 'פתוחה', 'בטיפול', false],
      [5, 'בטיפול', 'בהמתנה', false],
    ]);
    expect(h[1].canceled_by_name).toBe('Admin');
  });

  it('search events by flow and current state', async () => {
    const { a, flow, open, work, dani } = await setup();
    const e1 = (await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id })).body;
    await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id });
    await a.post(`/api/events/${e1.id}/move`).send({ to_state_id: work.id });
    const s = (filters: unknown) => a.post('/api/events/search').send({ filters });
    const inWork = (await s([{ field: 'flow_id', value: flow.id }, { field: 'current_state_id', value: work.id }])).body;
    expect(inWork.map((e: any) => e.id)).toEqual([e1.id]);
    expect((await s([{ field: 'current_state_id', value: open.id }])).body).toHaveLength(1);
    // after undo, the event is back in "open"
    await a.post(`/api/events/${e1.id}/undo`);
    expect((await s([{ field: 'current_state_id', value: open.id }])).body).toHaveLength(2);
    expect((await s([{ field: 'bad', value: 1 }])).status).toBe(400);
  });

  it('change owner: set, replace, remove; inactive user is an error', async () => {
    const { a, flow, dani } = await setup();
    const dana = await makeUser('dana@gmail.com', 2, 'דנה');
    const off = await makeUser('off@gmail.com', 2, 'off');
    await pool.query('UPDATE crm_user SET is_active = false WHERE id = $1', [off.id]);
    const ev = (await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id, owner_user_id: dana.id })).body;
    expect(ev.owner_name).toBe('דנה');
    expect((await a.patch(`/api/events/${ev.id}/owner`).send({ owner_user_id: off.id })).status).toBe(400);
    const none = await a.patch(`/api/events/${ev.id}/owner`).send({ owner_user_id: null });
    expect(none.body.owner_user_id).toBeNull();
    // a regular user can change owners and see the active users list
    const u = await loginAs('dana@gmail.com');
    expect((await u.patch(`/api/events/${ev.id}/owner`).send({ owner_user_id: dana.id })).status).toBe(200);
    const opts = (await u.get('/api/users/options')).body.map((x: any) => x.full_name);
    expect(opts).toContain('דנה');
    expect(opts).not.toContain('off');
  });

  it('a state used by events cannot be removed from the flow (Q3)', async () => {
    const { a, flow, work, wait, dani } = await setup();
    const ev = (await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id })).body;
    await a.post(`/api/events/${ev.id}/move`).send({ to_state_id: work.id });
    expect((await a.delete(`/api/flows/states/${work.id}`)).status).toBe(409);
    expect((await a.delete(`/api/flows/states/${wait.id}`)).status).toBe(200);
  });
});
