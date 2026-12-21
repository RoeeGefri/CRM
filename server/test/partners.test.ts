// Digital Frame installation: users are the partners of the business system (AUTH_PROVIDER=supabase).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { setSupabaseFetch, syncPartners } from '../src/users/partners.js';
import { app, resetDb } from './helpers.js';

// The business system's table (as in its migration 0001), only read by the CRM.
beforeAll(async () => {
  await pool.query(`CREATE TABLE IF NOT EXISTS public.partners (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL UNIQUE, email text,
    color text NOT NULL DEFAULT '#000', sort_order smallint NOT NULL DEFAULT 0, active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now())`);
});
beforeEach(async () => {
  await resetDb();
  config.authProvider = 'supabase';
  config.supabaseUrl = 'https://proj.supabase.co';
  config.supabaseAnonKey = 'anon';
  // fake Supabase Auth: token "t-<email>" belongs to <email>
  setSupabaseFetch((async (url: string, init: any) => {
    expect(url).toBe('https://proj.supabase.co/auth/v1/user');
    expect(init.headers.apikey).toBe('anon');
    const t = String(init.headers.Authorization).replace('Bearer ', '');
    if (!t.startsWith('t-')) return new Response('{}', { status: 401 });
    return new Response(JSON.stringify({ email: t.slice(2) }), { status: 200 });
  }) as any);
});
afterEach(() => {
  config.authProvider = 'google';
});
afterAll(async () => {
  await pool.query('DROP TABLE IF EXISTS public.partners');
  await pool.end();
});

const partner = async (name: string, email: string | null, active = true) =>
  (await pool.query('INSERT INTO public.partners (name, email, active) VALUES ($1, $2, $3) RETURNING id', [name, email, active])).rows[0].id;

describe('users = partners of the business system', () => {
  it('login with the Supabase token of an active partner; everyone is an admin', async () => {
    const pid = await partner('רועי', 'Roee@Example.com');
    await partner('בלי מייל', null);
    const a = request.agent(app);
    const cfg = (await a.get('/api/auth/config')).body;
    expect(cfg.supabase).toEqual({ url: 'https://proj.supabase.co', anonKey: 'anon' });
    expect(cfg.googleClientId).toBeNull();
    const r = await a.post('/api/auth/supabase').send({ access_token: 't-roee@example.com' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ full_name: 'רועי', email: 'roee@example.com', role: 1, partner_id: pid });
    expect((await a.get('/api/auth/me')).status).toBe(200);
    // admin screens work
    expect((await a.get('/api/users')).status).toBe(200);
    // only partners with an email are users
    expect((await pool.query('SELECT count(*)::int AS n FROM crm_user')).rows[0].n).toBe(1);
  });

  it('refused: bad token, not a partner, inactive partner; Google login is off', async () => {
    await partner('אבי', 'avi@example.com', false);
    const a = request.agent(app);
    expect((await a.post('/api/auth/supabase').send({ access_token: 'bad' })).status).toBe(401);
    expect((await a.post('/api/auth/supabase').send({ access_token: 't-stranger@example.com' })).status).toBe(401);
    expect((await a.post('/api/auth/supabase').send({ access_token: 't-avi@example.com' })).status).toBe(401);
    expect((await a.post('/api/auth/google').send({ credential: 'x' })).status).toBe(500);
  });

  it('a partner deactivated in the business system is kicked out; users are not managed in the CRM', async () => {
    const pid = await partner('דנה', 'dana@example.com');
    const a = request.agent(app);
    await a.post('/api/auth/supabase').send({ access_token: 't-dana@example.com' });
    expect((await a.post('/api/users').send({ full_name: 'x', email: 'x@x.com', role: 2 })).status).toBe(409);
    await pool.query('UPDATE public.partners SET active = false WHERE id = $1', [pid]);
    await syncPartners(); // the server does this at most once a minute
    expect((await a.get('/api/auth/me')).status).toBe(401);
    // the partners table itself was never changed by the CRM
    expect((await pool.query('SELECT name, email, active FROM public.partners')).rows).toEqual([{ name: 'דנה', email: 'dana@example.com', active: false }]);
  });

  it('owner options = active partners, also ones that never logged in; a renamed partner keeps the same user', async () => {
    const p1 = await partner('רועי', 'roee@example.com');
    await partner('טל', 'tal@example.com');
    const a = request.agent(app);
    await a.post('/api/auth/supabase').send({ access_token: 't-roee@example.com' });
    const before = (await pool.query('SELECT id FROM crm_user WHERE partner_id = $1', [p1])).rows[0].id;
    expect((await a.get('/api/users/options')).body.map((u: any) => u.full_name).sort()).toEqual(['טל', 'רועי']);
    await pool.query("UPDATE public.partners SET name = 'רועי ג', email = 'roee2@example.com' WHERE id = $1", [p1]);
    await syncPartners();
    const after = (await pool.query('SELECT id, full_name, email FROM crm_user WHERE partner_id = $1', [p1])).rows[0];
    expect(after).toEqual({ id: before, full_name: 'רועי ג', email: 'roee2@example.com' });
  });
});
