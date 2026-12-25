// Reminders process (7): add, update, cancel, my reminders, fire due reminders.
// A user sees, edits and cancels only their own reminders (admins too).
import { one, query, pool, tx } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { getCustomer } from '../customers/service.js';
import { createNotification } from '../notifications/service.js';

export const REMINDER = { WAITING: 1, FIRED: 2, CANCELED: 3 } as const;

export interface Reminder {
  id: number;
  user_id: number;
  customer_id: number | null;
  event_id: number | null;
  notes: string;
  remind_at: string;
  status: number;
  created_at: string;
}

function cleanNotes(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) throw badRequest('required', 'חסרות הערות');
  return s;
}

function cleanRemindAt(v: unknown): Date {
  if (v === null || v === undefined || v === '') throw badRequest('required', 'חסר מועד');
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw badRequest('invalid_date', 'מועד לא תקין');
  return d;
}

function checkFuture(d: Date): void {
  if (d.getTime() <= Date.now()) throw badRequest('past_date', 'המועד כבר עבר');
}

const idOrNull = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

// Both are optional. An event fills in its customer; another customer next to it is an error.
async function resolveLinks(customerId: number | null, eventId: number | null) {
  if (eventId !== null) {
    const ev = await one<{ customer_id: number }>('SELECT customer_id FROM crm_event WHERE id = $1', [eventId]);
    if (!ev) throw notFound('אירוע');
    if (customerId !== null && customerId !== ev.customer_id) throw badRequest('event_other_customer', 'האירוע של לקוח אחר');
    return { customerId: ev.customer_id, eventId };
  }
  if (customerId !== null) await getCustomer(customerId);
  return { customerId, eventId: null };
}

async function ownReminder(userId: number, id: number): Promise<Reminder> {
  const r = await one<Reminder>('SELECT * FROM crm_reminder WHERE id = $1', [id]);
  if (!r) throw notFound('תזכורת');
  if (r.user_id !== userId) throw forbidden();
  return r;
}

// הוספת תזכורת
export async function addReminder(userId: number, input: Record<string, unknown>): Promise<Reminder> {
  const notes = cleanNotes(input.notes);
  const at = cleanRemindAt(input.remind_at);
  checkFuture(at);
  const links = await resolveLinks(idOrNull(input.customer_id), idOrNull(input.event_id));
  return (await one<Reminder>(
    'INSERT INTO crm_reminder (user_id, customer_id, event_id, notes, remind_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
    [userId, links.customerId, links.eventId, notes, at],
  ))!;
}

// עדכון תזכורת: only the fields that were sent. A new time returns the reminder to waiting, also after it fired or was canceled.
export async function updateReminder(userId: number, id: number, changes: Record<string, unknown>): Promise<Reminder> {
  const cur = await ownReminder(userId, id);
  const notes = 'notes' in changes ? cleanNotes(changes.notes) : cur.notes;
  let links = { customerId: cur.customer_id, eventId: cur.event_id };
  if ('customer_id' in changes || 'event_id' in changes) {
    const eventId = 'event_id' in changes ? idOrNull(changes.event_id) : cur.event_id;
    // a new event brings its own customer, unless a customer was sent too
    const customerId = 'customer_id' in changes ? idOrNull(changes.customer_id) : eventId !== null ? null : cur.customer_id;
    links = await resolveLinks(customerId, eventId);
  }
  let at = new Date(cur.remind_at);
  let newTime = false;
  if ('remind_at' in changes) {
    const d = cleanRemindAt(changes.remind_at);
    if (d.getTime() !== at.getTime()) {
      checkFuture(d);
      at = d;
      newTime = true;
    }
  }
  return (await one<Reminder>(
    `UPDATE crm_reminder SET notes = $2, customer_id = $3, event_id = $4, remind_at = $5,
       status = CASE WHEN $6 THEN 1 ELSE status END WHERE id = $1 RETURNING *`,
    [id, notes, links.customerId, links.eventId, at, newTime],
  ))!;
}

// ביטול תזכורת: only a waiting reminder can be canceled. One that already fired stays as it is.
export async function cancelReminder(userId: number, id: number): Promise<Reminder> {
  await ownReminder(userId, id);
  const r = await one<Reminder>('UPDATE crm_reminder SET status = 3 WHERE id = $1 AND status = 1 RETURNING *', [id]);
  if (!r) throw badRequest('not_waiting', 'אפשר לבטל רק תזכורת ממתינה');
  return r;
}

// התזכורות שלי: by status (waiting by default, 'all' for every status), customer and event, the nearest first.
export async function myReminders(userId: number, filter: { status?: string; customer_id?: number; event_id?: number } = {}) {
  const params: unknown[] = [userId];
  const where = ['r.user_id = $1'];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(`${sql} = $${params.length}`);
  };
  if (filter.status !== 'all') {
    const status = Number(filter.status ?? REMINDER.WAITING);
    if (![1, 2, 3].includes(status)) throw badRequest('invalid_filter', 'סטטוס לא תקין');
    add('r.status', status);
  }
  if (filter.customer_id) add('r.customer_id', filter.customer_id);
  if (filter.event_id) add('r.event_id', filter.event_id);
  return query<Reminder & { customer_name: string | null; flow_name: string | null }>(
    `SELECT r.*, c.first_name || ' ' || c.last_name AS customer_name, f.name AS flow_name
     FROM crm_reminder r
     LEFT JOIN crm_customer c ON c.id = r.customer_id
     LEFT JOIN crm_event e ON e.id = r.event_id
     LEFT JOIN crm_flow f ON f.id = e.flow_id
     WHERE ${where.join(' AND ')} ORDER BY r.remind_at, r.id`,
    params,
  );
}

// הפעלת תזכורות: every minute. Each waiting reminder whose time came becomes a notification, once.
// The row is locked, so two servers (or two ticks) never fire the same reminder twice.
// A deactivated user gets no notifications; their reminders keep waiting.
export async function fireDueReminders(): Promise<number> {
  const due = await query<{ id: number }>(
    `SELECT r.id FROM crm_reminder r JOIN crm_user u ON u.id = r.user_id
     WHERE r.status = 1 AND r.remind_at <= now() AND u.is_active ORDER BY r.remind_at, r.id LIMIT 500`,
    [],
    pool,
  );
  let fired = 0;
  for (const { id } of due) {
    try {
      fired += await tx(async (db) => {
        const r = await one<Reminder>(
          'SELECT * FROM crm_reminder WHERE id = $1 AND status = 1 AND remind_at <= now() FOR UPDATE SKIP LOCKED',
          [id],
          db,
        );
        if (!r) return 0;
        await createNotification(
          { user_id: r.user_id, text: r.notes, customer_id: r.customer_id, event_id: r.event_id, reminder_id: r.id },
          db,
        );
        await db.query('UPDATE crm_reminder SET status = 2 WHERE id = $1', [r.id]);
        return 1;
      });
    } catch (e) {
      console.error('reminder', id, e);
    }
  }
  return fired;
}
