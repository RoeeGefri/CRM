// The automation engine: starts runs when a trigger fires, and executes their steps.
// Steps waiting to run are rows in crm_automation_run_step with status 1 (waiting) and scheduled_for.
// A worker picks due steps from PostgreSQL (FOR NO KEY UPDATE SKIP LOCKED), so waits survive restarts.
import { background } from '../background.js';
import { AsyncLocalStorage } from 'node:async_hooks';
import nodemailer from 'nodemailer';
import { one, query, pool, type Db } from '../db.js';
import { config } from '../config.js';
import { onHook, type HookEvent } from '../hooks.js';
import { getCustomer, updateCustomer, type Customer } from '../customers/service.js';
import { changeOwner, getEvent, moveEvent, openEvent, type EventRow } from '../events/service.js';
import { createNotification } from '../notifications/service.js';
import { fireDueReminders } from '../reminders/service.js';
import { getUser } from '../users/service.js';
import {
  ACTION,
  OP,
  SOURCE,
  TRIGGER,
  getSettings,
  type Action,
  type Automation,
  type Condition,
} from './definition.js';

export const RUN = { WAITING: 1, RUNNING: 2, SUCCEEDED: 3, FAILED: 4 } as const;
export const STEP = { WAITING: 1, DONE: 2, FAILED: 3, SKIPPED: 4 } as const;

// The run whose step is executing now. A trigger fired by that step becomes its child run (depth + 1).
const current = new AsyncLocalStorage<{ runId: number; depth: number }>();

interface RunRow {
  id: number;
  automation_id: number;
  customer_id: number | null;
  event_id: number | null;
  lead_id: number | null; // the lead that fired trigger 7
  parent_run_id: number | null;
  depth: number;
  status: number;
}

// Extra context for a run (stage 6: the message that fired trigger 6, the last reply).
export interface RunContext {
  run: RunRow | null;
  customer: Customer | null;
  event: EventRow | null;
  extra?: Record<string, any>;
}

// ---- hooks: which automations does a trigger start ----

let registered = false;
export function registerAutomationHooks() {
  if (registered) return;
  registered = true;
  onHook(handleHook);
}

export type HookHandler = (e: HookEvent) => Promise<{ automations: Automation[]; customerId: number | null; eventId: number | null; extra?: Record<string, any> } | null>;
const extraHandlers: HookHandler[] = [];
export function addHookHandler(h: HookHandler) {
  extraHandlers.push(h);
}

async function handleHook(e: HookEvent) {
  let automations: Automation[] = [];
  let customerId: number | null = null;
  let eventId: number | null = null;
  let extra: Record<string, any> | undefined;
  switch (e.type) {
    case 'customer.created':
      customerId = e.customerId;
      automations = await activeByTrigger(TRIGGER.CUSTOMER_CREATED);
      break;
    case 'customer.changed':
      customerId = e.customerId;
      automations = (await activeByTrigger(TRIGGER.CUSTOMER_FIELD_CHANGED)).filter((a) => e.fields.includes(a.field_name!));
      break;
    case 'event.opened':
      customerId = e.customerId;
      eventId = e.eventId;
      automations = (await activeByTrigger(TRIGGER.EVENT_OPENED)).filter((a) => a.flow_id === e.flowId);
      break;
    case 'event.entered_state':
      customerId = e.customerId;
      eventId = e.eventId;
      automations = (await activeByTrigger(TRIGGER.EVENT_ENTERED_STATE)).filter((a) => a.state_id === e.stateId);
      break;
    default:
      for (const h of extraHandlers) {
        const r = await h(e);
        if (r) ({ automations, customerId, eventId, extra } = r);
      }
  }
  for (const a of automations) await startRun(a, customerId, eventId, extra);
}

async function activeByTrigger(t: number): Promise<Automation[]> {
  return query<Automation>('SELECT * FROM crm_automation WHERE is_active AND trigger_type = $1 ORDER BY id', [t]);
}

async function loadContext(customerId: number | null, eventId: number | null, run: RunRow | null, extra?: Record<string, any>): Promise<RunContext> {
  return {
    run,
    customer: customerId ? await getCustomer(customerId).catch(() => null) : null,
    event: eventId ? await getEvent(eventId).catch(() => null) : null,
    extra,
  };
}

// Starts a run if the trigger conditions match. Returns the run id, or null when the conditions don't match.
export async function startRun(
  a: Automation,
  customerId: number | null,
  eventId: number | null,
  extra?: Record<string, any>,
): Promise<number | null> {
  const ctx = await loadContext(customerId, eventId, null, extra);
  const conds = await query<Condition>(
    'SELECT * FROM crm_automation_condition WHERE automation_id = $1 AND action_id IS NULL ORDER BY id',
    [a.id],
  );
  if (!(await evalConditions(conds, a.condition_logic, ctx))) return null;
  const parent = current.getStore();
  const depth = parent ? parent.depth + 1 : 0;
  const { max_automation_depth } = await getSettings();
  const first = await one<{ id: number }>(
    'SELECT id FROM crm_automation_action WHERE automation_id = $1 ORDER BY seq LIMIT 1',
    [a.id],
  );
  const tooDeep = depth > max_automation_depth;
  const run = (await one<RunRow>(
    `INSERT INTO crm_automation_run (automation_id, customer_id, event_id, parent_run_id, depth, status, finished_at, error, lead_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
    [
      a.id,
      customerId,
      eventId,
      parent?.runId ?? null,
      depth,
      tooDeep ? RUN.FAILED : first ? RUN.RUNNING : RUN.SUCCEEDED,
      tooDeep || !first ? new Date() : null,
      tooDeep ? `עומק השרשרת ${depth} גדול מהמקסימום ${max_automation_depth} (Q9)` : null,
      extra?.leadId ?? null,
    ],
  ))!;
  if (!tooDeep && first) {
    await pool.query('INSERT INTO crm_automation_run_step (run_id, action_id, status) VALUES ($1, $2, $3)', [
      run.id,
      first.id,
      STEP.WAITING,
    ]);
    if (extra) runExtras.set(run.id, extra);
    kick();
  }
  return run.id;
}

// Context that came with the trigger (e.g. the WhatsApp message). Kept in memory and in stage 6 also derivable from the DB.
const runExtras = new Map<number, Record<string, any>>();

// ---- conditions ----

const isEmpty = (v: unknown) => v === null || v === undefined || String(v).trim() === '';
const num = (v: unknown) => (isEmpty(v) || Number.isNaN(Number(v)) ? null : Number(v));
const asText = (v: unknown) => (v instanceof Date ? v.toISOString() : v === null || v === undefined ? '' : String(v));

export function compare(actual: unknown, op: number, expected: string | null): boolean {
  if (op === OP.EMPTY) return isEmpty(actual);
  if (op === OP.NOT_EMPTY) return !isEmpty(actual);
  const a = asText(actual).trim();
  const b = (expected ?? '').trim();
  if (op === OP.CONTAINS) return a.toLowerCase().includes(b.toLowerCase());
  const na = num(a);
  const nb = num(b);
  const cmp = na !== null && nb !== null ? Math.sign(na - nb) : a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
  switch (op) {
    case OP.EQ:
      return cmp === 0;
    case OP.NE:
      return cmp !== 0;
    case OP.GT:
      return cmp > 0;
    case OP.LT:
      return cmp < 0;
    case OP.GTE:
      return cmp >= 0;
    default:
      return false;
  }
}

export type SourceResolver = (c: Condition, ctx: RunContext) => Promise<unknown>;
const extraSources = new Map<number, SourceResolver>();
export function addConditionSource(source: number, fn: SourceResolver) {
  extraSources.set(source, fn);
}

async function conditionValue(c: Condition, ctx: RunContext): Promise<unknown> {
  switch (c.source) {
    case SOURCE.CUSTOMER_FIELD:
      if (!ctx.customer) throw new Error('אין לקוח בריצה');
      return (ctx.customer as any)[c.field_name!];
    case SOURCE.EVENT_FIELD:
      if (!ctx.event) throw new Error('אין אירוע בריצה');
      return (ctx.event as any)[c.field_name!];
    case SOURCE.EVENT_STATE:
      if (!ctx.event) throw new Error('אין אירוע בריצה');
      return ctx.event.current_state_id;
    case SOURCE.HAS_CUSTOMER:
      return ctx.customer ? 'yes' : 'no';
    case SOURCE.STEP_RESULT: {
      // the latest execution of that step in this run: success / failed
      const r = await one<{ status: number }>(
        `SELECT s.status FROM crm_automation_run_step s JOIN crm_automation_action a ON a.id = s.action_id
         WHERE s.run_id = $1 AND a.seq = $2 AND s.status IN (2, 3) ORDER BY s.id DESC LIMIT 1`,
        [ctx.run!.id, c.step_seq],
      );
      return r ? (r.status === STEP.DONE ? 'success' : 'failed') : null;
    }
    case SOURCE.STEP_COUNT: {
      const r = await one<{ n: number }>(
        `SELECT count(*)::int AS n FROM crm_automation_run_step s JOIN crm_automation_action a ON a.id = s.action_id
         WHERE s.run_id = $1 AND a.seq = $2 AND s.status IN (2, 3)`,
        [ctx.run!.id, c.step_seq],
      );
      return r!.n;
    }
    default: {
      const fn = extraSources.get(c.source);
      if (!fn) throw new Error('מקור תנאי לא מוכר');
      return fn(c, ctx);
    }
  }
}

export async function evalConditions(conds: Condition[], logic: number | null, ctx: RunContext): Promise<boolean> {
  if (!conds.length) return true;
  const results: boolean[] = [];
  for (const c of conds) {
    let expected = c.value;
    if (c.source === SOURCE.CUSTOMER_FIELD && c.field_name === 'phone' && expected) {
      const { normalizePhone } = await import('../phone.js');
      expected = normalizePhone(expected);
    }
    results.push(compare(await conditionValue(c, ctx), c.operator, expected));
  }
  return logic === 2 ? results.some(Boolean) : results.every(Boolean);
}

// ---- variables in text (משתנים בטקסט) ----

export async function renderText(text: string, ctx: RunContext): Promise<string> {
  const owner = ctx.event?.owner_user_id ? await getUser(ctx.event.owner_user_id) : undefined;
  // the WhatsApp message that fired trigger 6: {message.phone} {message.name} {message.body}
  const message =
    text.includes('{message.') && ctx.extra?.messageId
      ? await one<{ phone: string | null; contact_name: string | null; body: string | null }>('SELECT phone, contact_name, body FROM crm_message WHERE id = $1', [ctx.extra.messageId])
      : undefined;
  // the lead that fired trigger 7: {lead.name} {lead.phone} {lead.email} {lead.message} {lead.campaign}
  const lead =
    text.includes('{lead.') && ctx.extra?.leadId
      ? await one<Record<string, unknown>>('SELECT name, phone, email, message, campaign FROM crm_lead WHERE id = $1', [ctx.extra.leadId])
      : undefined;
  return text.replace(/\{(\w+)\.(\w+)\}/g, (_m, obj: string, field: string) => {
    let v: unknown = '';
    if (obj === 'customer' && ctx.customer) v = (ctx.customer as any)[field];
    else if (obj === 'event' && ctx.event) {
      v = field === 'flow' ? ctx.event.flow_name : field === 'state' ? ctx.event.current_state_name : (ctx.event as any)[field];
    } else if (obj === 'owner' && owner) v = (owner as any)[field];
    else if (obj === 'reply' && ctx.extra?.reply) v = ctx.extra.reply[field];
    else if (obj === 'message' && message) v = field === 'name' ? message.contact_name : (message as any)[field];
    else if (obj === 'lead' && lead) v = lead[field];
    return asText(v);
  });
}

async function renderDeep(v: unknown, ctx: RunContext): Promise<unknown> {
  if (typeof v === 'string') return renderText(v, ctx);
  if (Array.isArray(v)) return Promise.all(v.map((x) => renderDeep(x, ctx)));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = await renderDeep(x, ctx);
    return out;
  }
  return v;
}

// ---- actions ----

export interface StepResult {
  conditionResult?: boolean;
  next?: number | null | 'order'; // seq to go to; null = end of run; 'order' (default) = next_seq or next in order
  delayMs?: number;
  end?: { status: number; error: string | null };
  // the step is not finished yet (e.g. waiting for a WhatsApp "delivered" or a reply); something else finishes it later
  pending?: { until?: Date };
  // the step made a customer for the run (action 14); later steps work on it
  customerId?: number;
}

export type ActionExecutor = (action: Action, ctx: RunContext, stepId: number) => Promise<StepResult>;
const extraExecutors = new Map<number, ActionExecutor>();
export function addActionExecutor(type: number, fn: ActionExecutor) {
  extraExecutors.set(type, fn);
}

let mailer: ReturnType<typeof nodemailer.createTransport> | null = null;
function getMailer() {
  if (!process.env.SMTP_HOST) return null;
  mailer ??= nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
  return mailer;
}
// Tests replace the mail sender.
export let sendMail = async (m: { to: string; subject: string; text: string }): Promise<string> => {
  const t = getMailer();
  if (!t) throw new Error('שליחת מייל לא מוגדרת (SMTP_HOST)');
  const info = await t.sendMail({ from: process.env.SMTP_FROM ?? process.env.SMTP_USER, ...m });
  return String(info.messageId);
};
export function setSendMail(fn: typeof sendMail) {
  sendMail = fn;
}

const UNIT_MS: Record<string, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };

async function execute(action: Action, ctx: RunContext, stepId: number): Promise<StepResult> {
  const p = action.params ?? {};
  const run = ctx.run!;
  switch (action.action_type) {
    case ACTION.UPDATE_CUSTOMER_FIELD: {
      if (!ctx.customer) throw new Error('אין לקוח בריצה');
      await updateCustomer(ctx.customer.id, { [p.field]: await renderText(String(p.value ?? ''), ctx) });
      return {};
    }
    case ACTION.MOVE_EVENT:
      if (!run.event_id) throw new Error('אין אירוע בריצה');
      await moveEvent(run.event_id, p.to_state, null);
      return {};
    case ACTION.OPEN_EVENT:
      if (!ctx.customer) throw new Error('אין לקוח בריצה');
      await openEvent({ customer_id: ctx.customer.id, flow_id: p.flow, start_state_id: p.start_state ?? null }, null);
      return {};
    case ACTION.EMAIL: {
      const to = (await renderText(String(p.to ?? ''), ctx)).trim();
      if (!to) throw new Error('נמען ריק');
      await sendMail({ to, subject: await renderText(String(p.subject ?? ''), ctx), text: await renderText(String(p.body ?? ''), ctx) });
      return {};
    }
    case ACTION.SMS:
      throw new Error('SMS לא נבנה בגרסה הראשונה (משימה עתידית F1)');
    case ACTION.NOTIFY_USER: {
      let userId: number;
      if (p.user === 'owner') {
        if (!ctx.event) throw new Error('אין אירוע בריצה');
        if (!ctx.event.owner_user_id) throw new Error('לאירוע אין אחראי');
        userId = ctx.event.owner_user_id;
      } else userId = Number(p.user);
      await createNotification({
        user_id: userId,
        text: await renderText(String(p.text ?? ''), ctx),
        customer_id: ctx.customer?.id ?? null,
        event_id: ctx.event?.id ?? null,
        run_id: run.id,
      });
      return {};
    }
    case ACTION.WEBHOOK: {
      const body = p.body === null || p.body === undefined ? undefined : await renderDeep(p.body, ctx);
      const res = await webhookFetch(String(await renderText(String(p.url), ctx)), {
        method: p.method ?? 'POST',
        headers: body !== undefined && p.method !== 'GET' ? { 'Content-Type': 'application/json' } : undefined,
        body: body !== undefined && p.method !== 'GET' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`webhook החזיר ${res.status}`);
      return {};
    }
    case ACTION.WAIT:
      return { delayMs: Number(p.amount) * (UNIT_MS[p.unit] ?? 0) };
    case ACTION.IF: {
      const conds = await query<Condition>('SELECT * FROM crm_automation_condition WHERE action_id = $1 ORDER BY id', [action.id]);
      const yes = await evalConditions(conds, action.condition_logic, ctx);
      return { conditionResult: yes, next: yes ? action.then_seq : action.else_seq };
    }
    case ACTION.ASSIGN_OWNER: {
      if (!run.event_id) throw new Error('אין אירוע בריצה');
      const owner = await pickOwner(action, p);
      await changeOwner(run.event_id, owner);
      return {};
    }
    case ACTION.END:
      return p.result === 'failed'
        ? { end: { status: RUN.FAILED, error: String(p.message || 'הסתיימה בכישלון') } }
        : { end: { status: RUN.SUCCEEDED, error: null } };
    default: {
      const fn = extraExecutors.get(action.action_type);
      if (!fn) throw new Error('סוג פעולה לא זמין');
      return fn(action, ctx, stepId);
    }
  }
}

export let webhookFetch: typeof fetch = (...args) => fetch(...args);
export function setWebhookFetch(fn: typeof fetch) {
  webhookFetch = fn;
}

// שיוך אחראי: fixed / round_robin / least_open. Inactive users are skipped.
async function pickOwner(action: Action, p: Record<string, any>): Promise<number> {
  if (p.mode === 'fixed') return Number(p.user);
  const active = await query<{ id: number }>('SELECT id FROM crm_user WHERE is_active AND id = ANY($1::bigint[])', [p.users]);
  const list: number[] = p.users.map(Number).filter((id: number) => active.some((a) => a.id === id));
  if (!list.length) throw new Error('אין משתמש פעיל ברשימה');
  if (p.mode === 'round_robin') {
    // "who got the last one" = the owner of the event of the last run where this action succeeded
    const last = await one<{ owner_user_id: number | null }>(
      `SELECT e.owner_user_id FROM crm_automation_run_step s
       JOIN crm_automation_run r ON r.id = s.run_id JOIN crm_event e ON e.id = r.event_id
       WHERE s.action_id = $1 AND s.status = 2 ORDER BY s.executed_at DESC, s.id DESC LIMIT 1`,
      [action.id],
    );
    const i = last?.owner_user_id ? list.indexOf(last.owner_user_id) : -1;
    return list[(i + 1) % list.length];
  }
  // least_open: fewest events whose current state is not an end state
  const counts = await query<{ owner_user_id: number; n: number }>(
    `SELECT e.owner_user_id, count(*)::int AS n FROM crm_event e
     JOIN (SELECT DISTINCT ON (event_id) event_id, to_state_id FROM crm_event_state_log WHERE NOT is_canceled ORDER BY event_id, seq DESC) cur
       ON cur.event_id = e.id
     JOIN crm_flow_state s ON s.id = cur.to_state_id
     WHERE NOT s.is_end AND e.owner_user_id = ANY($1::bigint[]) GROUP BY e.owner_user_id`,
    [list],
  );
  const n = (id: number) => counts.find((c) => c.owner_user_id === id)?.n ?? 0;
  return list.reduce((best, id) => (n(id) < n(best) ? id : best), list[0]);
}

// ---- the worker ----

let autoRun = config.automationWorker;
export function setAutoRun(v: boolean) {
  autoRun = v;
}

let kickPending = false;
export function kick() {
  if (!autoRun || kickPending) return;
  kickPending = true;
  background('automation worker', async () => {
    kickPending = false;
    await runDue();
  });
}

let working = false;
let again = false;
// Executes every due step (including steps that become due while running). Returns how many ran.
// deadline (ms since epoch): stop starting new steps after it; the rest run on the next tick.
export async function runDue(deadline = Infinity): Promise<number> {
  if (working) {
    again = true;
    return 0;
  }
  working = true;
  let n = 0;
  try {
    do {
      again = false;
      while (Date.now() < deadline && (await processOne())) n++;
    } while (again);
  } finally {
    working = false;
  }
  return n;
}

async function processOne(): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const step = await one<{ id: number; run_id: number; action_id: number | null }>(
      `SELECT id, run_id, action_id FROM crm_automation_run_step
       WHERE status = 1 AND executed_at IS NULL AND scheduled_for <= now()
       ORDER BY scheduled_for, id FOR NO KEY UPDATE SKIP LOCKED LIMIT 1`,
      [],
      client,
    );
    if (!step) {
      await client.query('COMMIT');
      return false;
    }
    await executeStep(step, client);
    await client.query('COMMIT');
    return true;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function finishRun(runId: number, status: number, error: string | null, db: Db) {
  await db.query('UPDATE crm_automation_run SET status = $2, error = $3, finished_at = now() WHERE id = $1', [runId, status, error]);
}

async function executeStep(step: { id: number; run_id: number; action_id: number | null }, db: Db) {
  const run = (await one<RunRow>('SELECT * FROM crm_automation_run WHERE id = $1', [step.run_id], db))!;
  const fail = async (msg: string) => {
    await db.query('UPDATE crm_automation_run_step SET status = 3, executed_at = now(), error = $2 WHERE id = $1', [step.id, msg]);
    await finishRun(run.id, RUN.FAILED, msg, db);
  };
  if (run.status === RUN.SUCCEEDED || run.status === RUN.FAILED) {
    await db.query('UPDATE crm_automation_run_step SET status = 4, executed_at = now() WHERE id = $1', [step.id]);
    return;
  }
  if (!step.action_id) return fail('הפעולה נמחקה מהאוטומציה');
  const action = (await one<Action>('SELECT * FROM crm_automation_action WHERE id = $1', [step.action_id], db))!;
  const automation = (await one<Automation>('SELECT * FROM crm_automation WHERE id = $1', [run.automation_id], db))!;
  const done = await one<{ n: number }>('SELECT count(*)::int AS n FROM crm_automation_run_step WHERE run_id = $1 AND status IN (2, 3)', [run.id], db);
  if (done!.n >= automation.max_steps_per_run) return fail(`הריצה עברה את מקסימום הצעדים (${automation.max_steps_per_run})`);
  await db.query('UPDATE crm_automation_run SET status = 2 WHERE id = $1', [run.id]);

  const ctx = await loadContext(run.customer_id, run.event_id, run, runExtras.get(run.id) ?? (await loadExtra(run)));
  let result: StepResult;
  try {
    result = await current.run({ runId: run.id, depth: run.depth }, () => execute(action, ctx, step.id));
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.query('UPDATE crm_automation_run_step SET status = 3, executed_at = now(), error = $2 WHERE id = $1', [step.id, msg]);
    if (action.on_failure === 2) return continueRun(run, action, automation, { next: 'order' }, db);
    await finishRun(run.id, RUN.FAILED, `צעד ${action.seq}: ${msg}`, db);
    return;
  }
  if (result.pending) {
    // Finished later by someone else (WhatsApp status / reply). Until then the step stays waiting (status 1)
    // with executed_at set, so the worker does not pick it again. scheduled_for = when it times out.
    await db.query('UPDATE crm_automation_run_step SET executed_at = now(), scheduled_for = COALESCE($2, scheduled_for) WHERE id = $1', [
      step.id,
      result.pending.until ?? null,
    ]);
    await db.query('UPDATE crm_automation_run SET status = 1 WHERE id = $1', [run.id]);
    return;
  }
  await db.query('UPDATE crm_automation_run_step SET status = 2, executed_at = now(), condition_result = $2 WHERE id = $1', [
    step.id,
    result.conditionResult ?? null,
  ]);
  if (result.customerId) {
    await db.query('UPDATE crm_automation_run SET customer_id = $2 WHERE id = $1', [run.id, result.customerId]);
    run.customer_id = result.customerId;
  }
  await continueRun(run, action, automation, result, db);
}

// After a step: end the run, or schedule the next step.
export async function continueRun(run: RunRow, action: Action, automation: Automation, result: StepResult, db: Db) {
  if (result.end) return finishRun(run.id, result.end.status, result.end.error, db);
  let nextSeq: number | null;
  if (result.next !== undefined && result.next !== 'order') nextSeq = result.next;
  else if (action.next_seq !== null && action.action_type !== ACTION.IF) nextSeq = action.next_seq;
  else {
    const n = await one<{ seq: number }>(
      'SELECT seq FROM crm_automation_action WHERE automation_id = $1 AND seq > $2 ORDER BY seq LIMIT 1',
      [automation.id, action.seq],
      db,
    );
    nextSeq = n?.seq ?? null;
  }
  if (nextSeq === null) return finishRun(run.id, RUN.SUCCEEDED, null, db);
  const next = await one<{ id: number }>('SELECT id FROM crm_automation_action WHERE automation_id = $1 AND seq = $2', [automation.id, nextSeq], db);
  if (!next) return finishRun(run.id, RUN.FAILED, `צעד ${nextSeq} לא קיים`, db);
  const delay = result.delayMs ?? 0;
  await db.query(
    `INSERT INTO crm_automation_run_step (run_id, action_id, status, scheduled_for) VALUES ($1, $2, 1, now() + ($3 || ' milliseconds')::interval)`,
    [run.id, next.id, String(delay)],
  );
  await db.query('UPDATE crm_automation_run SET status = $2 WHERE id = $1', [run.id, delay > 0 ? RUN.WAITING : RUN.RUNNING]);
  if (delay === 0) again = true;
}

// Stage 6 can rebuild a run's extra context from the database (e.g. after a restart).
let extraLoader: (run: RunRow) => Promise<Record<string, any> | undefined> = async () => undefined;
export function setExtraLoader(fn: typeof extraLoader) {
  extraLoader = fn;
}
async function loadExtra(run: RunRow) {
  if (run.lead_id) return { leadId: run.lead_id };
  return extraLoader(run);
}

// ---- time-based trigger (5) ----

// Starts runs for customers whose date field + offset fell within the last day and that had no run since.
// birth_date counts as a yearly date (the birthday); created_at / updated_at count once.
export async function checkTimeTriggers(): Promise<number> {
  const autos = await activeByTrigger(TRIGGER.TIME);
  let started = 0;
  for (const a of autos) {
    const offset = `${a.offset_amount ?? 0} ${a.offset_unit === 1 ? 'hours' : 'days'}`;
    const tz = config.timezone;
    const occ =
      a.field_name === 'birth_date'
        ? `(SELECT (make_date(y, extract(month FROM c.birth_date)::int, 1)
              + (LEAST(extract(day FROM c.birth_date)::int,
                       extract(day FROM (make_date(y, extract(month FROM c.birth_date)::int, 1) + interval '1 month - 1 day'))::int) - 1)
            )::timestamp AT TIME ZONE '${tz}' + $2::interval AS t
            FROM unnest(ARRAY[extract(year FROM now())::int - 1, extract(year FROM now())::int, extract(year FROM now())::int + 1]) y)`
        : `(SELECT c.${a.field_name === 'created_at' ? 'created_at' : 'updated_at'} + $2::interval AS t)`;
    const due = await query<{ id: number }>(
      `SELECT DISTINCT c.id FROM crm_customer c, LATERAL ${occ} o
       WHERE ${a.field_name === 'birth_date' ? 'c.birth_date IS NOT NULL AND' : ''}
             o.t <= now() AND o.t > now() - interval '1 day'
         AND NOT EXISTS (SELECT 1 FROM crm_automation_run r WHERE r.automation_id = $1 AND r.customer_id = c.id AND r.started_at >= o.t)`,
      [a.id, offset],
    );
    for (const c of due) if ((await startRun(a, c.id, null)) !== null) started++;
  }
  return started;
}

// ---- background loop for the server ----

// One round of everything the loop below does on its timers. Called every minute from outside
// (POST /api/worker/tick) where no long-running server exists (Vercel).
export async function tick(deadline = Date.now() + 45_000) {
  const reminders = await fireDueReminders();
  const timeTriggers = await checkTimeTriggers();
  const pending = await sweepPending();
  const steps = await runDue(deadline);
  return { reminders, timeTriggers, pending, steps };
}

export function startWorker() {
  registerAutomationHooks();
  setInterval(() => kick(), 5_000);
  setInterval(() => checkTimeTriggers().catch((e) => console.error('time triggers', e)), 60_000);
  setInterval(() => fireDueReminders().catch((e) => console.error('reminders', e)), 60_000);
  setInterval(() => sweepPending().catch((e) => console.error('pending steps', e)), 30_000);
  fireDueReminders().catch((e) => console.error('reminders', e));
  kick();
}

// ---- reading runs (for the screens) ----

export async function listRuns(automationId: number, limit = 100) {
  return query(
    `SELECT r.*, c.first_name || ' ' || c.last_name AS customer_name
     FROM crm_automation_run r LEFT JOIN crm_customer c ON c.id = r.customer_id
     WHERE r.automation_id = $1 ORDER BY r.id DESC LIMIT $2`,
    [automationId, limit],
  );
}

export async function runSteps(runId: number) {
  return query(
    `SELECT s.*, a.seq, a.action_type FROM crm_automation_run_step s
     LEFT JOIN crm_automation_action a ON a.id = s.action_id WHERE s.run_id = $1 ORDER BY s.id`,
    [runId],
  );
}

// ---- steps that finish later (stage 6: WhatsApp delivered, reply received) ----

// Finishes a step that was left pending. ok = done, else failed with error (on_failure decides what's next).
export async function completePendingStep(
  stepId: number,
  outcome: { ok: boolean; error?: string; replyMessageId?: number | null },
): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const step = await one<{ id: number; run_id: number; action_id: number | null; status: number; executed_at: string | null }>(
      'SELECT * FROM crm_automation_run_step WHERE id = $1 FOR NO KEY UPDATE',
      [stepId],
      client,
    );
    if (!step || step.status !== STEP.WAITING || !step.executed_at) {
      await client.query('COMMIT');
      return false;
    }
    const run = (await one<RunRow>('SELECT * FROM crm_automation_run WHERE id = $1 FOR NO KEY UPDATE', [step.run_id], client))!;
    const action = step.action_id ? await one<Action>('SELECT * FROM crm_automation_action WHERE id = $1', [step.action_id], client) : undefined;
    if (outcome.replyMessageId !== undefined) {
      await client.query('UPDATE crm_automation_run_step SET reply_message_id = $2 WHERE id = $1', [stepId, outcome.replyMessageId]);
    }
    if (outcome.ok) {
      await client.query('UPDATE crm_automation_run_step SET status = 2, executed_at = now() WHERE id = $1', [stepId]);
    } else {
      await client.query('UPDATE crm_automation_run_step SET status = 3, executed_at = now(), error = $2 WHERE id = $1', [stepId, outcome.error ?? 'נכשל']);
    }
    if (run.status !== RUN.SUCCEEDED && run.status !== RUN.FAILED) {
      if (!action) await finishRun(run.id, RUN.FAILED, 'הפעולה נמחקה מהאוטומציה', client);
      else {
        const automation = (await one<Automation>('SELECT * FROM crm_automation WHERE id = $1', [run.automation_id], client))!;
        if (outcome.ok || action.on_failure === 2) await continueRun(run, action, automation, { next: 'order' }, client);
        else await finishRun(run.id, RUN.FAILED, `צעד ${action.seq}: ${outcome.error ?? 'נכשל'}`, client);
      }
    }
    await client.query('COMMIT');
    kick();
    return true;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

// What happens when a pending step's time runs out, per action type.
const pendingTimeouts = new Map<number, (stepId: number) => Promise<void>>();
export function addPendingTimeout(type: number, fn: (stepId: number) => Promise<void>) {
  pendingTimeouts.set(type, fn);
}

export async function sweepPending(): Promise<number> {
  const due = await query<{ id: number; action_type: number | null }>(
    `SELECT s.id, a.action_type FROM crm_automation_run_step s LEFT JOIN crm_automation_action a ON a.id = s.action_id
     WHERE s.status = 1 AND s.executed_at IS NOT NULL AND s.scheduled_for <= now() ORDER BY s.scheduled_for`,
  );
  for (const s of due) {
    const fn = s.action_type ? pendingTimeouts.get(s.action_type) : undefined;
    if (fn) await fn(s.id);
    else await completePendingStep(s.id, { ok: false, error: 'תם הזמן' });
  }
  return due.length;
}
