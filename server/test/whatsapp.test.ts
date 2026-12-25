import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import crypto from 'node:crypto';
import request from 'supertest';
import { pool } from '../src/db.js';
import { runDue, sweepPending } from '../src/automations/engine.js';
import { setMetaFetch, decrypt } from '../src/whatsapp/meta.js';
import { processWebhook } from '../src/whatsapp/service.js';
import { adminAgent, app, buildFlow, loginAs, makeUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => pool.end());

// A fake Meta: records what we sent and answers with message ids.
const sent: any[] = [];
let n = 0;
let templatesFromMeta: any[] = [];
beforeAll(() => {
  setMetaFetch((async (url: string, init: any) => {
    if (String(url).includes('/message_templates')) {
      return new Response(JSON.stringify({ data: templatesFromMeta }), { status: 200 });
    }
    const body = JSON.parse(init.body);
    if (body.to === '972500000000') return new Response(JSON.stringify({ error: { message: 'bad number' } }), { status: 400 });
    sent.push(body);
    return new Response(JSON.stringify({ messages: [{ id: `wamid.${++n}` }] }), { status: 200 });
  }) as any);
});

async function connect(a: Awaited<ReturnType<typeof adminAgent>>) {
  const r = await a.put('/api/integrations/1').send({
    is_active: true,
    phone_number: '+972 3 555 0000',
    phone_number_id: 'PNID',
    business_account_id: 'WABA',
    access_token: 'secret-token',
    webhook_verify_token: 'verify-me',
  });
  expect(r.status).toBe(200);
  return r.body;
}

// An inbound message from Meta's webhook.
function inbound(from: string, id: string, msg: Record<string, unknown>) {
  return processWebhook({
    entry: [{ changes: [{ value: { messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), ...msg }] } }] }],
  });
}
const status = (id: string, s: string, errors?: any[]) => processWebhook({ entry: [{ changes: [{ value: { statuses: [{ id, status: s, errors }] } }] }] });

async function runAll() {
  for (let i = 0; i < 30; i++) {
    const k = await runDue();
    if (!k) return;
  }
}

describe('stage 6: WhatsApp', () => {
  it('connection: token is stored encrypted and never returned', async () => {
    const a = await adminAgent();
    const r = await connect(a);
    expect(r.access_token).toBeUndefined();
    expect(r.has_access_token).toBe(true);
    expect(r.phone_number).toBe('97235550000');
    const row = (await pool.query('SELECT access_token FROM crm_integration')).rows[0];
    expect(row.access_token).not.toContain('secret-token');
    expect(decrypt(row.access_token)).toBe('secret-token');
    await makeUser('dana@x.com');
    const u = await loginAs('dana@x.com');
    expect((await u.get('/api/integrations/1')).status).toBe(403);
  });

  it('webhook verification (GET) and signature (POST)', async () => {
    const a = await adminAgent();
    await connect(a);
    const ok = await request(app).get('/api/whatsapp/webhook').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'verify-me', 'hub.challenge': '42' });
    expect(ok.text).toBe('42');
    const bad = await request(app).get('/api/whatsapp/webhook').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'x', 'hub.challenge': '42' });
    expect(bad.status).toBe(403);
    // with an app secret, a wrong signature is rejected
    const { config } = await import('../src/config.js');
    config.metaAppSecret = 'app-secret';
    const body = JSON.stringify({ entry: [] });
    const sig = 'sha256=' + crypto.createHmac('sha256', 'app-secret').update(body).digest('hex');
    const good = await request(app).post('/api/whatsapp/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sig).send(body);
    expect(good.status).toBe(200);
    const wrong = await request(app).post('/api/whatsapp/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', 'sha256=00').send(body);
    expect(wrong.status).toBe(401);
    config.metaAppSecret = '';
  });

  it('inbound: matched to the customer by phone, unknown number goes to unassigned, duplicates skipped', async () => {
    const a = await adminAgent();
    await connect(a);
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' })).body;
    await inbound('972501234567', 'in.1', { type: 'text', text: { body: 'שלום' } });
    await inbound('972501234567', 'in.1', { type: 'text', text: { body: 'שלום' } }); // Meta sent it twice
    await inbound('972541112222', 'in.2', { type: 'text', text: { body: 'מי זה?' } });
    const msgs = (await pool.query('SELECT customer_id, phone, body, status, direction FROM crm_message ORDER BY id')).rows;
    expect(msgs).toEqual([
      { customer_id: dani.id, phone: '972501234567', body: 'שלום', status: 6, direction: 1 },
      { customer_id: null, phone: '972541112222', body: 'מי זה?', status: 6, direction: 1 },
    ]);
    const unassigned = (await a.get('/api/whatsapp/inbox?filter=unassigned')).body;
    expect(unassigned.map((c: any) => c.phone)).toEqual(['972541112222']);
    expect((await a.get('/api/whatsapp/inbox')).body).toHaveLength(2);
  });

  it('two customers with the same phone: the newest one, with a warning', async () => {
    const a = await adminAgent();
    await connect(a);
    await a.post('/api/customers').send({ first_name: 'ישן', last_name: 'א', phone: '0501234567' });
    const newer = (await a.post('/api/customers').send({ first_name: 'חדש', last_name: 'ב', phone: '0501234567' })).body;
    await inbound('972501234567', 'in.1', { type: 'text', text: { body: 'היי' } });
    const conv = (await a.get(`/api/whatsapp/conversation?customer_id=${newer.id}`)).body;
    expect(conv.messages).toHaveLength(1);
    expect(conv.warning).toBeTruthy();
  });

  it('send: text only inside the 24h window, template anytime; statuses never go backwards', async () => {
    const a = await adminAgent();
    await connect(a);
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' })).body;
    const closed = await a.post('/api/whatsapp/send').send({ customer_id: dani.id, kind: 'text', text: 'היי' });
    expect(closed.status).toBe(400);
    expect(closed.body.error).toBe('window_closed');
    // a template
    templatesFromMeta = [
      { id: 't1', name: 'appointment', language: 'he', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'שלום {{1}}, התור ב-{{2}}' }] },
      { id: 't2', name: 'promo', language: 'he', category: 'MARKETING', status: 'REJECTED', components: [{ type: 'BODY', text: 'מבצע' }] },
    ];
    const synced = (await a.post('/api/whatsapp/templates/sync')).body;
    expect(synced.map((t: any) => [t.name, t.status, t.variable_count])).toEqual([
      ['appointment', 2, 2],
      ['promo', 3, 0],
    ]);
    const tpl = synced[0];
    const wrongVars = await a.post('/api/whatsapp/send').send({ customer_id: dani.id, kind: 'template', template_id: tpl.id, variables: ['דני'] });
    expect(wrongVars.body.error).toBe('template_variables');
    const rejected = await a.post('/api/whatsapp/send').send({ customer_id: dani.id, kind: 'template', template_id: synced[1].id, variables: [] });
    expect(rejected.body.error).toBe('template_not_approved');
    const okT = await a.post('/api/whatsapp/send').send({ customer_id: dani.id, kind: 'template', template_id: tpl.id, variables: ['דני', '10:00'] });
    expect(okT.status).toBe(200);
    expect(okT.body).toMatchObject({ status: 2, body: 'שלום דני, התור ב-10:00', kind: 2, sent_by_user_id: 1 });
    expect(sent.at(-1)).toMatchObject({ to: '972501234567', type: 'template', template: { name: 'appointment' } });
    // the customer answers: the window opens, text is allowed
    await inbound('972501234567', 'in.1', { type: 'text', text: { body: 'מאשר' } });
    const w = (await a.get(`/api/whatsapp/conversation?customer_id=${dani.id}`)).body.channels[0];
    expect(w.open).toBe(true);
    const okText = await a.post('/api/whatsapp/send').send({ customer_id: dani.id, kind: 'text', text: 'תודה' });
    expect(okText.body.status).toBe(2);
    // statuses
    const ext = okText.body.external_id;
    await status(ext, 'read');
    await status(ext, 'delivered'); // late, ignored
    const m = (await pool.query('SELECT status FROM crm_message WHERE external_id = $1', [ext])).rows[0];
    expect(m.status).toBe(4);
  });

  it('link an unassigned conversation to an existing or a new customer', async () => {
    const a = await adminAgent();
    await connect(a);
    await inbound('972541112222', 'in.1', { type: 'text', text: { body: 'א' } });
    await inbound('972541112222', 'in.2', { type: 'text', text: { body: 'ב' } });
    const ronit = (await a.post('/api/customers').send({ first_name: 'רונית', last_name: 'לוי' })).body;
    const r = (await a.post('/api/whatsapp/link').send({ phone: '972541112222', customer_id: ronit.id })).body;
    expect(r.linked).toBe(2);
    expect((await a.get(`/api/customers/${ronit.id}`)).body.phone).toBe('972541112222'); // had no phone
    await inbound('972549999999', 'in.3', { type: 'text', text: { body: 'ג' } });
    const r2 = (await a.post('/api/whatsapp/link').send({ phone: '972549999999', customer: { first_name: 'יוסי', last_name: 'כ' } })).body;
    expect(r2.linked).toBe(1);
    expect((await a.get(`/api/customers/${r2.customer_id}`)).body).toMatchObject({ first_name: 'יוסי', phone: '972549999999' });
    expect((await a.get('/api/whatsapp/inbox?filter=unassigned')).body).toHaveLength(0);
  });

  it('automation: send buttons, step waits for "delivered", wait for reply, branch on the button pressed', async () => {
    const a = await adminAgent();
    await connect(a);
    const { flow } = await buildFlow(a);
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' })).body;
    // open the window
    await inbound('972501234567', 'in.0', { type: 'text', text: { body: 'היי' } });
    const auto = (
      await a.post('/api/automations').send({
        name: 'אישור תור',
        trigger_type: 1,
        flow_id: flow.id,
        actions: [
          { seq: 1, action_type: 5, params: { kind: 'buttons', text: 'שלום {customer.first_name}, מאשר את התור?', buttons: ['מאשר', 'לא מאשר'] } },
          { seq: 2, action_type: 13, params: { amount: 1, unit: 'days' } },
          {
            seq: 3,
            action_type: 10,
            conditions: [{ source: 7, operator: 1, value: 'מאשר' }],
            then_seq: null,
            else_seq: 4,
          },
          { seq: 4, action_type: 7, params: { user: 1, text: 'לא אישר: {customer.first_name}' } },
        ],
      })
    ).body;
    expect(auto.id).toBeTruthy();
    expect((await a.post(`/api/automations/${auto.id}/active`).send({ active: true })).status).toBe(200);
    await a.post('/api/events').send({ customer_id: dani.id, flow_id: flow.id });
    await runAll();
    const out = (await pool.query("SELECT * FROM crm_message WHERE direction = 2")).rows[0];
    expect(out).toMatchObject({ kind: 3, status: 2 });
    expect(out.run_step_id).toBeTruthy();
    expect(sent.at(-1).interactive.action.buttons.map((b: any) => b.reply.id)).toEqual(['מאשר', 'לא מאשר']);
    let run = (await pool.query('SELECT * FROM crm_automation_run')).rows[0];
    expect(run.status).toBe(1); // waiting for delivery
    await status(out.external_id, 'delivered');
    await runAll();
    run = (await pool.query('SELECT * FROM crm_automation_run')).rows[0];
    expect(run.status).toBe(1); // now waiting for the reply
    await inbound('972501234567', 'in.9', { type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'לא מאשר', title: 'לא מאשר' } } });
    await runAll();
    run = (await pool.query('SELECT * FROM crm_automation_run')).rows[0];
    expect(run.status).toBe(3);
    const steps = (await pool.query('SELECT reply_message_id, condition_result FROM crm_automation_run_step WHERE run_id = $1 ORDER BY id', [run.id])).rows;
    expect(steps[1].reply_message_id).toBeTruthy();
    expect(steps[2].condition_result).toBe(false);
    expect((await pool.query('SELECT text FROM crm_notification')).rows).toEqual([{ text: 'לא אישר: דני' }]);
  });

  it('automation: failed delivery fails the step; no reply in time continues with "replied? = no"', async () => {
    const a = await adminAgent();
    await connect(a);
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' })).body;
    templatesFromMeta = [{ id: 't1', name: 'hello', language: 'he', category: 'UTILITY', status: 'APPROVED', components: [{ type: 'BODY', text: 'שלום' }] }];
    const [tpl] = (await a.post('/api/whatsapp/templates/sync')).body;
    const auto = (
      await a.post('/api/automations').send({
        name: 'x',
        trigger_type: 4,
        field_name: 'notes',
        actions: [
          { seq: 1, action_type: 5, params: { kind: 'template', template: tpl.id, variables: [] }, on_failure: 2 },
          { seq: 2, action_type: 13, params: { amount: 1, unit: 'hours' } },
          { seq: 3, action_type: 10, conditions: [{ source: 8, operator: 1, value: 'no' }], then_seq: 4, else_seq: null },
          { seq: 4, action_type: 7, params: { user: 1, text: 'לא ענה' } },
        ],
      })
    ).body;
    await a.post(`/api/automations/${auto.id}/active`).send({ active: true });
    await a.patch(`/api/customers/${dani.id}`).send({ notes: 'x' });
    await runAll();
    const out = (await pool.query('SELECT * FROM crm_message WHERE direction = 2')).rows[0];
    await status(out.external_id, 'failed', [{ message: 'number not on WhatsApp' }]);
    await runAll();
    let steps = (await pool.query('SELECT status, error FROM crm_automation_run_step ORDER BY id')).rows;
    expect(steps[0]).toEqual({ status: 3, error: 'number not on WhatsApp' });
    // the wait for reply times out
    await pool.query('UPDATE crm_automation_run_step SET scheduled_for = now() WHERE status = 1');
    await sweepPending();
    await runAll();
    const run = (await pool.query('SELECT status FROM crm_automation_run')).rows[0];
    expect(run.status).toBe(3);
    expect((await pool.query('SELECT text FROM crm_notification')).rows).toEqual([{ text: 'לא ענה' }]);
  });

  it('trigger 6: only new contacts', async () => {
    const a = await adminAgent();
    await connect(a);
    await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' });
    const auto = (
      await a.post('/api/automations').send({
        name: 'פונה חדש',
        trigger_type: 6,
        new_contacts_only: true,
        conditions: [{ source: 6, operator: 7, value: 'מחיר' }],
        actions: [{ seq: 1, action_type: 7, params: { user: 1, text: 'פונה חדש שאל על מחיר' } }],
      })
    ).body;
    expect(auto.new_contacts_only).toBe(true);
    await a.post(`/api/automations/${auto.id}/active`).send({ active: true });
    await inbound('972501234567', 'in.1', { type: 'text', text: { body: 'מה המחיר?' } }); // known customer
    await inbound('972541112222', 'in.2', { type: 'text', text: { body: 'שלום' } }); // new, no "מחיר"
    await inbound('972541113333', 'in.3', { type: 'text', text: { body: 'כמה המחיר?' } }); // new, matches
    await runAll();
    expect((await pool.query('SELECT text FROM crm_notification')).rows).toEqual([{ text: 'פונה חדש שאל על מחיר' }]);
  });
  it('a message sent from the phone (coexistence echo): saved as outgoing, starts nothing, does not open the window', async () => {
    const a = await adminAgent();
    await connect(a);
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' })).body;
    const auto = (
      await a.post('/api/automations').send({
        name: 'כל הודעה',
        trigger_type: 6,
        actions: [{ seq: 1, action_type: 7, params: { user: 1, text: 'הודעה התקבלה' } }],
      })
    ).body;
    await a.post(`/api/automations/${auto.id}/active`).send({ active: true });
    const echo = (to: string, id: string) =>
      processWebhook({
        entry: [{ changes: [{ field: 'smb_message_echoes', value: { message_echoes: [{ from: '97235550000', to, id, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'אני בדרך' } }] } }] }],
      });
    await echo('972501234567', 'echo.1');
    await echo('972501234567', 'echo.1'); // Meta sent it twice
    await echo('972549998888', 'echo.2'); // nobody has this number
    await runAll();
    const msgs = (await pool.query('SELECT customer_id, phone, body, status, direction, sent_by_user_id, run_step_id FROM crm_message ORDER BY id')).rows;
    expect(msgs).toEqual([
      { customer_id: dani.id, phone: '972501234567', body: 'אני בדרך', status: 2, direction: 2, sent_by_user_id: null, run_step_id: null },
      { customer_id: null, phone: '972549998888', body: 'אני בדרך', status: 2, direction: 2, sent_by_user_id: null, run_step_id: null },
    ]);
    expect((await pool.query('SELECT count(*)::int AS n FROM crm_automation_run')).rows[0].n).toBe(0);
    const conv = (await a.get(`/api/whatsapp/conversation?customer_id=${dani.id}`)).body;
    expect(conv.messages).toHaveLength(1);
    expect(conv.channels[0].open).toBe(false);
    // A later status from Meta still updates it.
    await status('echo.1', 'read');
    expect((await pool.query("SELECT status FROM crm_message WHERE external_id = 'echo.1'")).rows[0].status).toBe(4);
  });

  it('action 14 create customer + source 9 has customer: unknown number becomes a customer, then trigger 3 runs', async () => {
    const a = await adminAgent();
    await connect(a);
    const { flow } = await buildFlow(a);
    await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' });
    // action 14 only in trigger 6
    const bad = await a.post('/api/automations').send({ name: 'x', trigger_type: 3, actions: [{ seq: 1, action_type: 14, params: {} }] });
    expect(bad.status).toBe(400);
    const auto = (
      await a.post('/api/automations').send({
        name: 'פונה חדש הופך ללקוח',
        trigger_type: 6,
        actions: [
          { seq: 1, action_type: 10, conditions: [{ source: 9, operator: 1, value: 'no' }], then_seq: 2, else_seq: null },
          { seq: 2, action_type: 14, params: { city: 'תל אביב' } },
          { seq: 3, action_type: 7, params: { user: 1, text: 'לקוח חדש {customer.first_name} {customer.phone}' } },
        ],
      })
    ).body;
    expect(auto.actions[1].params).toEqual({ first_name: '{message.name}', city: 'תל אביב' }); // empty last name = the channel, when it runs
    await a.post(`/api/automations/${auto.id}/active`).send({ active: true });
    const opener = (
      await a.post('/api/automations').send({
        name: 'לקוח נוצר פותח אירוע',
        trigger_type: 3,
        actions: [{ seq: 1, action_type: 3, params: { flow: flow.id } }],
      })
    ).body;
    await a.post(`/api/automations/${opener.id}/active`).send({ active: true });

    await inbound('972501234567', 'in.1', { type: 'text', text: { body: 'היי' } }); // known: IF says no
    await processWebhook({
      entry: [{ changes: [{ value: {
        contacts: [{ wa_id: '972541112222', profile: { name: 'יוסי' } }],
        messages: [{ from: '972541112222', id: 'in.2', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'שלום' } }],
      } }] }],
    });
    await inbound('972541113333', 'in.3', { type: 'text', text: { body: 'בלי שם' } }); // no profile name
    await runAll();

    const made = (await pool.query("SELECT id, first_name, last_name, phone, city FROM crm_customer WHERE phone <> '972501234567' ORDER BY id")).rows;
    expect(made.map(({ id, ...c }: any) => c)).toEqual([
      { first_name: 'יוסי', last_name: 'וואטסאפ', phone: '972541112222', city: 'תל אביב' },
      { first_name: '972541113333', last_name: 'וואטסאפ', phone: '972541113333', city: 'תל אביב' },
    ]);
    expect((await pool.query("SELECT customer_id FROM crm_message WHERE external_id = 'in.2'")).rows[0].customer_id).toBe(made[0].id);
    expect((await pool.query("SELECT contact_name FROM crm_message WHERE external_id = 'in.2'")).rows[0].contact_name).toBe('יוסי');
    expect((await pool.query('SELECT text FROM crm_notification ORDER BY id')).rows).toEqual([
      { text: 'לקוח חדש יוסי 972541112222' },
      { text: 'לקוח חדש 972541113333 972541113333' },
    ]);
    // trigger 3 opened an event for each new customer, as a child run
    expect((await pool.query('SELECT customer_id FROM crm_event ORDER BY id')).rows.map((r: any) => r.customer_id)).toEqual([made[0].id, made[1].id]);
    expect((await pool.query('SELECT count(*)::int AS n FROM crm_automation_run WHERE parent_run_id IS NOT NULL')).rows[0].n).toBe(2);
    const runs = (await pool.query('SELECT status, customer_id FROM crm_automation_run WHERE automation_id = $1 ORDER BY id', [auto.id])).rows;
    expect(runs.map((r: any) => r.status)).toEqual([3, 3, 3]);
    expect(runs[1].customer_id).toBe(made[0].id);
  });

  it('action 14 fails when the run already has a customer', async () => {
    const a = await adminAgent();
    await connect(a);
    await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' });
    const auto = (await a.post('/api/automations').send({ name: 'x', trigger_type: 6, actions: [{ seq: 1, action_type: 14 }] })).body;
    await a.post(`/api/automations/${auto.id}/active`).send({ active: true });
    await inbound('972501234567', 'in.1', { type: 'text', text: { body: 'היי' } });
    await runAll();
    const run = (await pool.query('SELECT status, error FROM crm_automation_run')).rows[0];
    expect(run).toEqual({ status: 4, error: 'צעד 1: לריצה כבר יש לקוח' });
    expect((await pool.query('SELECT count(*)::int AS n FROM crm_customer')).rows[0].n).toBe(1);
  });
});
