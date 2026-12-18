// All settings come from environment variables (see .env.example in the repo root).
const env = process.env;

export const config = {
  port: Number(env.PORT ?? 3001),
  isProduction: env.NODE_ENV === 'production',
  databaseUrl:
    env.NODE_ENV === 'test'
      ? env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/crm_test'
      : env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/crm',
  sessionSecret: env.SESSION_SECRET ?? 'dev-only-secret-change-me',
  googleClientId: env.GOOGLE_CLIENT_ID ?? '',
  // Dev login: localhost only. Never active in production, even if the flag is set.
  devLogin: env.DEV_LOGIN === 'true' && env.NODE_ENV !== 'production',
};

if (config.isProduction && config.sessionSecret === 'dev-only-secret-change-me') {
  throw new Error('SESSION_SECRET must be set in production');
}
