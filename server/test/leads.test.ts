import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { runDue } from '../src/automations/engine.js';
import { receiveLead } from '../src/leads/service.js';
import { setMetaFetch } from '../src/whatsapp/meta.js';
import { adminAgent, app, loginAs, makeUser, resetDb } from './helpers.js';

beforeEach(resetDb);
afterAll(() => pool.end());

const leads = async () => (await pool.query('SELECT * FROM crm_lead ORDER BY id')).rows;
const site = { form_type: 1, source: 3 };

const googleBody = (over = {}) => ({
  lead_id: 'G1',
  google_key: 'g-key',
  campaign_id: 777,
  user_column_data: [
    { column_id: 'FULL_NAME', string_value: 'רונית לוי', column_name: 'Full Name' },
    { column_id: 'PHONE_NUMBER', string_value: '+972541112222', column_name: 'User Phone' },
    { column_id: 'EMAIL', string_value: 'ronit@example.com', column_name: 'User Email' },
    { column_id: 'JOB_TITLE', string_value: 'מנהלת', column_name: 'Job Title' },
  ],
  ...over,
});

const leadgen = (id: string) => ({ object: 'page', entry: [{ id: 'PAGE', changes: [{ field: 'leadgen', value: { leadgen_id: id, page_id: 'PAGE', form_id: 'F' } }] }] });

describe('stage 9: leads', () => {
  it('receive: matched by phone (the newest customer), unknown stays unassigned, the same external id once', async () => {
    const a = await adminAgent();
    await a.post('/api/customers').send({ first_name: 'דני', last_name: 'ישן', phone: '050-1234567' });
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'חדש', phone: '050-1234567' })).body;
    expect(await receiveLead({ ...site, name: 'דני', phone: '050-1234567' })).toMatchObject({ customer_id: dani.id, phone: '972501234567' });
    expect(await receiveLead({ ...site, name: 'רונית', phone: '054-1112222' })).toMatchObject({ customer_id: null });
    expect(await receiveLead({ form_type: 2, source: 1, name: 'x', external_id: 'e1' })).toBeTruthy();
    expect(await receiveLead({ form_type: 2, source: 1, name: 'x', external_id: 'e1' })).toBeNull();
    expect(await leads()).toHaveLength(3);
    expect((await pool.query('SELECT count(*)::int AS n FROM crm_customer')).rows[0].n).toBe(2); // no customer was created
  });

  it('list: by form, source, unassigned and customer, the newest first', async () => {
    const a = await adminAgent();
    const dani = (await a.post('/api/customers').send({ first_name: 'דני', last_name: 'כהן', phone: '050-1234567' })).body;
    await receiveLead({ form_type: 1, source: 1, name: 'לחץ על מודעה', phone: '0501234567' });
    await receiveLead({ form_type: 2, source: 1, name: 'בתוך גוגל' });
    await receiveLead({ form_type: 3, source: 2, name: 'מטא' });
    await makeUser('dana@x.com');
    const u = await loginAs('dana@x.com');
    const names = async (q = '') => (await u.get(`/api/leads${q}`)).body.map((l: any) => l.name);
    expect(await names()).toEqual(['מטא', 'בתוך גוגל', 'לחץ על מודעה']);
    expect(await names('?source=1')).toEqual(['בתוך גוגל', 'לחץ על מודעה']);
    expect(await names('?form_type=3')).toEqual(['מטא']);
    expect(await names('?unassigned=1')).toEqual(['מטא', 'בתוך גוגל']);
    expect(await names(`?customer_id=${dani.id}`)).toEqual(['לחץ על מודעה']);
    expect((await request(app).get('/api/leads')).status).toBe(401);
  });

  it('link: to an existing customer, or a new one with the name, phone and email of the lead', async () => {
    const a = await adminAgent();
    const l1 = (await receiveLead({ ...site, name: 'רונית לוי', phone: '054-1112222', email: 'ronit@example.com' }))!;
    const r = (await a.post(`/api/leads/${l1.id}/link`).send({ customer: { first_name: 'רונית', last_name: 'לוי' } })).body;
    expect((await a.get(`/api/customers/${r.customer_id}`)).body).toMatchObject({ first_name: 'רונית', phone: '972541112222', email: 'ronit@example.com' });
    // a form can hold anything: a bad email or phone doesn't block the new customer
    const l2 = (await receiveLead({ ...site, name: 'יוסי', phone: '12', email: 'לא מייל' }))!;
    const r2 = (await a.post(`/api/leads/${l2.id}/link`).send({ customer: { first_name: 'יוסי', last_name: 'כ' } })).body;
    expect((await a.get(`/api/customers/${r2.customer_id}`)).body).toMatchObject({ phone: null, email: null });
    const l3 = (await receiveLead({ ...site, name: 'אח של רונית' }))!;
    expect((await a.post(`/api/leads/${l3.id}/link`).send({ customer_id: r.customer_id })).body.customer_id).toBe(r.customer_id);
    expect((await a.post(`/api/leads/${l3.id}/link`).send({})).status).toBe(400);
    expect((await a.post('/api/leads/999/link').send({ customer_id: 1 })).status).toBe(404);
  });

  it('Google: only with the right key, test leads are not saved, a repeated lead is skipped', async () => {
    const a = await adminAgent();
    const post = (b: any) => request(app).post('/api/leads/google').send(b);
    expect((await post(googleBody())).status).toBe(401); // no connection yet
    expect((await a.put('/api/integrations/4').send({ is_active: true })).body.error).toBe('integration_incomplete');
    await a.put('/api/integrations/4').send({ is_active: true, webhook_verify_token: 'g-key' });
    expect((await post(googleBody({ google_key: 'wrong' }))).status).toBe(401);
    expect((await post(googleBody({ google_key: undefined }))).status).toBe(401);
    const test = await post(googleBody({ is_test: true }));
    expect([test.status, test.body]).toEqual([200, {}]);
    expect(await leads()).toHaveLength(0);
    const ok = await post(googleBody());
    expect([ok.status, ok.body]).toEqual([200, {}]);
    expect((await post(googleBody())).status).toBe(200);
    const all = await leads();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ form_type: 2, source: 1, campaign: '777', name: 'רונית לוי', phone: '972541112222', email: 'ronit@example.com', message: 'Job Title: מנהלת' });
  });

  it('Meta: the details are fetched by id; a failed fetch answers 500 so Meta tries again', async () => {
    const a = await adminAgent();
    const post = (b: any) => request(app).post('/api/whatsapp/webhook').send(b);
    expect((await post(leadgen('L0'))).status).toBe(200); // no connection: nothing to retry for
    await a.put('/api/integrations/3').send({ is_active: true, account_id: 'PAGE', access_token: 'fb-token' });
    let mode: 'down' | 'no-campaign' | 'ok' = 'down';
    setMetaFetch((async (url: string, init: any) => {
      expect(init.headers.Authorization).toBe('Bearer fb-token');
      if (mode === 'down') return new Response('{}', { status: 500 });
      if (mode === 'no-campaign' && String(url).includes('campaign')) return new Response(JSON.stringify({ error: { message: 'permission' } }), { status: 403 });
      return new Response(
        JSON.stringify({
          id: 'L1',
          ...(String(url).includes('campaign') ? { campaign_name: 'קמפיין חורף' } : {}),
          field_data: [
            { name: 'full_name', values: ['משה דוד'] },
            { name: 'phone_number', values: ['+972523334444'] },
            { name: 'באיזה_שירות', values: ['אתר', 'לוגו'] },
          ],
        }),
      );
    }) as any);
    expect((await post(leadgen('L1'))).status).toBe(500);
    expect(await leads()).toHaveLength(0);
    mode = 'ok';
    expect((await post(leadgen('L1'))).status).toBe(200);
    expect((await post(leadgen('L1'))).status).toBe(200);
    mode = 'no-campaign';
    expect((await post(leadgen('L2'))).status).toBe(200);
    const all = await leads();
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ form_type: 3, source: 2, campaign: 'קמפיין חורף', name: 'משה דוד', phone: '972523334444', message: 'באיזה שירות: אתר, לוגו' });
    expect(all[1]).toMatchObject({ campaign: null, name: 'משה דוד' });
  });

  it('site: closed without a secret; an ad click that ended in the site form counts as paid', async () => {
    const post = (b: any, key = 'site-secret') => request(app).post('/api/leads/site').set('Authorization', `Bearer ${key}`).send(b);
    config.siteLeadSecret = '';
    expect((await post({ name: 'x' }, '')).status).toBe(404);
    config.siteLeadSecret = 'site-secret';
    try {
      expect((await post({ name: 'x' }, 'wrong')).status).toBe(401);
      expect((await post({})).status).toBe(400);
      expect((await post({ name: 'א', source_key: 'google_ads', campaign: 'c1' })).status).toBe(201);
      await post({ name: 'ב', source_key: 'meta_ads' });
      await post({ name: 'ג', source_key: 'organic', message: 'שלום' });
    } finally {
      config.siteLeadSecret = '';
    }
    expect((await leads()).map((l) => [l.form_type, l.source, l.campaign, l.message])).toEqual([
      [1, 1, 'c1', null],
      [1, 2, null, null],
      [1, 3, null, 'שלום'],
    ]);
  });

  it('trigger 7: filtered by form and source; IF no customer, create one from the lead', async () => {
    const a = await adminAgent();
    const make = async (extra: any) => {
      const r = await a.post('/api/automations').send({ name: 'פנייה', trigger_type: 7, ...extra });
      expect(r.status).toBe(201);
      await a.post(`/api/automations/${r.body.id}/active`).send({ active: true });
      return r.body;
    };
    const auto = await make({
      lead_source: 1,
      actions: [
        { seq: 1, action_type: 10, conditions: [{ source: 9, operator: 1, value: 'no' }], then_seq: 2, else_seq: 3 },
        { seq: 2, action_type: 14, params: {} },
        { seq: 3, action_type: 7, params: { user: 1, text: '{lead.name} | {lead.phone} | {lead.campaign} | {lead.message} | {customer.last_name}' } },
      ],
    });
    expect(auto).toMatchObject({ lead_source: 1, lead_form_type: null });
    await make({ lead_form_type: 3, actions: [{ seq: 1, action_type: 7, params: { user: 1, text: 'מטא בלבד' } }] });
    const lead = (await receiveLead({ form_type: 1, source: 1, campaign: 'חורף', name: 'רונית', phone: '054-1112222', message: 'היי' }))!;
    await receiveLead({ form_type: 1, source: 3, name: 'לא ממומן' }); // matches neither
    const runs = (await pool.query('SELECT automation_id, lead_id FROM crm_automation_run')).rows;
    expect(runs).toEqual([{ automation_id: auto.id, lead_id: lead.id }]);
    while (await runDue());
    expect((await pool.query('SELECT text FROM crm_notification')).rows).toEqual([{ text: 'רונית | 972541112222 | חורף | היי | פנייה' }]);
    const c = (await pool.query('SELECT * FROM crm_customer')).rows;
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ first_name: 'רונית', last_name: 'פנייה', phone: '972541112222' });
    expect((await leads())[0].customer_id).toBe(c[0].id);
    expect((await pool.query('SELECT status, customer_id FROM crm_automation_run')).rows).toEqual([{ status: 3, customer_id: c[0].id }]);
    // action 14 belongs to triggers 6 and 7 only; the lead filters to trigger 7 only
    expect((await a.post('/api/automations').send({ name: 'x', trigger_type: 3, actions: [{ seq: 1, action_type: 14 }] })).status).toBe(400);
    expect((await a.post('/api/automations').send({ name: 'x', trigger_type: 3, lead_source: 1, actions: [] })).body.lead_source).toBeNull();
    expect((await a.post('/api/automations').send({ name: 'x', trigger_type: 7, lead_source: 9, actions: [] })).status).toBe(400);
  });

  it('a run that continues in another server process still knows its lead (crm_automation_run.lead_id)', async () => {
    const a = await adminAgent();
    const auto = (await a.post('/api/automations').send({ name: 'x', trigger_type: 7, actions: [{ seq: 1, action_type: 7, params: { user: 1, text: '{lead.name}' } }] })).body;
    const lead = (await receiveLead({ ...site, name: 'רונית' }))!; // the automation is off, so nothing starts here
    // a waiting step that this process did not start
    await pool.query(
      `WITH r AS (INSERT INTO crm_automation_run (automation_id, status, lead_id) VALUES ($1, 2, $2) RETURNING id)
       INSERT INTO crm_automation_run_step (run_id, action_id, status) SELECT id, $3, 1 FROM r`,
      [auto.id, lead.id, auto.actions[0].id],
    );
    await runDue();
    expect((await pool.query('SELECT text FROM crm_notification')).rows).toEqual([{ text: 'רונית' }]);
  });
});
