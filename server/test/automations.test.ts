import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { checkTimeTriggers, runDue, setSendMail, setWebhookFetch } from '../src/automations/engine.js';
import { adminAgent, buildFlow, makeUser, resetDb } from './helpers.js';

type Agent = Awaited<ReturnType<typeof adminAgent>>;

beforeEach(resetDb);
afterAll(() => pool.end());

const mails: { to: string; subject: string; text: string }[] = [];
beforeAll(() => {
  setSendMail(async (m) => {
    mails.push(m);
    return 'id';
  });
});

// Runs every due step; waits are skipped by moving them to "now".
async function runAll(skipWaits = true) {
  for (let i = 0; i < 50; i++) {
    const n = await runDue();
    if (skipWaits) {
      const r = await pool.query(
        "UPDATE crm_automation_run_step SET scheduled_for = now() WHERE status = 1 AND executed_at IS NULL AND scheduled_for > now()",
      );
      if (!n && !r.rowCount) return;
    } else if (!n) return;
  }
}

async function create(a: Agent, def: any, activate = true) {
  const r = await a.post('/api/automations').send(def);
  if (r.status !== 201) throw new Error(JSON.stringify(r.body));
  if (activate) {
    const act = await a.post(`/api/automations/${r.body.id}/active`).send({ active: true });
    if (act.status !== 200) throw new Error(JSON.stringify(act.body));
  }
  return r.body;
}

const runs = async () => (await pool.query('SELECT * FROM crm_automation_run ORDER BY id')).rows;
const notes = async () => (await pool.query('SELECT * FROM crm_notification ORDER BY id')).rows;

describe('stage 4: automations', () => {
  it('trigger 3 (customer created) -> notify user with variables', async () => {
    const a = await adminAgent();
    await create(a, {
      name: 'לקוח חדש',
      trigger_type: 3,
      actions: [{ seq: 1, action_type: 7, params: { user: 1, text: 'לקוח חדש: {customer.first_name} {customer.last_name}' } }],
    });
    await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן' });
    await runAll();
    const n = await notes();
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ text: 'לקוח חדש: דני כהן', user_id: 1 });
    const r = await runs();
    expect(r[0]).toMatchObject({ status: 3, depth: 0 });
    expect(n[0].run_id).toBe(r[0].id);
  });

  it('trigger conditions: no run when they do not match; OR logic', async () => {
    const a = await adminAgent();
    await create(a, {
      name: 'חיפה או תל אביב',
      trigger_type: 3,
      condition_logic: 2,
      conditions: [
        { source: 1, field_name: 'city', operator: 1, value: 'חיפה' },
        { source: 1, field_name: 'city', operator: 1, value: 'תל אביב' },
      ],
      actions: [{ seq: 1, action_type: 7, params: { user: 1, text: '{customer.city}' } }],
    });
    await a.post('/api/customers').send({ first_name: 'א', last_name: 'א', city: 'אילת' });
    await a.post('/api/customers').send({ first_name: 'ב', last_name: 'ב', city: 'חיפה' });
    await a.post('/api/customers').send({ first_name: 'ג', last_name: 'ג', city: 'תל אביב' });
    await runAll();
    expect((await notes()).map((n) => n.text)).toEqual(['חיפה', 'תל אביב']);
    expect(await runs()).toHaveLength(2);
  });

  it('trigger 2 (entered state) + IF branching + email + move event by automation', async () => {
    const a = await adminAgent();
    const { flow, work, closed } = await buildFlow(a);
    await create(a, {
      name: 'סגירה',
      trigger_type: 2,
      flow_id: flow.id,
      state_id: closed.id,
      actions: [
        { seq: 1, action_type: 10, conditions: [{ source: 1, field_name: 'email', operator: 6 }], then_seq: 3, else_seq: 2 },
        { seq: 2, action_type: 12, params: { result: 'failed', message: 'אין מייל' } },
        // last in order: after it the run ends (success)
        { seq: 3, action_type: 4, params: { to: '{customer.email}', subject: 'תודה', body: 'שלום {customer.first_name}, {event.flow} {event.state}' } },
      ],
    });
    // trigger 1: when the event opens, an automation moves it to "בטיפול"
    await create(a, {
      name: 'פתיחה',
      trigger_type: 1,
      flow_id: flow.id,
      actions: [{ seq: 1, action_type: 2, params: { to_state: work.id } }],
    });
    const withMail = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', email: 'd@x.com' })).body;
    const noMail = (await a.post('/api/customers').send({ first_name: 'רות', last_name: 'לוי' })).body;
    mails.length = 0;
    for (const c of [withMail, noMail]) {
      const ev = (await a.post('/api/events').send({ customer_id: c.id, flow_id: flow.id })).body;
      await runAll();
      const e = (await a.get(`/api/events/${ev.id}`)).body;
      expect(e.current_state_name).toBe('בטיפול');
      const h = (await a.get(`/api/events/${ev.id}/history`)).body;
      expect(h[1].changed_by_user_id).toBeNull(); // moved by automation
      await a.post(`/api/events/${ev.id}/move`).send({ to_state_id: closed.id });
      await runAll();
    }
    expect(mails).toEqual([{ to: 'd@x.com', subject: 'תודה', text: 'שלום דני, טיפול בפנייה סגורה' }]);
    const r = (await runs()).filter((x) => x.automation_id === 1);
    expect(r.map((x) => [x.status, x.error])).toEqual([
      [3, null],
      [4, 'אין מייל'],
    ]);
    const steps = (await pool.query('SELECT condition_result FROM crm_automation_run_step WHERE run_id = $1 ORDER BY id', [r[0].id])).rows;
    expect(steps[0].condition_result).toBe(true);
  });

  it('example 3: retry a failing step up to 5 times with a wait, then notify the owner and end as failed', async () => {
    const a = await adminAgent();
    const { flow } = await buildFlow(a);
    let calls = 0;
    setWebhookFetch((async () => {
      calls++;
      return new Response('', { status: 500 });
    }) as any);
    await create(a, {
      name: 'ניסיונות',
      trigger_type: 1,
      flow_id: flow.id,
      actions: [
        { seq: 1, action_type: 8, params: { url: 'https://example.com/hook', method: 'POST', body: { id: '{customer.id}' } }, on_failure: 2 },
        {
          seq: 2,
          action_type: 10,
          condition_logic: 2,
          conditions: [
            { source: 4, step_seq: 1, operator: 1, value: 'success' },
            { source: 5, step_seq: 1, operator: 8, value: '5' },
          ],
          then_seq: 4,
          else_seq: 3,
        },
        { seq: 3, action_type: 9, params: { amount: 5, unit: 'minutes' }, next_seq: 1 },
        { seq: 4, action_type: 10, conditions: [{ source: 4, step_seq: 1, operator: 1, value: 'success' }], then_seq: null, else_seq: 5 },
        { seq: 5, action_type: 7, params: { user: 'owner', text: 'הניסיונות נכשלו' } },
        { seq: 6, action_type: 12, params: { result: 'failed', message: 'נכשל 5 פעמים' } },
      ],
    });
    const c = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן' })).body;
    await a.post('/api/events').send({ customer_id: c.id, flow_id: flow.id, owner_user_id: 1 });
    // first pass stops at the wait
    await runAll(false);
    expect(calls).toBe(1);
    const waiting = await runs();
    expect(waiting[0].status).toBe(1);
    await runAll(true);
    expect(calls).toBe(5);
    const r = await runs();
    expect(r[0]).toMatchObject({ status: 4, error: 'נכשל 5 פעמים' });
    expect((await notes()).map((n) => n.text)).toEqual(['הניסיונות נכשלו']);
  });

  it('webhook success sends the rendered body', async () => {
    const a = await adminAgent();
    let sent: any = null;
    setWebhookFetch((async (_url: string, init: any) => {
      sent = JSON.parse(init.body);
      return new Response('ok', { status: 200 });
    }) as any);
    await create(a, {
      name: 'hook',
      trigger_type: 3,
      actions: [{ seq: 1, action_type: 8, params: { url: 'https://example.com', method: 'POST', body: { name: '{customer.first_name}' } } }],
    });
    await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן' });
    await runAll();
    expect(sent).toEqual({ name: 'דני' });
    expect((await runs())[0].status).toBe(3);
  });

  it('loop check on activation (Q9): warning, then activate anyway; runtime max depth stops the chain', async () => {
    const a = await adminAgent();
    const def = {
      name: 'לולאה',
      trigger_type: 4,
      field_name: 'notes',
      actions: [{ seq: 1, action_type: 1, params: { field: 'notes', value: '{customer.notes}x' } }],
    };
    const auto = await create(a, def, false);
    const warn = await a.post(`/api/automations/${auto.id}/active`).send({ active: true });
    expect(warn.status).toBe(409);
    expect(warn.body.cycles).toEqual([['לולאה', 'לולאה']]);
    const ok = await a.post(`/api/automations/${auto.id}/active`).send({ active: true, ack_loop: true });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ is_active: true, loop_ack_by_user_id: 1 });
    expect(ok.body.loop_ack_at).toBeTruthy();

    await a.put('/api/automations/settings').send({ max_automation_depth: 3 });
    const c = (await a.post('/api/customers').send({ first_name: 'א', last_name: 'ב' })).body;
    await a.patch(`/api/customers/${c.id}`).send({ notes: 'n' });
    await runAll();
    const r = await runs();
    expect(r.map((x) => x.depth)).toEqual([0, 1, 2, 3, 4]);
    expect(r[4]).toMatchObject({ status: 4 });
    expect(r[4].error).toContain('עומק');
    expect(r[1].parent_run_id).toBe(r[0].id);
    expect((await a.get(`/api/customers/${c.id}`)).body.notes).toBe('nxxxx');
  });

  it('max steps per run stops an endless loop inside one automation', async () => {
    const a = await adminAgent();
    await create(a, {
      name: 'סיבוב',
      trigger_type: 3,
      max_steps_per_run: 7,
      actions: [{ seq: 1, action_type: 9, params: { amount: 1, unit: 'minutes' }, next_seq: 1 }],
    });
    await a.post('/api/customers').send({ first_name: 'א', last_name: 'ב' });
    await runAll();
    const r = await runs();
    expect(r[0].status).toBe(4);
    expect(r[0].error).toContain('מקסימום הצעדים');
  });

  it('assign owner: round robin and least open, inactive users skipped', async () => {
    const a = await adminAgent();
    const { flow } = await buildFlow(a);
    const u2 = await makeUser('u2@x.com');
    const u3 = await makeUser('u3@x.com');
    const off = await makeUser('off@x.com');
    await pool.query('UPDATE crm_user SET is_active = false WHERE id = $1', [off.id]);
    const auto = await create(a, {
      name: 'חלוקה',
      trigger_type: 1,
      flow_id: flow.id,
      actions: [{ seq: 1, action_type: 11, params: { mode: 'round_robin', users: [u2.id, off.id, u3.id] } }],
    });
    const c = (await a.post('/api/customers').send({ first_name: 'א', last_name: 'ב' })).body;
    const owners: number[] = [];
    for (let i = 0; i < 3; i++) {
      const ev = (await a.post('/api/events').send({ customer_id: c.id, flow_id: flow.id })).body;
      await runAll();
      owners.push((await a.get(`/api/events/${ev.id}`)).body.owner_user_id);
    }
    expect(owners).toEqual([u2.id, u3.id, u2.id]);

    // least_open: u2 has 2 open events, u3 has 1 -> u3
    const d = (await a.get(`/api/automations/${auto.id}`)).body;
    d.actions[0].params = { mode: 'least_open', users: [u2.id, u3.id] };
    expect((await a.put(`/api/automations/${auto.id}`).send(d)).status).toBe(200);
    const ev = (await a.post('/api/events').send({ customer_id: c.id, flow_id: flow.id })).body;
    await runAll();
    expect((await a.get(`/api/events/${ev.id}`)).body.owner_user_id).toBe(u3.id);
  });

  it('time-based trigger: birthday with offset, once', async () => {
    const a = await adminAgent();
    await create(a, {
      name: 'יום הולדת',
      trigger_type: 5,
      field_name: 'birth_date',
      offset_amount: -1,
      offset_unit: 1, // 1 hour before
      actions: [{ seq: 1, action_type: 7, params: { user: 1, text: 'יום הולדת ל{customer.first_name}' } }],
    });
    // tomorrow (local) is the birthday -> starts 1 hour before midnight, not yet
    const { rows } = await pool.query(
      // The occurrence is birthday 00:00 local minus 1 hour; it is due during the day that follows it.
      // From 23:00 local that is tomorrow's birthday, before that today's (so the test passes at any hour).
      `SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date + (extract(hour FROM now() AT TIME ZONE 'Asia/Jerusalem') >= 23)::int AS today,
              ((now() AT TIME ZONE 'Asia/Jerusalem')::date + 3) AS later`,
    );
    const today = new Date(rows[0].today);
    const later = new Date(rows[0].later);
    const iso = (d: Date, y: number) => `${y}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    await a.post('/api/customers').send({ first_name: 'היום', last_name: 'א', birth_date: iso(today, 1990) });
    await a.post('/api/customers').send({ first_name: 'בעוד יומיים', last_name: 'ב', birth_date: iso(later, 1990) });
    expect(await checkTimeTriggers()).toBe(1);
    expect(await checkTimeTriggers()).toBe(0); // not twice
    await runAll();
    expect((await notes()).map((n) => n.text)).toEqual(['יום הולדת להיום']);
  });

  it('validation: unknown step, event-only actions on customer trigger, SMS not available, admin only', async () => {
    const a = await adminAgent();
    const bad = (def: any) => a.post('/api/automations').send({ name: 'x', trigger_type: 3, ...def });
    expect((await bad({ actions: [{ seq: 1, action_type: 7, params: { user: 1, text: 'x' }, next_seq: 9 }] })).status).toBe(400);
    expect((await bad({ actions: [{ seq: 1, action_type: 2, params: { to_state: 1 } }] })).status).toBe(400);
    expect((await bad({ actions: [{ seq: 1, action_type: 6, params: { text: 'x' } }] })).status).toBe(400);
    expect((await bad({ actions: [{ seq: 1, action_type: 7, params: { user: 'owner', text: 'x' } }] })).status).toBe(400);
    expect((await bad({ actions: [{ seq: 1, action_type: 10, conditions: [], then_seq: null }] })).status).toBe(400);
    await makeUser('dana@x.com');
    const { loginAs } = await import('./helpers.js');
    const u = await loginAs('dana@x.com');
    expect((await u.get('/api/automations')).status).toBe(403);
  });

  it('saving keeps action ids (run history stays linked)', async () => {
    const a = await adminAgent();
    const auto = await create(a, {
      name: 'x',
      trigger_type: 3,
      actions: [
        { seq: 1, action_type: 7, params: { user: 1, text: 'a' } },
        { seq: 2, action_type: 7, params: { user: 1, text: 'b' } },
      ],
    });
    const d = (await a.get(`/api/automations/${auto.id}`)).body;
    const ids = d.actions.map((x: any) => x.id);
    // swap the order
    d.actions[0].seq = 2;
    d.actions[1].seq = 1;
    const saved = (await a.put(`/api/automations/${auto.id}`).send(d)).body;
    expect(saved.actions.map((x: any) => [x.seq, x.id])).toEqual([
      [1, ids[1]],
      [2, ids[0]],
    ]);
  });
});
