import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { pool } from '../src/db.js';
import { runDue } from '../src/automations/engine.js';
import { setMetaFetch } from '../src/whatsapp/meta.js';
import { processWebhook } from '../src/whatsapp/service.js';
import { adminAgent, app, resetDb } from './helpers.js';

type Agent = Awaited<ReturnType<typeof adminAgent>>;
const sent: { token: string; body: any }[] = [];
let names: Record<string, any> = {};
let n = 0;

beforeEach(async () => {
  await resetDb();
  sent.length = 0;
  names = { IG1: { name: 'דני כהן', username: 'dani' }, FB1: { first_name: 'רונית', last_name: 'לוי' } };
  setMetaFetch((async (url: string, init: any) => {
    if (init.method === 'GET') {
      const id = String(url).match(/\/([^/?]+)\?fields/)![1];
      return names[id] ? new Response(JSON.stringify(names[id])) : new Response('{"error":{"message":"no"}}', { status: 400 });
    }
    expect(String(url)).toMatch(/\/me\/messages$/);
    sent.push({ token: init.headers.Authorization, body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ recipient_id: 'x', message_id: `m_out.${++n}` }));
  }) as any);
});
afterAll(() => pool.end());

async function connect(a: Agent) {
  await a.put('/api/integrations/2').send({ is_active: true, account_id: 'IGACC', access_token: 'ig-token', webhook_verify_token: 'v-ig' });
  await a.put('/api/integrations/3').send({ is_active: true, account_id: 'PAGE', access_token: 'fb-token', webhook_verify_token: 'v-fb' });
}
const hook = (object: string, event: any) => processWebhook({ object, entry: [{ id: 'x', messaging: [event] }] });
const ig = (from: string, mid: string, text: string, ts = Date.now()) =>
  hook('instagram', { sender: { id: from }, recipient: { id: 'IGACC' }, timestamp: ts, message: { mid, text } });
const fb = (from: string, mid: string, text: string, ts = Date.now()) =>
  hook('page', { sender: { id: from }, recipient: { id: 'PAGE' }, timestamp: ts, message: { mid, text } });
const wa = (from: string, id: string, body: string) =>
  processWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ value: { messages: [{ from, id, type: 'text', text: { body } }] } }] }] });
const messages = async () => (await pool.query('SELECT * FROM crm_message ORDER BY id')).rows;

describe('stage 8: Instagram and Facebook', () => {
  it('connections: one row per kind, an account id is needed, every verify token opens the same webhook', async () => {
    const a = await adminAgent();
    expect((await a.put('/api/integrations/2').send({ is_active: true, access_token: 't' })).body.error).toBe('integration_incomplete');
    await connect(a);
    const i = (await a.get('/api/integrations/2')).body;
    expect(i).toMatchObject({ kind: 2, account_id: 'IGACC', has_access_token: true });
    expect(i.access_token).toBeUndefined();
    expect((await a.get('/api/integrations/9')).status).toBe(404);
    const verify = (t: string) => request(app).get('/api/whatsapp/webhook').query({ 'hub.mode': 'subscribe', 'hub.verify_token': t, 'hub.challenge': '7' });
    expect((await verify('v-ig')).text).toBe('7');
    expect((await verify('v-fb')).text).toBe('7');
    expect((await verify('nope')).status).toBe(403);
  });

  it('inbound: unassigned with the name from Meta, duplicates skipped, a missing name is fine', async () => {
    const a = await adminAgent();
    await connect(a);
    await ig('IG1', 'm1', 'היי');
    await ig('IG1', 'm1', 'היי');
    await fb('FB9', 'm3', 'שלום'); // Meta gives no name for FB9
    const all = await messages();
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ channel: 2, sender_id: 'IG1', phone: null, body: 'היי', status: 6, contact_name: 'דני כהן', customer_id: null });
    expect(all[1]).toMatchObject({ channel: 3, sender_id: 'FB9', contact_name: null });
    const inbox = (await a.get('/api/whatsapp/inbox?filter=unassigned')).body;
    expect(inbox.map((c: any) => [c.channel, c.sender_id, c.contact_name])).toEqual(expect.arrayContaining([[2, 'IG1', 'דני כהן'], [3, 'FB9', null]]));
    expect((await a.get('/api/whatsapp/inbox?channel=3')).body).toHaveLength(1);
  });

  it('attachments, quick replies and postbacks', async () => {
    const a = await adminAgent();
    await connect(a);
    const e = (x: any) => hook('page', { sender: { id: 'FB1' }, timestamp: Date.now(), ...x });
    await e({ message: { mid: 'a', attachments: [{ type: 'image', payload: { url: 'https://cdn/x.jpg' } }] } });
    await e({ message: { mid: 'b', text: 'כן', quick_reply: { payload: 'YES' } } });
    await e({ postback: { mid: 'c', title: 'התחלה', payload: 'START' } });
    expect((await messages()).map((m) => [m.kind, m.body, m.media_url, m.button_payload])).toEqual([
      [4, '[image]', 'https://cdn/x.jpg', null],
      [6, 'כן', null, 'YES'],
      [6, 'התחלה', null, 'START'],
    ]);
  });

  it('link: the customer keeps the sender id, and the next message finds them', async () => {
    const a = await adminAgent();
    await connect(a);
    await ig('IG1', 'm1', 'א');
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '0501234567' })).body;
    const r = (await a.post('/api/whatsapp/link').send({ channel: 2, sender_id: 'IG1', customer_id: dani.id })).body;
    expect(r).toEqual({ customer_id: dani.id, linked: 1 });
    expect((await a.get(`/api/customers/${dani.id}`)).body).toMatchObject({ instagram_id: 'IG1', facebook_id: null, phone: '972501234567' });
    await ig('IG1', 'm2', 'ב');
    await wa('972501234567', 'w1', 'ג');
    expect((await messages()).map((m) => m.customer_id)).toEqual([dani.id, dani.id, dani.id]);
    // one conversation for the customer, with every channel
    const conv = (await a.get(`/api/whatsapp/conversation?customer_id=${dani.id}`)).body;
    expect(conv.messages.map((m: any) => m.channel)).toEqual(expect.arrayContaining([1, 2]));
    expect(conv.channels.map((c: any) => [c.channel, c.open])).toEqual([[1, true], [2, true]]);
    // another account can't be mixed into the same customer
    await ig('IG2', 'm3', 'ד');
    expect((await a.post('/api/whatsapp/link').send({ channel: 2, sender_id: 'IG2', customer_id: dani.id })).body.error).toBe('other_sender');
    // a new customer
    await fb('FB1', 'm4', 'ה');
    const r2 = (await a.post('/api/whatsapp/link').send({ channel: 3, sender_id: 'FB1', customer: { first_name: 'רונית', last_name: 'לוי' } })).body;
    expect((await a.get(`/api/customers/${r2.customer_id}`)).body).toMatchObject({ facebook_id: 'FB1', phone: null });
  });

  it('send: through the channel of the conversation, each channel with its own window, text only', async () => {
    const a = await adminAgent();
    await connect(a);
    const send = (b: any) => a.post('/api/whatsapp/send').send({ kind: 'text', text: 'תשובה', ...b });
    expect((await send({ channel: 2, sender_id: 'IG1' })).body.error).toBe('window_closed');
    await ig('IG1', 'm1', 'ישן', Date.now() - 25 * 3_600_000);
    expect((await send({ channel: 2, sender_id: 'IG1' })).body.error).toBe('window_closed');
    await ig('IG1', 'm2', 'חדש');
    const out = (await send({ channel: 2, sender_id: 'IG1' })).body;
    expect(out).toMatchObject({ channel: 2, direction: 2, sender_id: 'IG1', status: 2, sent_by_user_id: 1 });
    expect(sent.at(-1)).toEqual({ token: 'Bearer ig-token', body: { recipient: { id: 'IG1' }, message: { text: 'תשובה' } } });
    const dani = (await a.post('/api/whatsapp/link').send({ channel: 2, sender_id: 'IG1', customer: { first_name: 'דני', last_name: 'כהן' } })).body;
    expect((await send({ channel: 2, customer_id: dani.customer_id })).status).toBe(200);
    expect((await send({ channel: 3, customer_id: dani.customer_id })).body.error).toBe('no_sender');
    expect((await send({ channel: 2, customer_id: dani.customer_id, kind: 'template' })).body.error).toBe('invalid_kind');
    expect((await send({ channel: 7, customer_id: dani.customer_id })).body.error).toBe('invalid_channel');
    // an open Instagram window does not open Facebook's
    await fb('FB1', 'm3', 'ישן', Date.now() - 30 * 3_600_000);
    expect((await send({ channel: 3, sender_id: 'FB1' })).body.error).toBe('window_closed');
    await fb('FB1', 'm4', 'חדש');
    expect((await send({ channel: 3, sender_id: 'FB1' })).status).toBe(200);
    expect(sent.at(-1)).toMatchObject({ token: 'Bearer fb-token', body: { messaging_type: 'RESPONSE', recipient: { id: 'FB1' } } });
    // no active connection
    await a.put('/api/integrations/3').send({ is_active: false });
    expect((await send({ channel: 3, sender_id: 'FB1' })).body.error).toBe('no_connection');
  });

  it('an answer written in the Instagram / Facebook app is saved as outgoing, starts nothing, opens no window', async () => {
    const a = await adminAgent();
    await connect(a);
    const auto = (await a.post('/api/automations').send({ name: 'x', trigger_type: 6, actions: [{ seq: 1, action_type: 7, params: { user: 1, text: 'x' } }] })).body;
    await a.post(`/api/automations/${auto.id}/active`).send({ active: true });
    const echo = (object: string, to: string, mid: string, text: string) =>
      hook(object, { sender: { id: 'BIZ' }, recipient: { id: to }, timestamp: Date.now(), message: { mid, text, is_echo: true } });
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן' })).body;
    await pool.query("UPDATE crm_customer SET instagram_id = 'IG1' WHERE id = $1", [dani.id]);
    await echo('instagram', 'IG1', 'e1', 'בדרך');
    await echo('instagram', 'IG1', 'e1', 'בדרך'); // sent twice by Meta
    await echo('page', 'FB1', 'e2', 'שלום');
    const all = await messages();
    expect(all.map((m) => [m.channel, m.direction, m.sender_id, m.customer_id, m.status, m.sent_by_user_id])).toEqual([
      [2, 2, 'IG1', dani.id, 2, null],
      [3, 2, 'FB1', null, 2, null],
    ]);
    expect((await pool.query('SELECT 1 FROM crm_automation_run')).rows).toHaveLength(0);
    expect((await a.post('/api/whatsapp/send').send({ channel: 3, sender_id: 'FB1', kind: 'text', text: 'x' })).body.error).toBe('window_closed');
  });

  it('the copy of a message sent from the CRM is not saved again, also when it comes before the answer', async () => {
    const a = await adminAgent();
    await connect(a);
    await ig('IG1', 'm1', 'היי');
    const copy = (mid: string) =>
      hook('instagram', { sender: { id: 'IGACC' }, recipient: { id: 'IG1' }, timestamp: Date.now(), message: { mid, text: 'תשובה', is_echo: true } });
    const send = () => a.post('/api/whatsapp/send').send({ channel: 2, sender_id: 'IG1', kind: 'text', text: 'תשובה' });
    const first = (await send()).body;
    await copy(first.external_id);
    expect(await messages()).toHaveLength(2);
    setMetaFetch((async () => {
      await copy('early');
      return new Response(JSON.stringify({ message_id: 'early' }));
    }) as any);
    expect((await send()).body).toMatchObject({ status: 2, external_id: 'early', sent_by_user_id: 1 });
    expect(await messages()).toHaveLength(3);
  });

  it('delivered and read, also when Facebook gives only a time', async () => {
    const a = await adminAgent();
    await connect(a);
    await ig('IG1', 'm1', 'א');
    await fb('FB1', 'm2', 'ב');
    const send = async (b: any) => (await a.post('/api/whatsapp/send').send({ kind: 'text', text: 'x', ...b })).body;
    const i = await send({ channel: 2, sender_id: 'IG1' });
    const f1 = await send({ channel: 3, sender_id: 'FB1' });
    const f2 = await send({ channel: 3, sender_id: 'FB1' });
    const statusOf = async (id: number) => (await messages()).find((m) => m.id === id).status;
    await hook('instagram', { sender: { id: 'IG1' }, read: { mid: i.external_id } });
    expect(await statusOf(i.id)).toBe(4);
    await hook('page', { sender: { id: 'FB1' }, delivery: { mids: [f1.external_id], watermark: Date.now() } });
    expect([await statusOf(f1.id), await statusOf(f2.id)]).toEqual([3, 2]);
    await hook('page', { sender: { id: 'FB1' }, read: { watermark: Date.now() + 1000 } });
    expect([await statusOf(f1.id), await statusOf(f2.id)]).toEqual([4, 4]);
  });

  it('trigger 6: by channel, and action 14 creates a customer from an Instagram message', async () => {
    const a = await adminAgent();
    await connect(a);
    const make = async (body: any) => {
      const r = (await a.post('/api/automations').send({ trigger_type: 6, name: 'x', ...body })).body;
      expect((await a.post(`/api/automations/${r.id}/active`).send({ active: true })).status).toBe(200);
      return r;
    };
    const igOnly = await make({
      channel: 2,
      new_contacts_only: true,
      actions: [
        { seq: 1, action_type: 14, params: {} },
        { seq: 2, action_type: 7, params: { user: 1, text: '{customer.first_name} {customer.last_name}' } },
      ],
    });
    expect(igOnly.channel).toBe(2);
    const any = await make({ actions: [{ seq: 1, action_type: 7, params: { user: 1, text: 'הודעה: {message.body}' } }] });
    expect(any.channel).toBeNull();
    await ig('IG1', 'm1', 'היי');
    await fb('FB1', 'm2', 'שלום');
    while (await runDue());
    const runs = (await pool.query('SELECT automation_id, status FROM crm_automation_run ORDER BY id')).rows;
    expect(runs).toEqual([
      { automation_id: igOnly.id, status: 3 },
      { automation_id: any.id, status: 3 },
      { automation_id: any.id, status: 3 },
    ]);
    const c = (await pool.query('SELECT * FROM crm_customer')).rows;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ first_name: 'דני כהן', last_name: 'אינסטגרם', instagram_id: 'IG1', phone: null });
    expect((await messages()).map((m) => m.customer_id)).toEqual([c[0].id, null]);
    expect((await pool.query('SELECT text FROM crm_notification ORDER BY text')).rows.map((r) => r.text)).toEqual(
      ['דני כהן אינסטגרם', 'הודעה: היי', 'הודעה: שלום'].sort(),
    );
    // the channel belongs to trigger 6 only
    expect((await a.post('/api/automations').send({ name: 'x', trigger_type: 3, channel: 2, actions: [] })).body.channel).toBeNull();
  });
});
