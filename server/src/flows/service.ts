import { one, query, pool, tx, type Db } from '../db.js';
import { AppError, badRequest, notFound } from '../errors.js';

export interface Flow {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
}
export interface FlowState {
  id: number;
  flow_id: number;
  name: string;
  is_start: boolean;
  is_end: boolean;
}
export interface FlowTransition {
  id: number;
  flow_id: number;
  from_state_id: number;
  to_state_id: number;
}
export interface FlowFull extends Flow {
  states: FlowState[];
  transitions: FlowTransition[];
}

function name(v: unknown, what: string): string {
  if (typeof v !== 'string' || !v.trim()) throw badRequest('required', `חסר שם ${what}`);
  return v.trim();
}

function bool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') throw badRequest('invalid', `ערך לא תקין: ${field}`);
  return v;
}

export async function getFlow(id: number, db: Db = pool): Promise<Flow> {
  const f = await one<Flow>('SELECT * FROM crm_flow WHERE id = $1', [id], db);
  if (!f) throw notFound('סדרה');
  return f;
}

export async function getFlowFull(id: number, db: Db = pool): Promise<FlowFull> {
  const flow = await getFlow(id, db);
  const states = await query<FlowState>('SELECT * FROM crm_flow_state WHERE flow_id = $1 ORDER BY id', [id], db);
  const transitions = await query<FlowTransition>(
    'SELECT * FROM crm_flow_transition WHERE flow_id = $1 ORDER BY id',
    [id],
    db,
  );
  return { ...flow, states, transitions };
}

export async function listFlows(): Promise<Flow[]> {
  return query<Flow>('SELECT * FROM crm_flow ORDER BY name, id');
}

export async function getState(id: number, db: Db = pool): Promise<FlowState> {
  const s = await one<FlowState>('SELECT * FROM crm_flow_state WHERE id = $1', [id], db);
  if (!s) throw notFound('מצב');
  return s;
}

// הקמת סדרה: created inactive, with no states.
export async function createFlow(input: { name?: unknown; description?: unknown }): Promise<Flow> {
  const desc = typeof input.description === 'string' && input.description.trim() ? input.description.trim() : null;
  return (await one<Flow>(
    'INSERT INTO crm_flow (name, description, is_active) VALUES ($1, $2, FALSE) RETURNING *',
    [name(input.name, 'סדרה'), desc],
  ))!;
}

// בדיקת תקינות סדרה: at least one start state, at least one end state, every state reachable from a start state.
export async function validateFlow(id: number, db: Db = pool): Promise<{ valid: boolean; errors: string[] }> {
  const { states, transitions } = await getFlowFull(id, db);
  const errors: string[] = [];
  if (!states.some((s) => s.is_start)) errors.push('אין מצב התחלה');
  if (!states.some((s) => s.is_end)) errors.push('אין מצב סיום');
  const reached = new Set(states.filter((s) => s.is_start).map((s) => s.id));
  const queue = [...reached];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const t of transitions) {
      if (t.from_state_id === cur && !reached.has(t.to_state_id)) {
        reached.add(t.to_state_id);
        queue.push(t.to_state_id);
      }
    }
  }
  if (reached.size) {
    for (const s of states) if (!reached.has(s.id)) errors.push(`אי אפשר להגיע ל״${s.name}״`);
  }
  return { valid: errors.length === 0, errors };
}

// עדכון סדרה: name, description, active. Activation runs the validity check first.
export async function updateFlow(
  id: number,
  changes: { name?: unknown; description?: unknown; is_active?: unknown },
): Promise<Flow> {
  const flow = await getFlow(id);
  const newName = changes.name === undefined ? flow.name : name(changes.name, 'סדרה');
  const newDesc =
    changes.description === undefined
      ? flow.description
      : typeof changes.description === 'string' && changes.description.trim()
        ? changes.description.trim()
        : null;
  const active = changes.is_active === undefined ? flow.is_active : bool(changes.is_active, 'is_active');
  if (active && !flow.is_active) {
    const check = await validateFlow(id);
    if (!check.valid) {
      throw new AppError(400, 'flow_invalid', `אי אפשר להפעיל: ${check.errors.join(', ')}`);
    }
  }
  return (await one<Flow>(
    'UPDATE crm_flow SET name = $2, description = $3, is_active = $4 WHERE id = $1 RETURNING *',
    [id, newName, newDesc, active],
  ))!;
}

// הוספת מצב: a flow may have several start states.
export async function addState(
  flowId: number,
  input: { name?: unknown; is_start?: unknown; is_end?: unknown },
): Promise<FlowState> {
  await getFlow(flowId);
  return (await one<FlowState>(
    'INSERT INTO crm_flow_state (flow_id, name, is_start, is_end) VALUES ($1, $2, $3, $4) RETURNING *',
    [flowId, name(input.name, 'מצב'), input.is_start === true, input.is_end === true],
  ))!;
}

// עדכון מצב: name, start and end flags. Removing the only start is allowed (the flow then fails the check).
export async function updateState(
  id: number,
  changes: { name?: unknown; is_start?: unknown; is_end?: unknown },
): Promise<FlowState> {
  const s = await getState(id);
  return (await one<FlowState>(
    'UPDATE crm_flow_state SET name = $2, is_start = $3, is_end = $4 WHERE id = $1 RETURNING *',
    [
      id,
      changes.name === undefined ? s.name : name(changes.name, 'מצב'),
      changes.is_start === undefined ? s.is_start : bool(changes.is_start, 'is_start'),
      changes.is_end === undefined ? s.is_end : bool(changes.is_end, 'is_end'),
    ],
  ))!;
}

// הוספת מעבר: both states in this flow; an existing transition is an error.
export async function addTransition(
  flowId: number,
  input: { from_state_id?: unknown; to_state_id?: unknown },
): Promise<FlowTransition> {
  await getFlow(flowId);
  const from = await getState(Number(input.from_state_id));
  const to = await getState(Number(input.to_state_id));
  if (from.flow_id !== flowId || to.flow_id !== flowId) {
    throw badRequest('state_other_flow', 'מצב מסדרה אחרת');
  }
  if (from.id === to.id) throw badRequest('same_state', 'מעבר ממצב לעצמו');
  if (await one('SELECT 1 FROM crm_flow_transition WHERE from_state_id = $1 AND to_state_id = $2', [from.id, to.id])) {
    throw new AppError(409, 'transition_exists', 'המעבר כבר קיים');
  }
  return (await one<FlowTransition>(
    'INSERT INTO crm_flow_transition (flow_id, from_state_id, to_state_id) VALUES ($1, $2, $3) RETURNING *',
    [flowId, from.id, to.id],
  ))!;
}

// הסרת מעבר. What happens to open events is Q3 (open); removing a transition does not touch them.
export async function removeTransition(id: number): Promise<FlowFull> {
  const t = await one<FlowTransition>('DELETE FROM crm_flow_transition WHERE id = $1 RETURNING *', [id]);
  if (!t) throw notFound('מעבר');
  return getFlowFull(t.flow_id);
}

// הסרת מצב, with its transitions. Q3/Q5 are open: a state that events already used is not removed (see QUESTIONS.md F1).
export async function removeState(id: number): Promise<FlowFull> {
  const s = await getState(id);
  return tx(async (db) => {
    const used = await one(
      "SELECT 1 FROM information_schema.tables WHERE table_name = 'crm_event_state_log'",
      [],
      db,
    );
    if (used && (await one('SELECT 1 FROM crm_event_state_log WHERE to_state_id = $1 LIMIT 1', [id], db))) {
      throw new AppError(409, 'state_in_use', 'יש אירועים שעברו במצב הזה, ולכן אי אפשר להסיר אותו (שאלה Q3)');
    }
    await db.query('DELETE FROM crm_flow_transition WHERE from_state_id = $1 OR to_state_id = $1', [id]);
    await db.query('DELETE FROM crm_flow_state WHERE id = $1', [id]);
    return getFlowFull(s.flow_id, db);
  });
}

// מעברים אפשריים ממצב
export async function possibleTransitions(stateId: number, db: Db = pool): Promise<FlowState[]> {
  await getState(stateId, db);
  return query<FlowState>(
    `SELECT s.* FROM crm_flow_transition t JOIN crm_flow_state s ON s.id = t.to_state_id
     WHERE t.from_state_id = $1 ORDER BY s.id`,
    [stateId],
    db,
  );
}
