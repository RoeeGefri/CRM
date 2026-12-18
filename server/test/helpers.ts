import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';

export const app = createApp();

// Empties every table except the migrations list, so each test file starts clean.
export async function resetDb() {
  const { rows } = await pool.query<{ tablename: string }>(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations'",
  );
  if (rows.length) {
    await pool.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  }
  // Tables that must always have their single row are re-seeded by the migration's seed function.
  await pool.query("DO $$ BEGIN IF to_regproc('crm_seed') IS NOT NULL THEN PERFORM crm_seed(); END IF; END $$");
}

export async function makeUser(email: string, role = 2, fullName = email.split('@')[0]) {
  const { rows } = await pool.query(
    'INSERT INTO crm_user (full_name, email, role) VALUES ($1, $2, $3) RETURNING *',
    [fullName, email, role],
  );
  return rows[0];
}

// A logged-in agent (keeps the session cookie between requests).
export async function loginAs(email: string) {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/dev-login').send({ email });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

export async function adminAgent() {
  await makeUser('admin@test.com', 1, 'Admin');
  return loginAs('admin@test.com');
}
