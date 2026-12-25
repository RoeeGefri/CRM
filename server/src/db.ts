import pg from 'pg';
import { config } from './config.js';

// DATE columns come back as 'YYYY-MM-DD' strings, not JS Dates (avoids timezone shifts).
pg.types.setTypeParser(1082, (v) => v);
// BIGINT ids come back as numbers.
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: config.pgPoolMax });

// DB_SCHEMA: every connection works inside that schema (tables are created and read there).
if (config.dbSchema) {
  pool.on('connect', (client) => {
    client.query(`SET search_path TO "${config.dbSchema}", public`).catch(() => {});
  });
}

export type Db = pg.Pool | pg.PoolClient;

export async function query<T extends pg.QueryResultRow = any>(
  text: string,
  params: unknown[] = [],
  db: Db = pool,
): Promise<T[]> {
  const res = await db.query<T>(text, params);
  return res.rows;
}

export async function one<T extends pg.QueryResultRow = any>(
  text: string,
  params: unknown[] = [],
  db: Db = pool,
): Promise<T | undefined> {
  const rows = await query<T>(text, params, db);
  return rows[0];
}

export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}
