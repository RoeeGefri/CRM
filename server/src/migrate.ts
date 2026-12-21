import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool } from './db.js';

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations');

// Runs every .sql file in server/migrations that has not run yet, in name order.
// The list of files that ran is kept in schema_migrations (infrastructure, not part of the ERD).
export async function migrate(log = true): Promise<void> {
  if (config.dbSchema) {
    await pool.query(`CREATE SCHEMA IF NOT EXISTS "${config.dbSchema}"`);
    // never create the tables anywhere else (e.g. in a shared database's public schema)
    const cur = (await pool.query<{ s: string }>('SELECT current_schema() AS s')).rows[0]?.s;
    if (cur !== config.dbSchema) throw new Error(`expected schema ${config.dbSchema}, connection is on ${cur}`);
  }
  await pool.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, ran_at TIMESTAMPTZ NOT NULL DEFAULT now())',
  );
  const done = new Set(
    (await pool.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
  );
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      if (log) console.log(`migrated ${file}`);
    } catch (e) {
      await client.query('ROLLBACK');
      throw new Error(`migration ${file} failed: ${(e as Error).message}`);
    } finally {
      client.release();
    }
  }
}
