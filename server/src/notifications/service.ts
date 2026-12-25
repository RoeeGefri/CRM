import { one, query, pool, type Db } from '../db.js';
import { badRequest, forbidden, notFound } from '../errors.js';
import { getUser } from '../users/service.js';

export interface Notification {
  id: number;
  user_id: number;
  text: string;
  customer_id: number | null;
  event_id: number | null;
  run_id: number | null;
  reminder_id: number | null;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
}

// יצירת התראה. Called by automation action 7 and by due reminders. If only the event is given, its customer is filled in.
export async function createNotification(
  input: {
    user_id: number;
    text: string;
    customer_id?: number | null;
    event_id?: number | null;
    run_id?: number | null;
    reminder_id?: number | null;
  },
  db: Db = pool,
): Promise<Notification> {
  const user = await getUser(input.user_id, db);
  if (!user) throw notFound('משתמש');
  if (!user.is_active) throw badRequest('user_inactive', 'משתמש לא פעיל');
  if (!input.text?.trim()) throw badRequest('required', 'חסר טקסט');
  let customerId = input.customer_id ?? null;
  if (input.event_id) {
    const ev = await one<{ customer_id: number }>('SELECT customer_id FROM crm_event WHERE id = $1', [input.event_id], db);
    if (!ev) throw notFound('אירוע');
    if (customerId && customerId !== ev.customer_id) throw badRequest('event_other_customer', 'האירוע של לקוח אחר');
    customerId = ev.customer_id;
  }
  return (await one<Notification>(
    `INSERT INTO crm_notification (user_id, text, customer_id, event_id, run_id, reminder_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
    [user.id, input.text.trim(), customerId, input.event_id ?? null, input.run_id ?? null, input.reminder_id ?? null],
    db,
  ))!;
}

// ההתראות שלי: newest first. Every user sees only their own, admins too.
export async function myNotifications(userId: number, limit = 50) {
  return query<Notification & { customer_name: string | null }>(
    `SELECT n.*, c.first_name || ' ' || c.last_name AS customer_name
     FROM crm_notification n LEFT JOIN crm_customer c ON c.id = n.customer_id
     WHERE n.user_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT $2`,
    [userId, Math.min(Math.max(Number(limit) || 50, 1), 500)],
  );
}

// מספר שלא נקראו
export async function unreadCount(userId: number): Promise<number> {
  const r = await one<{ n: number }>(
    'SELECT count(*)::int AS n FROM crm_notification WHERE user_id = $1 AND NOT is_read',
    [userId],
  );
  return r!.n;
}

// פתיחת התראה: marks it read and returns where to go: the event, else the customer, else the reminder.
export async function openNotification(userId: number, id: number): Promise<{ link: string | null }> {
  const n = await one<Notification>('SELECT * FROM crm_notification WHERE id = $1', [id]);
  if (!n) throw notFound('התראה');
  if (n.user_id !== userId) throw forbidden();
  if (!n.is_read) {
    await pool.query('UPDATE crm_notification SET is_read = TRUE, read_at = now() WHERE id = $1', [id]);
  }
  if (n.event_id) return { link: `/events/${n.event_id}` };
  if (n.customer_id) return { link: `/customers/${n.customer_id}` };
  return { link: n.reminder_id ? `/reminders/${n.reminder_id}` : null };
}

// סימון הכל כנקרא: returns how many were marked.
export async function markAllRead(userId: number): Promise<number> {
  const r = await pool.query('UPDATE crm_notification SET is_read = TRUE, read_at = now() WHERE user_id = $1 AND NOT is_read', [
    userId,
  ]);
  return r.rowCount ?? 0;
}
