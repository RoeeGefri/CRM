// Users from the partners of the Digital Frame business system (AUTH_PROVIDER=supabase).
// public.partners is only read, never changed. Each partner with an email is mirrored into crm_user
// (all partners are admins, roee 2026-12-21); a partner that is inactive or gone is inactive here too.
import { config } from '../config.js';
import { one, pool, query } from '../db.js';
import { AppError } from '../errors.js';
import { ROLE_ADMIN, type User } from './service.js';

export const usePartners = () => config.authProvider === 'supabase';

let lastSync = 0;
// Copies the partners into crm_user. Cheap, but runs at most once every `maxAgeMs`.
export async function syncPartners(maxAgeMs = 0): Promise<void> {
  if (!usePartners() || Date.now() - lastSync < maxAgeMs) return;
  lastSync = Date.now();
  const partners = await query<{ id: string; name: string; email: string | null; active: boolean }>(
    'SELECT id, name, email, active FROM public.partners',
  );
  for (const p of partners) {
    if (!p.email) continue; // no email = no access in the business system either
    const email = p.email.trim().toLowerCase();
    const byPartner = await one<{ id: number }>('SELECT id FROM crm_user WHERE partner_id = $1', [p.id]);
    const byEmail = byPartner ? undefined : await one<{ id: number }>('SELECT id FROM crm_user WHERE email = $1', [email]);
    const id = byPartner?.id ?? byEmail?.id;
    if (id) {
      // another mirrored user may hold this email (partner changed emails): free it first
      await pool.query('UPDATE crm_user SET email = email || $2 WHERE email = $1 AND id <> $3', [email, `#old-${Date.now()}`, id]);
      await pool.query('UPDATE crm_user SET partner_id = $2, full_name = $3, email = $4, role = $5, is_active = $6 WHERE id = $1', [
        id, p.id, p.name, email, ROLE_ADMIN, p.active,
      ]);
    } else {
      await pool.query('INSERT INTO crm_user (partner_id, full_name, email, role, is_active) VALUES ($1, $2, $3, $4, $5)', [
        p.id, p.name, email, ROLE_ADMIN, p.active,
      ]);
    }
  }
  const ids = partners.filter((p) => p.email).map((p) => p.id);
  await pool.query('UPDATE crm_user SET is_active = FALSE WHERE partner_id IS NOT NULL AND NOT (partner_id = ANY($1::uuid[]))', [ids]);
}

// Tests replace the call to Supabase Auth.
export let supabaseFetch: typeof fetch = (...args) => fetch(...args);
export function setSupabaseFetch(fn: typeof fetch) {
  supabaseFetch = fn;
}

// כניסה דרך Supabase: the browser signed in with Google through the business system's Supabase Auth and
// sends its access token. Supabase tells us whose token it is; the email must be an active partner.
export async function supabaseLogin(accessToken: string): Promise<User> {
  const noLogin = new AppError(401, 'login_not_allowed', 'אין הרשאת כניסה');
  let email: string | undefined;
  try {
    const r = await supabaseFetch(`${config.supabaseUrl}/auth/v1/user`, {
      headers: { apikey: config.supabaseAnonKey, Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (r.ok) email = ((await r.json()) as { email?: string }).email?.trim().toLowerCase();
  } catch {
    throw new AppError(502, 'supabase_unreachable', 'אין חיבור לשרת הכניסה');
  }
  if (!email) throw noLogin;
  await syncPartners();
  const user = await one<User>('SELECT * FROM crm_user WHERE email = $1 AND partner_id IS NOT NULL', [email]);
  if (!user || !user.is_active) throw noLogin;
  return (await one<User>('UPDATE crm_user SET last_login_at = now() WHERE id = $1 RETURNING *', [user.id]))!;
}
