// Automation definitions: the automation, its trigger conditions, and its actions (with IF conditions).
// The editor (a graph on the screen) loads and saves the whole definition at once.
import { one, query, pool, tx, type Db } from '../db.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { CUSTOMER_FIELDS } from '../customers/service.js';
import { getFlowFull } from '../flows/service.js';

export const TRIGGER = { EVENT_OPENED: 1, EVENT_ENTERED_STATE: 2, CUSTOMER_CREATED: 3, CUSTOMER_FIELD_CHANGED: 4, TIME: 5, MESSAGE_RECEIVED: 6, LEAD_RECEIVED: 7 } as const;
export const ACTION = {
  UPDATE_CUSTOMER_FIELD: 1,
  MOVE_EVENT: 2,
  OPEN_EVENT: 3,
  EMAIL: 4,
  WHATSAPP: 5,
  SMS: 6,
  NOTIFY_USER: 7,
  WEBHOOK: 8,
  WAIT: 9,
  IF: 10,
  ASSIGN_OWNER: 11,
  END: 12,
  WAIT_FOR_REPLY: 13,
  CREATE_CUSTOMER: 14,
} as const;
export const SOURCE = { CUSTOMER_FIELD: 1, EVENT_FIELD: 2, EVENT_STATE: 3, STEP_RESULT: 4, STEP_COUNT: 5, REPLY_TEXT: 6, BUTTON: 7, REPLIED: 8, HAS_CUSTOMER: 9 } as const;
export const OP = { EQ: 1, NE: 2, GT: 3, LT: 4, EMPTY: 5, NOT_EMPTY: 6, CONTAINS: 7, GTE: 8 } as const;

// Action types that can be used in this version. 6 (SMS) is a future task (F1).
// 5 (WhatsApp) is added in stage 6.
export const ENABLED_ACTIONS = new Set<number>([1, 2, 3, 4, 7, 8, 9, 10, 11, 12]);
export const ENABLED_TRIGGERS = new Set<number>([1, 2, 3, 4, 5]);
export const ENABLED_SOURCES = new Set<number>([1, 2, 3, 4, 5, SOURCE.HAS_CUSTOMER]);

// Fields a condition (source 1) or trigger 4 can look at.
export const CUSTOMER_CONDITION_FIELDS = ['id', ...CUSTOMER_FIELDS, 'created_at', 'updated_at'];
// Date fields a time-based trigger (5) can count from.
export const CUSTOMER_DATE_FIELDS = ['birth_date', 'created_at', 'updated_at'];
// Event fields a condition (source 2) can look at.
export const EVENT_CONDITION_FIELDS = ['opened_date', 'owner_user_id', 'flow_id'];

export interface Condition {
  id?: number;
  source: number;
  field_name: string | null;
  step_seq: number | null;
  operator: number;
  value: string | null;
}
export interface Action {
  id?: number;
  seq: number;
  action_type: number;
  params: Record<string, any> | null;
  next_seq: number | null;
  on_failure: number | null;
  condition_logic: number | null;
  then_seq: number | null;
  else_seq: number | null;
  conditions: Condition[];
}
export interface Automation {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
  trigger_type: number;
  flow_id: number | null;
  state_id: number | null;
  field_name: string | null;
  offset_amount: number | null;
  offset_unit: number | null;
  condition_logic: number;
  max_steps_per_run: number;
  loop_ack_by_user_id: number | null;
  loop_ack_at: string | null;
  new_contacts_only: boolean;
  channel: number | null; // trigger 6, empty = every channel
  lead_form_type: number | null; // trigger 7, empty = every form
  lead_source: number | null; // trigger 7, empty = every source
}
export interface AutomationDef extends Automation {
  conditions: Condition[];
  actions: Action[];
}

const intOrNull = (v: unknown): number | null =>
  v === null || v === undefined || v === '' ? null : Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : NaN;

export async function getAutomation(id: number, db: Db = pool): Promise<Automation> {
  const a = await one<Automation>('SELECT * FROM crm_automation WHERE id = $1', [id], db);
  if (!a) throw notFound('אוטומציה');
  return a;
}

export async function getDefinition(id: number, db: Db = pool): Promise<AutomationDef> {
  const a = await getAutomation(id, db);
  const conds = await query<Condition & { action_id: number | null }>(
    'SELECT * FROM crm_automation_condition WHERE automation_id = $1 ORDER BY id',
    [id],
    db,
  );
  const actions = await query<Omit<Action, 'conditions'>>(
    'SELECT * FROM crm_automation_action WHERE automation_id = $1 ORDER BY seq',
    [id],
    db,
  );
  const strip = ({ action_id: _a, automation_id: _b, ...c }: any): Condition => c;
  return {
    ...a,
    conditions: conds.filter((c) => c.action_id === null).map(strip),
    actions: actions.map(({ automation_id: _x, ...act }: any) => ({
      ...act,
      conditions: conds.filter((c) => c.action_id === act.id).map(strip),
    })),
  };
}

export async function listAutomations() {
  return query<Automation & { last_run_at: string | null; flow_name: string | null; state_name: string | null }>(
    `SELECT a.*, f.name AS flow_name, s.name AS state_name,
            (SELECT max(started_at) FROM crm_automation_run r WHERE r.automation_id = a.id) AS last_run_at
     FROM crm_automation a LEFT JOIN crm_flow f ON f.id = a.flow_id LEFT JOIN crm_flow_state s ON s.id = a.state_id
     ORDER BY a.name, a.id`,
  );
}

// ---- validation ----

function cleanCondition(c: any, inAction: boolean, seqs: Set<number>): Condition {
  const source = Number(c?.source);
  const operator = Number(c?.operator);
  if (!ENABLED_SOURCES.has(source)) throw badRequest('invalid_condition', 'מקור תנאי לא תקין');
  if ((source === SOURCE.STEP_RESULT || source === SOURCE.STEP_COUNT) && !inAction) {
    throw badRequest('invalid_condition', 'תוצאת צעד ומספר ביצועים רק בתנאי של פעולת IF');
  }
  if (!(operator >= 1 && operator <= 8)) throw badRequest('invalid_condition', 'אופרטור לא תקין');
  let field: string | null = null;
  let stepSeq: number | null = null;
  if (source === SOURCE.CUSTOMER_FIELD) {
    field = String(c.field_name ?? '');
    if (!CUSTOMER_CONDITION_FIELDS.includes(field)) throw badRequest('invalid_condition', 'שדה לקוח לא תקין בתנאי');
  } else if (source === SOURCE.EVENT_FIELD) {
    field = String(c.field_name ?? '');
    if (!EVENT_CONDITION_FIELDS.includes(field)) throw badRequest('invalid_condition', 'שדה אירוע לא תקין בתנאי');
  } else if (source === SOURCE.STEP_RESULT || source === SOURCE.STEP_COUNT) {
    stepSeq = intOrNull(c.step_seq);
    if (stepSeq === null || !seqs.has(stepSeq)) throw badRequest('invalid_condition', 'הצעד בתנאי לא קיים');
  }
  if (source === SOURCE.REPLIED && !inAction) throw badRequest('invalid_condition', '״האם ענה״ רק בתנאי של פעולת IF');
  const value = operator === OP.EMPTY || operator === OP.NOT_EMPTY ? null : String(c.value ?? '');
  return { source, field_name: field, step_seq: stepSeq, operator, value };
}

const isEventTrigger = (t: number) => t === TRIGGER.EVENT_OPENED || t === TRIGGER.EVENT_ENTERED_STATE;

function cleanParams(type: number, p: any, a: { trigger_type: number; flow_id: number | null }): Record<string, any> | null {
  p = p && typeof p === 'object' ? p : {};
  const need = (cond: unknown, msg: string) => {
    if (!cond) throw badRequest('invalid_params', msg);
  };
  switch (type) {
    case ACTION.UPDATE_CUSTOMER_FIELD:
      need(CUSTOMER_FIELDS.includes(p.field), 'עדכון שדה: חסר שדה תקין');
      return { field: p.field, value: String(p.value ?? '') };
    case ACTION.MOVE_EVENT:
      need(isEventTrigger(a.trigger_type), 'מעבר מצב רק בטריגר שיש לו אירוע (1 או 2)');
      need(intOrNull(p.to_state), 'מעבר מצב: חסר מצב');
      return { to_state: intOrNull(p.to_state) };
    case ACTION.OPEN_EVENT:
      need(intOrNull(p.flow), 'פתיחת אירוע: חסרה סדרה');
      return { flow: intOrNull(p.flow), start_state: intOrNull(p.start_state) };
    case ACTION.EMAIL:
      need(String(p.to ?? '').trim(), 'מייל: חסר נמען');
      return { to: String(p.to), subject: String(p.subject ?? ''), body: String(p.body ?? '') };
    case ACTION.NOTIFY_USER:
      need(p.user === 'owner' || intOrNull(p.user), 'התראה: חסר משתמש');
      need(p.user !== 'owner' || isEventTrigger(a.trigger_type), 'התראה לאחראי רק בטריגר שיש לו אירוע');
      need(String(p.text ?? '').trim(), 'התראה: חסר טקסט');
      return { user: p.user === 'owner' ? 'owner' : intOrNull(p.user), text: String(p.text) };
    case ACTION.WEBHOOK: {
      need(/^https?:\/\//.test(String(p.url ?? '')), 'webhook: כתובת לא תקינה');
      const method = String(p.method ?? 'POST').toUpperCase();
      need(method === 'POST' || method === 'GET', 'webhook: שיטה POST או GET');
      return { url: String(p.url), method, body: p.body ?? null };
    }
    case ACTION.WAIT: {
      const amount = Number(p.amount);
      need(amount > 0, 'המתנה: כמות חייבת להיות חיובית');
      need(['minutes', 'hours', 'days'].includes(p.unit), 'המתנה: יחידה לא תקינה');
      return { amount, unit: p.unit };
    }
    case ACTION.IF:
      return null;
    case ACTION.ASSIGN_OWNER: {
      need(isEventTrigger(a.trigger_type), 'שיוך אחראי רק בטריגר שיש לו אירוע');
      need(['fixed', 'round_robin', 'least_open'].includes(p.mode), 'שיוך אחראי: אופן לא תקין');
      if (p.mode === 'fixed') {
        need(intOrNull(p.user), 'שיוך אחראי: חסר משתמש');
        return { mode: 'fixed', user: intOrNull(p.user) };
      }
      const users = Array.isArray(p.users) ? p.users.map(Number).filter((n: number) => n > 0) : [];
      need(users.length, 'שיוך אחראי: חסרה רשימת משתמשים');
      return { mode: p.mode, users };
    }
    case ACTION.END:
      need(p.result === 'success' || p.result === 'failed', 'סיום: תוצאה לא תקינה');
      return p.result === 'failed' ? { result: 'failed', message: String(p.message ?? '') } : { result: 'success' };
    default:
      return extraActionParams(type, p, a);
  }
}

// Stage 6 adds more action types here (WhatsApp).
export let extraActionParams: (type: number, p: any, a: { trigger_type: number; flow_id: number | null }) => Record<string, any> | null = () => {
  throw badRequest('invalid_action', 'סוג פעולה לא זמין');
};
export function setExtraActionParams(fn: typeof extraActionParams) {
  extraActionParams = fn;
}

async function cleanDefinition(input: any): Promise<Omit<AutomationDef, 'id' | 'is_active' | 'loop_ack_by_user_id' | 'loop_ack_at'>> {
  const name = String(input?.name ?? '').trim();
  if (!name) throw badRequest('required', 'חסר שם');
  const trigger = Number(input.trigger_type);
  if (!ENABLED_TRIGGERS.has(trigger)) throw badRequest('invalid_trigger', 'סוג טריגר לא תקין');
  let flowId = intOrNull(input.flow_id);
  let stateId = intOrNull(input.state_id);
  let field: string | null = input.field_name ? String(input.field_name) : null;
  let offsetAmount = intOrNull(input.offset_amount);
  let offsetUnit = intOrNull(input.offset_unit);
  if (isEventTrigger(trigger)) {
    if (!flowId) throw badRequest('invalid_trigger', 'חסרה סדרה לטריגר');
    const flow = await getFlowFull(flowId);
    if (trigger === TRIGGER.EVENT_ENTERED_STATE) {
      if (!stateId || !flow.states.some((s) => s.id === stateId)) {
        throw badRequest('invalid_trigger', 'המצב בטריגר חייב להיות מצב של אותה סדרה');
      }
    } else stateId = null;
  } else {
    flowId = null;
    stateId = null;
  }
  if (trigger === TRIGGER.CUSTOMER_FIELD_CHANGED) {
    if (!field || !CUSTOMER_FIELDS.includes(field as any)) throw badRequest('invalid_trigger', 'חסר שדה לטריגר');
  } else if (trigger === TRIGGER.TIME) {
    if (!field || !CUSTOMER_DATE_FIELDS.includes(field)) throw badRequest('invalid_trigger', 'חסר שדה תאריך לטריגר');
    if (offsetAmount === null || Number.isNaN(offsetAmount)) offsetAmount = 0;
    if (offsetUnit !== 1 && offsetUnit !== 2) throw badRequest('invalid_trigger', 'יחידה לא תקינה');
  } else field = null;
  if (trigger !== TRIGGER.TIME) {
    offsetAmount = null;
    offsetUnit = null;
  }
  // optional filters of one trigger, each a value 1-3; empty = all
  const filter = (v: unknown, forTrigger: number): number | null => {
    const n = trigger === forTrigger ? intOrNull(v) : null;
    if (n !== null && ![1, 2, 3].includes(n)) throw badRequest('invalid_trigger', 'סינון לא תקין בטריגר');
    return n;
  };
  const logic = Number(input.condition_logic ?? 1);
  if (logic !== 1 && logic !== 2) throw badRequest('invalid', 'חיבור תנאים לא תקין');
  const maxSteps = Number(input.max_steps_per_run ?? 50);
  if (!(maxSteps > 0)) throw badRequest('invalid', 'מקסימום צעדים לא תקין');

  const rawActions: any[] = Array.isArray(input.actions) ? input.actions : [];
  const seqs = new Set<number>();
  for (const a of rawActions) {
    const s = intOrNull(a.seq);
    if (s === null || Number.isNaN(s)) throw badRequest('invalid_action', 'חסר מספר צעד');
    if (seqs.has(s)) throw badRequest('invalid_action', `מספר צעד ${s} כפול`);
    seqs.add(s);
  }
  const checkSeq = (v: unknown, what: string) => {
    const s = intOrNull(v);
    if (s !== null && !seqs.has(s)) throw badRequest('invalid_action', `${what}: צעד ${s} לא קיים`);
    return s;
  };
  const ctx = { trigger_type: trigger, flow_id: flowId };
  const actions: Action[] = rawActions.map((a) => {
    const type = Number(a.action_type);
    if (!ENABLED_ACTIONS.has(type)) throw badRequest('invalid_action', 'סוג פעולה לא זמין');
    const isIf = type === ACTION.IF;
    const onFailure = isIf ? null : Number(a.on_failure ?? 1);
    if (!isIf && onFailure !== 1 && onFailure !== 2) throw badRequest('invalid_action', 'בכישלון: ערך לא תקין');
    const cl = isIf ? Number(a.condition_logic ?? 1) : null;
    if (isIf && cl !== 1 && cl !== 2) throw badRequest('invalid_action', 'חיבור תנאים לא תקין');
    const conditions = isIf ? (Array.isArray(a.conditions) ? a.conditions : []).map((c: any) => cleanCondition(c, true, seqs)) : [];
    if (isIf && !conditions.length) throw badRequest('invalid_action', `צעד ${a.seq}: לתנאי חייב להיות לפחות תנאי אחד`);
    return {
      id: intOrNull(a.id) ?? undefined,
      seq: intOrNull(a.seq)!,
      action_type: type,
      params: cleanParams(type, a.params, ctx),
      next_seq: isIf ? null : checkSeq(a.next_seq, `צעד ${a.seq}`),
      on_failure: onFailure,
      condition_logic: cl,
      then_seq: isIf ? checkSeq(a.then_seq, `צעד ${a.seq}`) : null,
      else_seq: isIf ? checkSeq(a.else_seq, `צעד ${a.seq}`) : null,
      conditions,
    };
  });
  const conditions = (Array.isArray(input.conditions) ? input.conditions : []).map((c: any) =>
    cleanCondition(c, false, seqs),
  );
  if (!isEventTrigger(trigger) && conditions.some((c: Condition) => c.source === SOURCE.EVENT_FIELD || c.source === SOURCE.EVENT_STATE)) {
    throw badRequest('invalid_condition', 'תנאי על אירוע רק בטריגר שיש לו אירוע');
  }
  return {
    name,
    description: input.description ? String(input.description) : null,
    trigger_type: trigger,
    flow_id: flowId,
    state_id: stateId,
    field_name: field,
    offset_amount: offsetAmount,
    offset_unit: offsetUnit,
    condition_logic: logic,
    max_steps_per_run: maxSteps,
    new_contacts_only: trigger === TRIGGER.MESSAGE_RECEIVED && input.new_contacts_only === true,
    channel: filter(input.channel, TRIGGER.MESSAGE_RECEIVED),
    lead_form_type: filter(input.lead_form_type, TRIGGER.LEAD_RECEIVED),
    lead_source: filter(input.lead_source, TRIGGER.LEAD_RECEIVED),
    conditions,
    actions,
  };
}

// ---- loop check (Q9) ----

// A -> B when an action of A can fire B's trigger. Returns cycles that pass through `id`, as lists of names.
export async function findLoops(candidate: { id: number; name: string } & Pick<AutomationDef, 'trigger_type' | 'flow_id' | 'state_id' | 'field_name' | 'actions'>): Promise<string[][]> {
  const others = await query<Automation>('SELECT * FROM crm_automation WHERE is_active AND id <> $1', [candidate.id]);
  const defs: (typeof candidate)[] = [candidate];
  for (const o of others) defs.push({ ...(await getDefinition(o.id)), name: o.name });
  // start states of flows, for "open event" actions without an explicit start state
  const fires = async (from: typeof candidate, to: typeof candidate): Promise<boolean> => {
    for (const act of from.actions) {
      const p = act.params ?? {};
      if (act.action_type === ACTION.UPDATE_CUSTOMER_FIELD && to.trigger_type === TRIGGER.CUSTOMER_FIELD_CHANGED && p.field === to.field_name) return true;
      if (act.action_type === ACTION.CREATE_CUSTOMER && to.trigger_type === TRIGGER.CUSTOMER_CREATED) return true;
      if (act.action_type === ACTION.MOVE_EVENT && to.trigger_type === TRIGGER.EVENT_ENTERED_STATE && p.to_state === to.state_id) return true;
      if (act.action_type === ACTION.OPEN_EVENT) {
        if (to.trigger_type === TRIGGER.EVENT_OPENED && p.flow === to.flow_id) return true;
        if (to.trigger_type === TRIGGER.EVENT_ENTERED_STATE && p.flow === to.flow_id) {
          if (p.start_state ? p.start_state === to.state_id : true) return true;
        }
      }
    }
    return false;
  };
  const edges = new Map<number, number[]>();
  for (const a of defs) {
    const out: number[] = [];
    for (const b of defs) if (await fires(a, b)) out.push(b.id);
    edges.set(a.id, out);
  }
  const cycles: string[][] = [];
  const name = (id: number) => defs.find((d) => d.id === id)!.name;
  const walk = (cur: number, path: number[]) => {
    for (const next of edges.get(cur) ?? []) {
      if (next === candidate.id) cycles.push([...path, next].map(name));
      else if (!path.includes(next) && cycles.length < 10) walk(next, [...path, next]);
    }
  };
  walk(candidate.id, [candidate.id]);
  return cycles;
}

function loopError(cycles: string[][]) {
  const err = new AppError(409, 'loop_detected', `נמצאה לולאה בין אוטומציות: ${cycles.map((c) => c.join(' ← ')).join(' | ')}`);
  (err as any).cycles = cycles;
  return err;
}

// ---- save ----

export async function createAutomation(input: any): Promise<AutomationDef> {
  const d = await cleanDefinition(input);
  const id = await tx(async (db) => {
    const a = (await one<{ id: number }>(
      `INSERT INTO crm_automation (name, description, is_active, trigger_type, flow_id, state_id, field_name,
         offset_amount, offset_unit, condition_logic, max_steps_per_run, new_contacts_only,
         lead_form_type, lead_source, channel)
       VALUES ($1,$2,FALSE,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
      [d.name, d.description, d.trigger_type, d.flow_id, d.state_id, d.field_name, d.offset_amount, d.offset_unit, d.condition_logic, d.max_steps_per_run, d.new_contacts_only, d.lead_form_type, d.lead_source, d.channel],
      db,
    ))!;
    await writeParts(a.id, d, db);
    return a.id;
  });
  return getDefinition(id);
}

async function writeParts(automationId: number, d: Pick<AutomationDef, 'conditions' | 'actions'>, db: Db) {
  await db.query('DELETE FROM crm_automation_condition WHERE automation_id = $1', [automationId]);
  const existing = await query<{ id: number }>('SELECT id FROM crm_automation_action WHERE automation_id = $1', [automationId], db);
  const keep = new Set(d.actions.filter((a) => a.id && existing.some((e) => e.id === a.id)).map((a) => a.id!));
  for (const e of existing) if (!keep.has(e.id)) await db.query('DELETE FROM crm_automation_action WHERE id = $1', [e.id]);
  // move kept actions out of the way so seq changes don't hit the unique (automation_id, seq)
  await db.query('UPDATE crm_automation_action SET seq = -id WHERE automation_id = $1', [automationId]);
  for (const a of d.actions) {
    const vals = [a.seq, a.action_type, a.params === null ? null : JSON.stringify(a.params), a.next_seq, a.on_failure, a.condition_logic, a.then_seq, a.else_seq];
    let actionId: number;
    if (a.id && keep.has(a.id)) {
      await db.query(
        `UPDATE crm_automation_action SET seq=$2, action_type=$3, params=$4, next_seq=$5, on_failure=$6,
           condition_logic=$7, then_seq=$8, else_seq=$9 WHERE id = $1`,
        [a.id, ...vals],
      );
      actionId = a.id;
    } else {
      actionId = (await one<{ id: number }>(
        `INSERT INTO crm_automation_action (automation_id, seq, action_type, params, next_seq, on_failure, condition_logic, then_seq, else_seq)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [automationId, ...vals],
        db,
      ))!.id;
    }
    a.id = actionId;
    for (const c of a.conditions) await insertCondition(automationId, actionId, c, db);
  }
  for (const c of d.conditions) await insertCondition(automationId, null, c, db);
}

async function insertCondition(automationId: number, actionId: number | null, c: Condition, db: Db) {
  await db.query(
    `INSERT INTO crm_automation_condition (automation_id, action_id, source, field_name, step_seq, operator, value)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [automationId, actionId, c.source, c.field_name, c.step_seq, c.operator, c.value],
  );
}

// Saves the whole definition. If the automation is active, the loop check runs again (Q9).
export async function saveAutomation(id: number, input: any, userId: number, ackLoop = false): Promise<AutomationDef> {
  const current = await getAutomation(id);
  const d = await cleanDefinition(input);
  let ack = false;
  if (current.is_active) {
    const cycles = await findLoops({ id, ...d });
    if (cycles.length && !ackLoop) throw loopError(cycles);
    ack = cycles.length > 0;
  }
  await tx(async (db) => {
    await db.query(
      `UPDATE crm_automation SET name=$2, description=$3, trigger_type=$4, flow_id=$5, state_id=$6, field_name=$7,
         offset_amount=$8, offset_unit=$9, condition_logic=$10, max_steps_per_run=$11, new_contacts_only=$12,
         lead_form_type=$13, lead_source=$14, channel=$15 WHERE id = $1`,
      [id, d.name, d.description, d.trigger_type, d.flow_id, d.state_id, d.field_name, d.offset_amount, d.offset_unit, d.condition_logic, d.max_steps_per_run, d.new_contacts_only, d.lead_form_type, d.lead_source, d.channel],
    );
    if (ack) await db.query('UPDATE crm_automation SET loop_ack_by_user_id = $2, loop_ack_at = now() WHERE id = $1', [id, userId]);
    await writeParts(id, d, db);
  });
  return getDefinition(id);
}

// Activate / deactivate. Activation runs the loop check: a loop is a warning the admin may accept.
export async function setActive(id: number, active: boolean, userId: number, ackLoop = false): Promise<AutomationDef> {
  const def = await getDefinition(id);
  if (active && !def.is_active) {
    if (!def.actions.length) throw badRequest('no_actions', 'אין פעולות באוטומציה');
    const cycles = await findLoops(def);
    if (cycles.length) {
      if (!ackLoop) throw loopError(cycles);
      await pool.query('UPDATE crm_automation SET loop_ack_by_user_id = $2, loop_ack_at = now() WHERE id = $1', [id, userId]);
    }
  }
  await pool.query('UPDATE crm_automation SET is_active = $2 WHERE id = $1', [id, active]);
  return getDefinition(id);
}

// ---- settings ----

export async function getSettings(db: Db = pool): Promise<{ max_automation_depth: number }> {
  return (await one('SELECT max_automation_depth FROM crm_settings WHERE id = 1', [], db))!;
}

export async function updateSettings(input: { max_automation_depth?: unknown }) {
  const n = Number(input.max_automation_depth);
  if (!Number.isInteger(n) || n < 0 || n > 50) throw badRequest('invalid', 'עומק לא תקין (0 עד 50)');
  await pool.query('UPDATE crm_settings SET max_automation_depth = $1 WHERE id = 1', [n]);
  return getSettings();
}
