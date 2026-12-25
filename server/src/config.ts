// All settings come from environment variables (see .env.example in the repo root).
const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3001),
  isProduction: env.NODE_ENV === 'production',
  databaseUrl:
    env.NODE_ENV === 'test'
      ? env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/crm_test'
      : env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/crm',
  // Optional: keep all CRM tables in their own schema (e.g. "crm" on a shared Supabase database,
  // so the tables are not exposed by Supabase's public API and never mix with other tables).
  dbSchema: env.NODE_ENV === 'test' ? '' : (env.DB_SCHEMA ?? '').trim(),
  sessionSecret: env.SESSION_SECRET ?? 'dev-only-secret-change-me',
  googleClientId: env.GOOGLE_CLIENT_ID ?? '',
  // 'google' (own users, Google login) or 'supabase' (Digital Frame: users = public.partners,
  // login through that system's Supabase Auth). SUPABASE_ANON_KEY is the public (anon) key.
  authProvider: (env.AUTH_PROVIDER ?? 'google').trim() === 'supabase' ? 'supabase' : 'google',
  supabaseUrl: (env.SUPABASE_URL ?? '').replace(/\/+$/, ''),
  supabaseAnonKey: env.SUPABASE_ANON_KEY ?? '',
  // Dev login: localhost only. Never active in production, even if the flag is set.
  devLogin: env.DEV_LOGIN === 'true' && env.NODE_ENV !== 'production',
  // The automation worker runs in the server; tests drive it by hand.
  automationWorker: env.NODE_ENV !== 'test',
  // Secret for POST /api/worker/tick (the once-a-minute call that replaces the server's timers on Vercel).
  // Empty = the endpoint is off.
  cronSecret: env.CRON_SECRET ?? '',
  // Secret for POST /api/leads/site (the site's server sends its form here). Empty = the endpoint is off.
  siteLeadSecret: env.SITE_LEAD_SECRET ?? '',
  // Most connections each server instance keeps open (keep it small on Vercel + Supabase pooler).
  pgPoolMax: Number(env.PG_POOL_MAX ?? 10),
  // Time zone for time-based triggers (a birthday starts at local midnight).
  timezone: env.TZ_NAME ?? 'Asia/Jerusalem',
  // WhatsApp (Meta Cloud API)
  metaApiVersion: env.META_API_VERSION ?? 'v23.0',
  metaAppSecret: env.META_APP_SECRET ?? '',
  // Encrypts secrets saved in the database (the WhatsApp access token).
  encryptionKey: env.ENCRYPTION_KEY ?? env.SESSION_SECRET ?? 'dev-only-secret-change-me',
};

if (config.dbSchema && !/^[a-z_][a-z0-9_]*$/.test(config.dbSchema)) {
  throw new Error('DB_SCHEMA must be a plain lowercase name, e.g. crm');
}
if (config.isProduction && config.sessionSecret === 'dev-only-secret-change-me') {
  throw new Error('SESSION_SECRET must be set in production');
}
if (config.isProduction && !env.ENCRYPTION_KEY) {
  throw new Error('ENCRYPTION_KEY must be set in production');
}
