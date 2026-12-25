import { one, query, pool, type Db } from '../db.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { normalizePhone } from '../phone.js';
import { emit } from '../hooks.js';

export interface Customer {
  id: number;
  first_name: string;
  last_name: string;
  birth_date: string | null;
  id_number: string | null;
  phone: string | null;
  email: string | null;
  gender: number | null;
  city: string | null;
  street: string | null;
  zip_code: string | null;
  notes: string | null;
  instagram_id: string | null; // set by linking a conversation, not by the form
  facebook_id: string | null;
  created_at: string;
  updated_at: string;
}

// The fields a user can set. id, created_at, updated_at are set by the system.
export const CUSTOMER_FIELDS = [
  'first_name',
  'last_name',
  'birth_date',
  'id_number',
  'phone',
  'email',
  'gender',
  'city',
  'street',
  'zip_code',
  'notes',
] as const;
export type CustomerField = (typeof CUSTOMER_FIELDS)[number];

const REQUIRED: CustomerField[] = ['first_name', 'last_name'];

export const LABELS: Record<CustomerField | 'id' | 'created_at' | 'updated_at', string> = {
  id: 'מזהה',
  first_name: 'שם',
  last_name: 'שם משפחה',
  birth_date: 'תאריך לידה',
  id_number: 'ת״ז',
  phone: 'טלפון',
  email: 'מייל',
  gender: 'מגדר',
  city: 'עיר',
  street: 'רחוב',
  zip_code: 'מיקוד',
  notes: 'הערות',
  created_at: 'תאריך יצירה',
  updated_at: 'תאריך עדכון',
};

// Checks and normalizes one field value. undefined = not sent, null = cleared.
export function cleanCustomerField(field: CustomerField, value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === 'string' && value.trim() === '')) {
    if (REQUIRED.includes(field)) throw badRequest('required', `חסר ${LABELS[field]}`);
    return null;
  }
  switch (field) {
    case 'gender': {
      const n = Number(value);
      if (n !== 1 && n !== 2) throw badRequest('invalid_gender', 'מגדר לא תקין');
      return n;
    }
    case 'birth_date': {
      const s = String(value);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) {
        throw badRequest('invalid_date', 'תאריך לידה לא תקין');
      }
      return s;
    }
    case 'phone': {
      const p = normalizePhone(String(value));
      if (p.length < 8 || p.length > 15) throw badRequest('invalid_phone', 'טלפון לא תקין');
      return p;
    }
    case 'email': {
      const s = String(value).trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw badRequest('invalid_email', 'מייל לא תקין');
      return s;
    }
    default:
      return String(value).trim();
  }
}

async function checkIdNumber(idNumber: unknown, exceptId: number | null, db: Db) {
  if (idNumber === null || idNumber === undefined) return;
  const dup = await one(
    'SELECT id FROM crm_customer WHERE id_number = $1 AND id IS DISTINCT FROM $2',
    [idNumber, exceptId],
    db,
  );
  if (dup) throw new AppError(409, 'id_number_exists', 'ת״ז כבר קיימת אצל לקוח אחר');
}

export async function getCustomer(id: number, db: Db = pool): Promise<Customer> {
  const c = await one<Customer>('SELECT * FROM crm_customer WHERE id = $1', [id], db);
  if (!c) throw notFound('לקוח');
  return c;
}

// הקמת לקוח
export async function createCustomer(input: Record<string, unknown>, db: Db = pool): Promise<Customer> {
  const values: Record<string, unknown> = {};
  for (const f of CUSTOMER_FIELDS) {
    const v = cleanCustomerField(f, input[f]);
    values[f] = v === undefined ? null : v;
  }
  for (const f of REQUIRED) if (values[f] === null) throw badRequest('required', `חסר ${LABELS[f]}`);
  await checkIdNumber(values.id_number, null, db);
  const cols = CUSTOMER_FIELDS.join(', ');
  const params = CUSTOMER_FIELDS.map((_, i) => `$${i + 1}`).join(', ');
  const customer = (await one<Customer>(
    `INSERT INTO crm_customer (${cols}) VALUES (${params}) RETURNING *`,
    CUSTOMER_FIELDS.map((f) => values[f]),
    db,
  ))!;
  if (db === pool) await emit({ type: 'customer.created', customerId: customer.id });
  return customer;
}

// עדכון לקוח: only the fields that were sent. Also returns which fields really changed.
export async function updateCustomer(
  id: number,
  changes: Record<string, unknown>,
  db: Db = pool,
): Promise<{ customer: Customer; changed: CustomerField[]; before: Customer }> {
  const before = await getCustomer(id, db);
  const sets: string[] = [];
  const params: unknown[] = [id];
  const changed: CustomerField[] = [];
  for (const f of CUSTOMER_FIELDS) {
    if (!(f in changes)) continue;
    const v = cleanCustomerField(f, changes[f]);
    if (f === 'id_number') await checkIdNumber(v, id, db);
    params.push(v);
    sets.push(`${f} = $${params.length}`);
    if (String(before[f] ?? '') !== String(v ?? '')) changed.push(f);
  }
  if (!sets.length) return { customer: before, changed, before };
  const customer = (await one<Customer>(
    `UPDATE crm_customer SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`,
    params,
    db,
  ))!;
  if (changed.length && db === pool) await emit({ type: 'customer.changed', customerId: id, fields: changed });
  return { customer, changed, before };
}

// חיפוש לקוח: every filter is a field and a value, and all filters must match (AND).
// An empty value matches customers where the field is empty.
export async function searchCustomers(filters: { field: string; value: unknown }[], limit = 500): Promise<Customer[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  for (const { field, value } of Array.isArray(filters) ? filters : []) {
    if (field === 'id') {
      params.push(Number(value) || 0);
      where.push(`id = $${params.length}`);
      continue;
    }
    if (!CUSTOMER_FIELDS.includes(field as CustomerField)) {
      throw badRequest('invalid_filter', `אי אפשר לסנן לפי ${field}`);
    }
    if (value === null || value === undefined || String(value).trim() === '') {
      where.push(`${field} IS NULL`);
      continue;
    }
    const v = cleanCustomerField(field as CustomerField, value);
    params.push(v);
    // Text fields match without regard to upper/lower case.
    if (typeof v === 'string' && !['birth_date', 'phone'].includes(field)) {
      where.push(`lower(${field}) = lower($${params.length})`);
    } else {
      where.push(`${field} = $${params.length}`);
    }
  }
  params.push(Math.min(Math.max(Number(limit) || 500, 1), 5000));
  return query<Customer>(
    `SELECT * FROM crm_customer ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY last_name, first_name, id LIMIT $${params.length}`,
    params,
  );
}
