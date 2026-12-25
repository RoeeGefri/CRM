import { pool, query, type Db } from '../db.js';

// The customer for a phone (Q14): the most recently created one, and whether more than one has it.
export async function customerByPhone(phone: string, db: Db = pool): Promise<{ id: number | null; several: boolean }> {
  const rows = await query<{ id: number }>('SELECT id FROM crm_customer WHERE phone = $1 ORDER BY created_at DESC, id DESC', [phone], db);
  return { id: rows[0]?.id ?? null, several: rows.length > 1 };
}
