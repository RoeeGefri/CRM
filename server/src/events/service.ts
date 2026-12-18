import { one, query, pool, tx, type Db } from '../db.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { getCustomer } from '../customers/service.js';
import { getFlow, getState, possibleTransitions } from '../flows/service.js';
import { getUser } from '../users/service.js';
import { emit } from '../hooks.js';

export interface CrmEvent {
  id: number;
  customer_id: number;
  flow_id: number;
  opened_date: string;
  owner_user_id: number | null;
}
export interface EventRow extends CrmEvent {
  flow_name: string;
  current_state_id: number;
  current_state_name: string;
  current_state_is_end: boolean;
  customer_name: string;
  owner_name: string | null;
}
export interface LogRow {
  id: number;
  event_id: number;
  seq: number;
  to_state_id: number;
  changed_at: string;
  changed_by_user_id: number | null;
  is_canceled: boolean;
  canceled_at: string | null;
  canceled_by_user_id: number | null;
}

// The latest non-canceled log row of every event (uses the (event_id, seq) index).
const CURRENT = `
  SELECT DISTINCT ON (event_id) event_id, to_state_id
  FROM crm_event_state_log WHERE NOT is_canceled
  ORDER BY event_id, seq DESC`;

const EVENT_ROWS = `
  SELECT e.*, f.name AS flow_name, cur.to_state_id AS current_state_id, s.name AS current_state_name,
         s.is_end AS current_state_is_end, c.first_name || ' ' || c.last_name AS customer_name,
         u.full_name AS owner_name
  FROM crm_event e
  JOIN crm_flow f ON f.id = e.flow_id
  JOIN crm_customer c ON c.id = e.customer_id
  JOIN (${CURRENT}) cur ON cur.event_id = e.id
  JOIN crm_flow_state s ON s.id = cur.to_state_id
  LEFT JOIN crm_user u ON u.id = e.owner_user_id`;

export async function getEvent(id: number, db: Db = pool): Promise<EventRow> {
  const e = await one<EventRow>(`${EVENT_ROWS} WHERE e.id = $1`, [id], db);
  if (!e) throw notFound('אירוע');
  return e;
}

async function checkOwner(ownerId: unknown, db: Db): Promise<number | null> {
  if (ownerId === null || ownerId === undefined || ownerId === '') return null;
  const u = await getUser(Number(ownerId), db);
  if (!u) throw notFound('משתמש');
  if (!u.is_active) throw badRequest('owner_inactive', 'משתמש לא פעיל');
  return u.id;
}

// פתיחת אירוע: writes history row 1 with the start state. If the flow has only one start state it may be omitted.
// byUserId is empty when an automation opens the event.
export async function openEvent(
  input: { customer_id?: unknown; flow_id?: unknown; start_state_id?: unknown; owner_user_id?: unknown },
  byUserId: number | null,
  db?: Db,
): Promise<{ event: EventRow; log: LogRow }> {
  const work = async (db: Db) => {
    const customer = await getCustomer(Number(input.customer_id), db);
    const flow = await getFlow(Number(input.flow_id), db);
    if (!flow.is_active) throw badRequest('flow_inactive', 'הסדרה לא פעילה');
    let startId: number;
    if (input.start_state_id === undefined || input.start_state_id === null || input.start_state_id === '') {
      const starts = await query<{ id: number }>(
        'SELECT id FROM crm_flow_state WHERE flow_id = $1 AND is_start ORDER BY id',
        [flow.id],
        db,
      );
      if (starts.length !== 1) throw badRequest('start_required', 'יש לבחור מצב התחלה');
      startId = starts[0].id;
    } else {
      const st = await getState(Number(input.start_state_id), db);
      if (st.flow_id !== flow.id || !st.is_start) throw badRequest('not_start_state', 'המצב אינו מצב התחלה');
      startId = st.id;
    }
    const owner = await checkOwner(input.owner_user_id, db);
    const ev = (await one<CrmEvent>(
      'INSERT INTO crm_event (customer_id, flow_id, owner_user_id) VALUES ($1, $2, $3) RETURNING *',
      [customer.id, flow.id, owner],
      db,
    ))!;
    const log = (await one<LogRow>(
      'INSERT INTO crm_event_state_log (event_id, seq, to_state_id, changed_by_user_id) VALUES ($1, 1, $2, $3) RETURNING *',
      [ev.id, startId, byUserId],
      db,
    ))!;
    return { event: await getEvent(ev.id, db), log };
  };
  if (db) return work(db);
  const res = await tx(work);
  const e = res.event;
  await emit({ type: 'event.opened', eventId: e.id, flowId: e.flow_id, customerId: e.customer_id });
  await emit({ type: 'event.entered_state', eventId: e.id, flowId: e.flow_id, customerId: e.customer_id, stateId: res.log.to_state_id });
  return res;
}

// מצב נוכחי של אירוע
export async function currentState(eventId: number, db: Db = pool): Promise<number> {
  const r = await one<{ to_state_id: number }>(
    'SELECT to_state_id FROM crm_event_state_log WHERE event_id = $1 AND NOT is_canceled ORDER BY seq DESC LIMIT 1',
    [eventId],
    db,
  );
  if (!r) throw notFound('אירוע');
  return r.to_state_id;
}

async function lockEvent(eventId: number, db: Db): Promise<CrmEvent> {
  const e = await one<CrmEvent>('SELECT * FROM crm_event WHERE id = $1 FOR NO KEY UPDATE', [eventId], db);
  if (!e) throw notFound('אירוע');
  return e;
}

// מעבר מצב: only along a transition of the flow. Next seq = highest seq + 1, including canceled rows.
export async function moveEvent(
  eventId: number,
  toStateId: unknown,
  byUserId: number | null,
  db?: Db,
): Promise<LogRow> {
  const work = async (db: Db) => {
    await lockEvent(eventId, db);
    const cur = await currentState(eventId, db);
    const allowed = await possibleTransitions(cur, db);
    if (!allowed.some((s) => s.id === Number(toStateId))) {
      throw badRequest('no_transition', 'אין מעבר כזה בסדרה');
    }
    return (await one<LogRow>(
      `INSERT INTO crm_event_state_log (event_id, seq, to_state_id, changed_by_user_id)
       VALUES ($1, (SELECT max(seq) + 1 FROM crm_event_state_log WHERE event_id = $1), $2, $3) RETURNING *`,
      [eventId, Number(toStateId), byUserId],
      db,
    ))!;
  };
  if (db) return work(db);
  const log = await tx(work);
  const e = await getEvent(eventId);
  await emit({ type: 'event.entered_state', eventId, flowId: e.flow_id, customerId: e.customer_id, stateId: log.to_state_id });
  return log;
}

// ביטול הצעד האחרון: marks the last non-canceled row as canceled. The opening row cannot be canceled.
// Undo may go back to a state even without such a transition in the flow.
export async function undoLastStep(eventId: number, byUserId: number): Promise<LogRow> {
  return tx(async (db) => {
    await lockEvent(eventId, db);
    const last = await one<LogRow>(
      'SELECT * FROM crm_event_state_log WHERE event_id = $1 AND NOT is_canceled ORDER BY seq DESC LIMIT 1',
      [eventId],
      db,
    );
    if (!last || last.seq === 1) throw badRequest('nothing_to_undo', 'נשארה רק שורת הפתיחה');
    // Q5: the state we go back to was removed from the flow. Can't happen today: a used state can't be removed.
    return (await one<LogRow>(
      `UPDATE crm_event_state_log SET is_canceled = TRUE, canceled_at = now(), canceled_by_user_id = $2
       WHERE id = $1 RETURNING *`,
      [last.id, byUserId],
      db,
    ))!;
  });
}

// היסטוריית אירוע: all rows by seq, including canceled ones, with the computed from-state.
// Active row: from = previous active row. Canceled row: from = previous active row at the time it was written,
// which is the previous row that was still active then (rows are canceled only from the end).
export async function eventHistory(eventId: number) {
  await getEvent(eventId);
  const rows = await query<
    LogRow & { to_state_name: string; changed_by_name: string | null; canceled_by_name: string | null }
  >(
    `SELECT l.*, s.name AS to_state_name, u1.full_name AS changed_by_name, u2.full_name AS canceled_by_name
     FROM crm_event_state_log l
     JOIN crm_flow_state s ON s.id = l.to_state_id
     LEFT JOIN crm_user u1 ON u1.id = l.changed_by_user_id
     LEFT JOIN crm_user u2 ON u2.id = l.canceled_by_user_id
     WHERE l.event_id = $1 ORDER BY l.seq`,
    [eventId],
  );
  return rows.map((r, i) => {
    let from: (typeof rows)[number] | undefined;
    for (let j = i - 1; j >= 0; j--) {
      const p = rows[j];
      // p was active when r was written if p is not canceled, or p was canceled after r was written.
      const activeThen = !p.is_canceled || new Date(p.canceled_at!).getTime() >= new Date(r.changed_at).getTime();
      if (activeThen) {
        from = p;
        break;
      }
    }
    return { ...r, from_state_id: from?.to_state_id ?? null, from_state_name: from?.to_state_name ?? null };
  });
}

// אירועים של לקוח
export async function customerEvents(customerId: number): Promise<EventRow[]> {
  await getCustomer(customerId);
  return query<EventRow>(`${EVENT_ROWS} WHERE e.customer_id = $1 ORDER BY e.opened_date DESC, e.id DESC`, [
    customerId,
  ]);
}

// חיפוש אירועים: filters (field + value), all must match, like customer search.
const EVENT_FILTERS: Record<string, string> = {
  id: 'e.id',
  customer_id: 'e.customer_id',
  flow_id: 'e.flow_id',
  current_state_id: 'cur.to_state_id',
  owner_user_id: 'e.owner_user_id',
  opened_date: 'e.opened_date',
};

export async function searchEvents(filters: { field: string; value: unknown }[], limit = 500): Promise<EventRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  for (const { field, value } of Array.isArray(filters) ? filters : []) {
    const col = EVENT_FILTERS[field];
    if (!col) throw badRequest('invalid_filter', `אי אפשר לסנן לפי ${field}`);
    if (value === null || value === undefined || value === '') {
      where.push(`${col} IS NULL`);
      continue;
    }
    if (field === 'opened_date') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) throw badRequest('invalid_date', 'תאריך לא תקין');
      params.push(String(value));
    } else {
      params.push(Number(value) || 0);
    }
    where.push(`${col} = $${params.length}`);
  }
  params.push(Math.min(Math.max(Number(limit) || 500, 1), 5000));
  return query<EventRow>(
    `${EVENT_ROWS} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY e.opened_date DESC, e.id DESC LIMIT $${params.length}`,
    params,
  );
}

// שינוי אחראי: set, replace or remove (empty) the owner. An inactive user is an error.
export async function changeOwner(eventId: number, ownerId: unknown, db: Db = pool): Promise<EventRow> {
  await getEvent(eventId, db);
  const owner = await checkOwner(ownerId, db);
  await db.query('UPDATE crm_event SET owner_user_id = $2 WHERE id = $1', [eventId, owner]);
  return getEvent(eventId, db);
}

