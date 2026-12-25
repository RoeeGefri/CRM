// Messages in automations: trigger 6 (message received, any channel), action 5 (send WhatsApp), action 13 (wait for reply),
// condition sources 6 (reply text), 7 (button pressed), 8 (replied?).
import { one, query } from '../db.js';
import { badRequest } from '../errors.js';
import {
  ACTION,
  ENABLED_ACTIONS,
  ENABLED_SOURCES,
  ENABLED_TRIGGERS,
  SOURCE,
  TRIGGER,
  setExtraActionParams,
  type Automation,
} from '../automations/definition.js';
import {
  addActionExecutor,
  addConditionSource,
  addHookHandler,
  addPendingTimeout,
  completePendingStep,
  renderText,
  setExtraLoader,
  STEP,
} from '../automations/engine.js';
import { CUSTOMER_FIELDS } from '../customers/service.js';
import { getLead, linkLead } from '../leads/service.js';
import { CHANNEL_NAME, linkConversation, onInbound, onStatus, sendMessage, STATUS } from './service.js';

const UNIT_MS: Record<string, number> = { minutes: 60_000, hours: 3_600_000, days: 86_400_000 };
const DELIVERY_TIMEOUT_MS = 24 * 3_600_000;

let registered = false;
export function registerWhatsAppAutomations() {
  if (registered) return;
  registered = true;
  ENABLED_TRIGGERS.add(TRIGGER.MESSAGE_RECEIVED);
  ENABLED_ACTIONS.add(ACTION.WHATSAPP);
  ENABLED_ACTIONS.add(ACTION.WAIT_FOR_REPLY);
  ENABLED_ACTIONS.add(ACTION.CREATE_CUSTOMER);
  for (const s of [SOURCE.REPLY_TEXT, SOURCE.BUTTON, SOURCE.REPLIED]) ENABLED_SOURCES.add(s);

  setExtraActionParams((type, p, a) => {
    const need = (cond: unknown, msg: string) => {
      if (!cond) throw badRequest('invalid_params', msg);
    };
    if (type === ACTION.WHATSAPP) {
      const kind = String(p.kind ?? 'text');
      need(['text', 'template', 'buttons', 'document'].includes(kind), 'וואטסאפ: סוג לא תקין');
      const out: Record<string, any> = { to: String(p.to || '{customer.phone}'), kind };
      if (kind === 'template') {
        need(Number(p.template) > 0, 'וואטסאפ: חסרה תבנית');
        out.template = Number(p.template);
        out.variables = Array.isArray(p.variables) ? p.variables.map(String) : [];
      } else {
        need(kind === 'document' || String(p.text ?? '').trim(), 'וואטסאפ: חסר טקסט');
        out.text = String(p.text ?? '');
      }
      if (kind === 'buttons') {
        const b = Array.isArray(p.buttons) ? p.buttons.map(String).filter((x: string) => x.trim()) : [];
        need(b.length >= 1 && b.length <= 3, 'וואטסאפ: 1 עד 3 כפתורים');
        out.buttons = b;
      }
      if (kind === 'document') {
        need(/^https?:\/\//.test(String(p.document_url ?? '')), 'וואטסאפ: קישור למסמך לא תקין');
        out.document_url = String(p.document_url);
      }
      return out;
    }
    if (type === ACTION.WAIT_FOR_REPLY) {
      const amount = Number(p.amount);
      need(amount > 0, 'המתנה לתשובה: כמות חייבת להיות חיובית');
      need(['minutes', 'hours', 'days'].includes(p.unit), 'המתנה לתשובה: יחידה לא תקינה');
      return { amount, unit: p.unit };
    }
    if (type === ACTION.CREATE_CUSTOMER) {
      const fromLead = a.trigger_type === TRIGGER.LEAD_RECEIVED;
      need(fromLead || a.trigger_type === TRIGGER.MESSAGE_RECEIVED, 'יצירת לקוח רק בטריגר 6 (הודעה התקבלה) או 7 (פנייה התקבלה)');
      // an empty last name gets its default when the action runs: the channel, or "פנייה"
      const out: Record<string, string> = { first_name: fromLead ? '{lead.name}' : '{message.name}' };
      for (const f of CUSTOMER_FIELDS) {
        if (f === 'phone') continue; // always the phone of the message or the lead
        if (p[f] !== undefined && p[f] !== null && String(p[f]).trim() !== '') out[f] = String(p[f]);
      }
      return out;
    }
    throw badRequest('invalid_action', 'סוג פעולה לא זמין');
  });

  // action 14: create a customer from the message or the lead that fired the run. It becomes the run's customer.
  addActionExecutor(ACTION.CREATE_CUSTOMER, async (action, ctx) => {
    if (ctx.customer) throw new Error('לריצה כבר יש לקוח');
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(action.params ?? {})) {
      const text = (await renderText(String(v), ctx)).trim();
      if (text) values[k] = text;
    }
    if (ctx.extra?.leadId) {
      const lead = await getLead(ctx.extra.leadId);
      values.first_name ??= lead.name ?? lead.phone ?? lead.email ?? '';
      values.last_name ??= 'פנייה';
      return { customerId: (await linkLead(lead.id, { customer: values })).customer_id };
    }
    const id = ctx.extra?.messageId;
    const msg = id ? await one<{ channel: number; phone: string | null; sender_id: string | null }>('SELECT channel, phone, sender_id FROM crm_message WHERE id = $1', [id]) : undefined;
    if (!msg) throw new Error('אין הודעה או פנייה בריצה');
    values.first_name ??= msg.phone ?? msg.sender_id!;
    values.last_name ??= CHANNEL_NAME[msg.channel];
    const { customer_id } = await linkConversation(msg, { customer: values });
    return { customerId: customer_id };
  });

  // action 5: send. The step succeeds when the message is delivered, not just sent.
  addActionExecutor(ACTION.WHATSAPP, async (action, ctx, stepId) => {
    const p = action.params ?? {};
    const to = (await renderText(String(p.to ?? '{customer.phone}'), ctx)).trim();
    if (!to) throw new Error('אין מספר טלפון');
    const sameCustomer = ctx.customer && ctx.customer.phone === to.replace(/\D/g, '');
    await sendMessage({
      customer_id: sameCustomer ? ctx.customer!.id : null,
      phone: to,
      event_id: ctx.event?.id ?? null,
      kind: p.kind,
      text: p.text !== undefined ? await renderText(String(p.text), ctx) : undefined,
      template_id: p.template ?? null,
      variables: p.variables ? await Promise.all(p.variables.map((v: string) => renderText(v, ctx))) : undefined,
      buttons: p.buttons,
      document_url: p.document_url,
      run_step_id: stepId,
    });
    return { pending: { until: new Date(Date.now() + DELIVERY_TIMEOUT_MS) } };
  });
  addPendingTimeout(ACTION.WHATSAPP, async (stepId) => {
    await completePendingStep(stepId, { ok: false, error: 'ההודעה לא נמסרה תוך 24 שעות' });
  });

  // action 13: wait for reply. Ends at the first reply or when the time is up (no reply).
  addActionExecutor(ACTION.WAIT_FOR_REPLY, async (action) => {
    const p = action.params ?? {};
    return { pending: { until: new Date(Date.now() + Number(p.amount) * (UNIT_MS[p.unit] ?? 0)) } };
  });
  addPendingTimeout(ACTION.WAIT_FOR_REPLY, async (stepId) => {
    await completePendingStep(stepId, { ok: true, replyMessageId: null });
  });

  // a status from Meta finishes the step that sent the message
  onStatus(async (m) => {
    if (!m.run_step_id) return;
    if (m.status === STATUS.DELIVERED || m.status === STATUS.READ) await completePendingStep(m.run_step_id, { ok: true });
    else if (m.status === STATUS.FAILED) await completePendingStep(m.run_step_id, { ok: false, error: m.error ?? 'ההודעה נכשלה' });
  });

  // a reply resumes the runs of that customer that wait for a reply
  onInbound(async (m) => {
    if (!m.customer_id) return;
    const waiting = await query<{ id: number }>(
      `SELECT s.id FROM crm_automation_run_step s
       JOIN crm_automation_action a ON a.id = s.action_id
       JOIN crm_automation_run r ON r.id = s.run_id
       WHERE a.action_type = $1 AND s.status = $2 AND s.executed_at IS NOT NULL AND r.customer_id = $3`,
      [ACTION.WAIT_FOR_REPLY, STEP.WAITING, m.customer_id],
    );
    for (const s of waiting) await completePendingStep(s.id, { ok: true, replyMessageId: m.id });
  });

  // trigger 6
  addHookHandler(async (e) => {
    if (e.type !== 'message.received') return null;
    const automations = (
      await query<Automation>('SELECT * FROM crm_automation WHERE is_active AND trigger_type = $1 ORDER BY id', [TRIGGER.MESSAGE_RECEIVED])
    ).filter((a) => (!a.new_contacts_only || e.isNewContact) && (!a.channel || a.channel === e.channel));
    return { automations, customerId: e.customerId, eventId: null, extra: { messageId: e.messageId } };
  });

  // after a restart: the message that fired a trigger-6 run = the last inbound message of the customer before the run
  setExtraLoader(async (run) => {
    const a = await one<{ trigger_type: number; channel: number | null }>('SELECT trigger_type, channel FROM crm_automation WHERE id = $1', [run.automation_id]);
    if (a?.trigger_type !== TRIGGER.MESSAGE_RECEIVED) return undefined;
    // a run with no customer (unknown sender): the last unassigned inbound message before the run
    const m = await one<{ id: number }>(
      `SELECT id FROM crm_message WHERE customer_id IS NOT DISTINCT FROM $1 AND direction = 1 AND ($3::int IS NULL OR channel = $3)
       AND created_at <= (SELECT started_at FROM crm_automation_run WHERE id = $2) ORDER BY created_at DESC, id DESC LIMIT 1`,
      [run.customer_id, run.id, a.channel],
    );
    return m ? { messageId: m.id } : undefined;
  });

  // conditions on the reply: the reply of the last wait in the run, or the message that fired the trigger
  const replyOf = async (ctx: { run: { id: number } | null; extra?: Record<string, any> }) => {
    if (ctx.run) {
      const lastWait = await one<{ reply_message_id: number | null }>(
        `SELECT s.reply_message_id FROM crm_automation_run_step s JOIN crm_automation_action a ON a.id = s.action_id
         WHERE s.run_id = $1 AND a.action_type = $2 AND s.status = 2 ORDER BY s.id DESC LIMIT 1`,
        [ctx.run.id, ACTION.WAIT_FOR_REPLY],
      );
      if (lastWait) {
        return {
          waited: true,
          msg: lastWait.reply_message_id ? await one<any>('SELECT * FROM crm_message WHERE id = $1', [lastWait.reply_message_id]) : null,
        };
      }
    }
    const id = ctx.extra?.messageId;
    return { waited: false, msg: id ? await one<any>('SELECT * FROM crm_message WHERE id = $1', [id]) : null };
  };
  addConditionSource(SOURCE.REPLY_TEXT, async (_c, ctx) => (await replyOf(ctx)).msg?.body ?? null);
  addConditionSource(SOURCE.BUTTON, async (_c, ctx) => (await replyOf(ctx)).msg?.button_payload ?? null);
  addConditionSource(SOURCE.REPLIED, async (_c, ctx) => ((await replyOf(ctx)).msg ? 'yes' : 'no'));
}
