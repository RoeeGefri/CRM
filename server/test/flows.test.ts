import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { adminAgent, buildFlow, loginAs, makeUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => pool.end());

describe('stage 2: flows', () => {
  it('create flow: inactive, no states', async () => {
    const a = await adminAgent();
    const r = await a.post('/api/flows').send({ name: 'טיפול בפנייה', description: 'd' });
    expect(r.status).toBe(201);
    expect(r.body.is_active).toBe(false);
    const full = (await a.get(`/api/flows/${r.body.id}`)).body;
    expect(full.states).toEqual([]);
  });

  it('activation requires a valid flow', async () => {
    const a = await adminAgent();
    const f = (await a.post('/api/flows').send({ name: 'x' })).body;
    const bad = await a.patch(`/api/flows/${f.id}`).send({ is_active: true });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('אין מצב התחלה');
    expect((await a.get(`/api/flows/${f.id}`)).body.is_active).toBe(false);
    const { flow } = await buildFlow(a);
    expect((await a.get(`/api/flows/${flow.id}`)).body.is_active).toBe(true);
  });

  it('validity check reports missing end and unreachable states', async () => {
    const a = await adminAgent();
    const f = (await a.post('/api/flows').send({ name: 'x' })).body;
    const s1 = (await a.post(`/api/flows/${f.id}/states`).send({ name: 'א', is_start: true })).body;
    await a.post(`/api/flows/${f.id}/states`).send({ name: 'ב' });
    let v = (await a.get(`/api/flows/${f.id}/validate`)).body;
    expect(v.valid).toBe(false);
    expect(v.errors).toContain('אין מצב סיום');
    expect(v.errors).toContain('אי אפשר להגיע ל״ב״');
    const c = (await a.post(`/api/flows/${f.id}/states`).send({ name: 'ג', is_end: true })).body;
    await a.post(`/api/flows/${f.id}/transitions`).send({ from_state_id: s1.id, to_state_id: c.id });
    v = (await a.get(`/api/flows/${f.id}/validate`)).body;
    expect(v.errors).toEqual(['אי אפשר להגיע ל״ב״']);
  });

  it('several start states are allowed', async () => {
    const a = await adminAgent();
    const { flow } = await buildFlow(a, false);
    const r = await a.post(`/api/flows/${flow.id}/states`).send({ name: 'הפניה', is_start: true });
    expect(r.status).toBe(201);
    const starts = (await a.get(`/api/flows/${flow.id}`)).body.states.filter((s: any) => s.is_start);
    expect(starts).toHaveLength(2);
  });

  it('update state; removing the only start is allowed but fails the check', async () => {
    const a = await adminAgent();
    const { flow, open } = await buildFlow(a, false);
    const r = await a.patch(`/api/flows/states/${open.id}`).send({ name: 'חדשה', is_start: false });
    expect(r.body).toMatchObject({ name: 'חדשה', is_start: false });
    expect((await a.get(`/api/flows/${flow.id}/validate`)).body.valid).toBe(false);
  });

  it('transitions: duplicate and other-flow are errors', async () => {
    const a = await adminAgent();
    const { flow, open, work } = await buildFlow(a);
    const dup = await a.post(`/api/flows/${flow.id}/transitions`).send({ from_state_id: open.id, to_state_id: work.id });
    expect(dup.status).toBe(409);
    const other = (await a.post('/api/flows').send({ name: 'אחרת' })).body;
    const os = (await a.post(`/api/flows/${other.id}/states`).send({ name: 'ז' })).body;
    const cross = await a.post(`/api/flows/${flow.id}/transitions`).send({ from_state_id: open.id, to_state_id: os.id });
    expect(cross.status).toBe(400);
  });

  it('possible transitions; end state has none', async () => {
    const a = await adminAgent();
    const { work, closed } = await buildFlow(a);
    const next = (await a.get(`/api/flows/states/${work.id}/next`)).body.map((s: any) => s.name).sort();
    expect(next).toEqual(['בהמתנה', 'סגורה'].sort());
    expect((await a.get(`/api/flows/states/${closed.id}/next`)).body).toEqual([]);
  });

  it('remove transition and remove state (with its transitions)', async () => {
    const a = await adminAgent();
    const { wait, work, closed } = await buildFlow(a);
    const full = (await a.delete(`/api/flows/states/${wait.id}`)).body;
    expect(full.states.map((s: any) => s.name)).not.toContain('בהמתנה');
    expect(full.transitions).toHaveLength(2);
    const t = full.transitions.find((x: any) => x.from_state_id === work.id && x.to_state_id === closed.id);
    const after = (await a.delete(`/api/flows/transitions/${t.id}`)).body;
    expect(after.transitions).toHaveLength(1);
  });

  it('only admin changes flows; everyone can read them', async () => {
    const a = await adminAgent();
    const { flow } = await buildFlow(a);
    await makeUser('dana@gmail.com');
    const u = await loginAs('dana@gmail.com');
    expect((await u.get('/api/flows')).status).toBe(200);
    expect((await u.get(`/api/flows/${flow.id}`)).status).toBe(200);
    expect((await u.post('/api/flows').send({ name: 'x' })).status).toBe(403);
    expect((await u.patch(`/api/flows/${flow.id}`).send({ name: 'x' })).status).toBe(403);
    expect((await u.post(`/api/flows/${flow.id}/states`).send({ name: 'x' })).status).toBe(403);
  });
});
