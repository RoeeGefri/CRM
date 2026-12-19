// WhatsApp process (6): webhook, inbound, status updates, 24h window, send, inbox, conversation,
// link a conversation to a customer, template sync. Official Meta Cloud API, directly.
import { one, query, pool, tx, type Db } from '../db.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { normalizePhone } from '../phone.js';
import { createCustomer, getCustomer } from '../customers/service.js';
import { emit } from '../hooks.js';
import { decrypt, encrypt, fetchTemplates, sendToMeta } from './meta.js';

export const KIND = { TEXT: 1, TEMPLATE: 2, BUTTONS: 3, MEDIA: 4, LOCATION: 5, BUTTON_PRESS: 6 } as const;
export const STATUS = { QUEUED: 1, SENT: 2, DELIVERED: 3, READ: 4, FAILED: 5, RECEIVED: 6 } as const;
const WINDOW_MS = 24 * 60 * 60 * 1000;

export interface Message {
  id: number;
  customer_id: number | null;
  event_id: number | null;
  channel: number;
  direction: number;
  phone: string;
  kind: number;
  body: string | null;
  template_id: number | null;
  media_url: string | null;
  button_payload: string | null;
  reply_to_message_id: number | null;
  external_id: string | null;
  status: number;
  error: string | null;
  sent_by_user_id: number | null;
  run_step_id: number | null;
  contact_name: string | null;
  created_at: string;
  status_at: string;
}

interface Integration {
  id: number;
  kind: number;
  is_active: boolean;
  phone_number: string | null;
  phone_number_id: string | null;
  business_account_id: string | null;
  access_token: string | null;
  webhook_verify_token: string | null;
  created_at: string;
}

// ---- connection settings (crm_integration, kind 1) ----

export async function getIntegration(db: Db = pool): Promise<Integration | undefined> {
  return one<Integration>('SELECT * FROM crm_integration WHERE kind = 1', [], db);
}

// For the screen: the access token is never sent back after saving.
export async function getIntegrationPublic() {
  const i = await getIntegration();
  if (!i) return null;
  const { access_token, ...rest } = i;
  return { ...rest, has_access_token: !!access_token };
}

export async function saveIntegration(input: Record<string, unknown>) {
  const cur = await getIntegration();
  const str = (k: string) => (input[k] === undefined ? (cur as any)?.[k] ?? null : String(input[k] ?? '').trim() || null);
  const token =
    typeof input.access_token === 'string' && input.access_token.trim()
      ? encrypt(input.access_token.trim())
      : cur?.access_token ?? null;
  const phone = str('phone_number');
  const values = [
    input.is_active === undefined ? cur?.is_active ?? false : input.is_active === true,
    phone ? normalizePhone(phone) : null,
    str('phone_number_id'),
    str('business_account_id'),
    token,
    str('webhook_verify_token'),
  ];
  if (values[0] && (!values[2] || !values[4])) {
    throw badRequest('integration_incomplete', 'להפעלה צריך מזהה מספר ואסימון גישה');
  }
  if (cur) {
    await pool.query(
      `UPDATE crm_integration SET is_active=$2, phone_number=$3, phone_number_id=$4, business_account_id=$5,
         access_token=$6, webhook_verify_token=$7 WHERE id = $1`,
      [cur.id, ...values],
    );
  } else {
    await pool.query(
      `INSERT INTO crm_integration (kind, is_active, phone_number, phone_number_id, business_account_id, access_token, webhook_verify_token)
       VALUES (1, $1, $2, $3, $4, $5, $6)`,
      values,
    );
  }
  return getIntegrationPublic();
}

async function activeConnection(): Promise<{ token: string; phoneNumberId: string; wabaId: string | null }> {
  const i = await getIntegration();
  if (!i || !i.is_active || !i.access_token || !i.phone_number_id) {
    throw new AppError(400, 'no_connection', 'אין חיבור וואטסאפ פעיל');
  }
  return { token: decrypt(i.access_token), phoneNumberId: i.phone_number_id, wabaId: i.business_account_id };
}

// ---- customers by phone (Q14) ----

// The customer for a phone: the most recently created one, and whether more than one has it.
export async function customerByPhone(phone: string, db: Db = pool): Promise<{ id: number | null; several: boolean }> {
  const rows = await query<{ id: number }>('SELECT id FROM crm_customer WHERE phone = $1 ORDER BY created_at DESC, id DESC', [phone], db);
  return { id: rows[0]?.id ?? null, several: rows.length > 1 };
}

// ---- 24 hour window ----

// האם החלון פתוח: less than 24 hours since the last inbound message of the customer (or phone).
export async function windowStatus(target: { customer_id?: number | null; phone?: string | null }): Promise<{ open: boolean; until: string | null }> {
  const last = target.customer_id
    ? await one<{ t: Date }>('SELECT max(created_at) AS t FROM crm_message WHERE customer_id = $1 AND direction = 1', [target.customer_id])
    : await one<{ t: Date }>('SELECT max(created_at) AS t FROM crm_message WHERE phone = $1 AND direction = 1', [target.phone]);
  if (!last?.t) return { open: false, until: null };
  const until = new Date(new Date(last.t).getTime() + WINDOW_MS);
  return { open: until.getTime() > Date.now(), until: until.toISOString() };
}

// ---- send ----

export interface SendInput {
  customer_id?: number | null;
  phone?: string | null;
  event_id?: number | null;
  kind: 'text' | 'template' | 'buttons' | 'document';
  text?: string;
  template_id?: number | null;
  variables?: string[];
  buttons?: string[];
  document_url?: string;
  sent_by_user_id?: number | null;
  run_step_id?: number | null;
}

// שליחת הודעה: used by the conversation screen and by automation action 5.
// Returns the message in status "sent" (or throws; the message is then saved as failed).
export async function sendMessage(input: SendInput): Promise<Message> {
  let customerId = input.customer_id ?? null;
  let phone = input.phone ? normalizePhone(input.phone) : null;
  if (customerId) {
    const c = await getCustomer(customerId);
    phone ??= c.phone;
  } else if (phone) {
    customerId = (await customerByPhone(phone)).id;
  }
  if (!phone) throw badRequest('no_phone', 'אין מספר טלפון');
  const conn = await activeConnection();

  let kind: number;
  let body: string | null = null;
  let templateId: number | null = null;
  let mediaUrl: string | null = null;
  let payload: Record<string, unknown>;
  if (input.kind === 'template') {
    const t = await one<{ id: number; name: string; language: string; status: number; variable_count: number; body: string | null }>(
      'SELECT * FROM crm_message_template WHERE id = $1',
      [input.template_id],
    );
    if (!t) throw notFound('תבנית');
    if (t.status !== 2) throw badRequest('template_not_approved', 'התבנית לא מאושרת');
    const vars = input.variables ?? [];
    if (vars.length !== t.variable_count) {
      throw badRequest('template_variables', `לתבנית ${t.variable_count} משתנים, נשלחו ${vars.length}`);
    }
    kind = KIND.TEMPLATE;
    templateId = t.id;
    body = (t.body ?? '').replace(/\{\{(\d+)\}\}/g, (_m, n) => vars[Number(n) - 1] ?? '');
    payload = {
      to: phone,
      type: 'template',
      template: {
        name: t.name,
        language: { code: t.language },
        ...(vars.length ? { components: [{ type: 'body', parameters: vars.map((v) => ({ type: 'text', text: v })) }] } : {}),
      },
    };
  } else {
    const w = await windowStatus({ customer_id: customerId, phone });
    if (!w.open) throw badRequest('window_closed', 'מחוץ לחלון 24 השעות מותרת רק תבנית');
    if (input.kind === 'text') {
      if (!input.text?.trim()) throw badRequest('required', 'חסר טקסט');
      kind = KIND.TEXT;
      body = input.text;
      payload = { to: phone, type: 'text', text: { body } };
    } else if (input.kind === 'buttons') {
      const buttons = (input.buttons ?? []).map((b) => String(b).trim()).filter(Boolean);
      if (!input.text?.trim() || !buttons.length || buttons.length > 3) {
        throw badRequest('invalid_buttons', 'הודעת כפתורים: טקסט ועד 3 כפתורים');
      }
      kind = KIND.BUTTONS;
      body = `${input.text}\n[${buttons.join('] [')}]`;
      payload = {
        to: phone,
        type: 'interactive',
        interactive: {
          type: 'button',
          body: { text: input.text },
          // the button id is its title, so a press can be checked by its text
          action: { buttons: buttons.map((t) => ({ type: 'reply', reply: { id: t.slice(0, 256), title: t.slice(0, 20) } })) },
        },
      };
    } else if (input.kind === 'document') {
      if (!/^https?:\/\//.test(input.document_url ?? '')) throw badRequest('invalid_document', 'קישור למסמך לא תקין');
      kind = KIND.MEDIA;
      mediaUrl = input.document_url!;
      body = input.text ?? null;
      payload = { to: phone, type: 'document', document: { link: mediaUrl, ...(body ? { caption: body } : {}) } };
    } else throw badRequest('invalid_kind', 'סוג הודעה לא תקין');
  }

  const msg = (await one<Message>(
    `INSERT INTO crm_message (customer_id, event_id, direction, phone, kind, body, template_id, media_url, status, sent_by_user_id, run_step_id)
     VALUES ($1, $2, 2, $3, $4, $5, $6, $7, 1, $8, $9) RETURNING *`,
    [customerId, input.event_id ?? null, phone, kind, body, templateId, mediaUrl, input.sent_by_user_id ?? null, input.run_step_id ?? null],
  ))!;
  try {
    const externalId = await sendToMeta(conn.token, conn.phoneNumberId, payload);
    return (await one<Message>(
      "UPDATE crm_message SET external_id = $2, status = 2, status_at = now() WHERE id = $1 AND status = 1 RETURNING *",
      [msg.id, externalId],
    )) ?? (await one<Message>('SELECT * FROM crm_message WHERE id = $1', [msg.id]))!;
  } catch (e) {
    const err = e instanceof Error ? e.message : String(e);
    await pool.query('UPDATE crm_message SET status = 5, error = $2, status_at = now() WHERE id = $1', [msg.id, err]);
    throw new AppError(502, 'send_failed', `השליחה נכשלה: ${err}`);
  }
}

// ---- webhook ----

// The automation side registers here (resume runs waiting for a reply, finish sending steps).
type InboundListener = (m: Message) => Promise<void>;
type StatusListener = (m: Message) => Promise<void>;
const inboundListeners: InboundListener[] = [];
const statusListeners: StatusListener[] = [];
export const onInbound = (f: InboundListener) => inboundListeners.push(f);
export const onStatus = (f: StatusListener) => statusListeners.push(f);

// קליטת webhook: called after the signature was checked and Meta got its 200.
export async function processWebhook(body: any): Promise<void> {
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const v = change?.value ?? {};
      for (const m of v.messages ?? []) {
        try {
          const contact = (v.contacts ?? []).find((c: any) => c?.wa_id === m?.from) ?? v.contacts?.[0];
          await receiveMessage(m, contact?.profile?.name ?? null);
        } catch (e) {
          console.error('whatsapp inbound', e);
        }
      }
      for (const m of v.message_echoes ?? []) {
        try {
          await receiveEcho(m);
        } catch (e) {
          console.error('whatsapp echo', e);
        }
      }
      for (const s of v.statuses ?? []) {
        try {
          await updateStatus(s.id, s.status, s.errors?.[0]?.message ?? s.errors?.[0]?.title ?? null);
        } catch (e) {
          console.error('whatsapp status', e);
        }
      }
    }
  }
}

// What a WhatsApp message carries (shared by inbound messages and echoes from the phone).
function messageContent(m: any): { kind: number; body: string | null; mediaUrl: string | null; button: string | null } {
  let kind: number = KIND.TEXT;
  let body: string | null = null;
  let mediaUrl: string | null = null;
  let button: string | null = null;
  switch (m.type) {
    case 'text':
      body = m.text?.body ?? '';
      break;
    case 'button': // a quick-reply button on a template
      kind = KIND.BUTTON_PRESS;
      button = m.button?.payload ?? m.button?.text ?? null;
      body = m.button?.text ?? button;
      break;
    case 'interactive': {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      kind = KIND.BUTTON_PRESS;
      button = r?.id ?? r?.title ?? null;
      body = r?.title ?? button;
      break;
    }
    case 'location':
      kind = KIND.LOCATION;
      body = `${m.location?.latitude},${m.location?.longitude}${m.location?.name ? ` ${m.location.name}` : ''}`;
      break;
    case 'image':
    case 'document':
    case 'audio':
    case 'video':
    case 'sticker': {
      const media = m[m.type] ?? {};
      kind = KIND.MEDIA;
      mediaUrl = media.id ? `meta-media:${media.id}` : null;
      body = media.caption ?? media.filename ?? null;
      break;
    }
    default:
      body = `[${m.type}]`;
  }
  return { kind, body, mediaUrl, button };
}

// קליטת הודעה נכנסת
export async function receiveMessage(m: any, contactName: string | null = null): Promise<Message | null> {
  if (!m?.id || !m?.from) return null;
  if (await one('SELECT 1 FROM crm_message WHERE external_id = $1', [m.id])) return null; // duplicate delivery from Meta
  const phone = normalizePhone(`+${m.from}`);
  const { id: customerId } = await customerByPhone(phone);
  const { kind, body, mediaUrl, button } = messageContent(m);
  const replyTo = m.context?.id
    ? (await one<{ id: number }>('SELECT id FROM crm_message WHERE external_id = $1', [m.context.id]))?.id ?? null
    : null;
  const ts = m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date();
  const msg = await one<Message>(
    `INSERT INTO crm_message (customer_id, direction, phone, kind, body, media_url, button_payload, reply_to_message_id, external_id, status, created_at, status_at, contact_name)
     VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, 6, $9, $9, $10)
     ON CONFLICT (external_id) DO NOTHING RETURNING *`,
    [customerId, phone, kind, body, mediaUrl, button, replyTo, m.id, ts, contactName?.trim() || null],
  );
  if (!msg) return null;
  for (const l of inboundListeners) await l(msg);
  await emit({ type: 'message.received', messageId: msg.id, customerId, isNewContact: customerId === null });
  return msg;
}

// קליטת הודעה שנשלחה מהטלפון (Coexistence: smb_message_echoes). Saved as an outgoing message with
// no sender and no run step, which is what marks it as sent from the phone. It starts no automation
// and does not open the 24h window (the window counts only messages from the customer).
export async function receiveEcho(m: any): Promise<Message | null> {
  if (!m?.id || !m?.to) return null;
  if (await one('SELECT 1 FROM crm_message WHERE external_id = $1', [m.id])) return null; // duplicate delivery from Meta
  const phone = normalizePhone(`+${m.to}`);
  const { id: customerId } = await customerByPhone(phone);
  const { kind, body, mediaUrl } = messageContent(m);
  const ts = m.timestamp ? new Date(Number(m.timestamp) * 1000) : new Date();
  const msg = await one<Message>(
    `INSERT INTO crm_message (customer_id, direction, phone, kind, body, media_url, external_id, status, created_at, status_at)
     VALUES ($1, 2, $2, $3, $4, $5, $6, 2, $7, $7)
     ON CONFLICT (external_id) DO NOTHING RETURNING *`,
    [customerId, phone, kind, body, mediaUrl, m.id, ts],
  );
  return msg ?? null;
}

const RANK: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 4 };

// עדכון סטטוס הודעה: never moves backwards. failed only before delivered.
export async function updateStatus(externalId: string, status: string, error: string | null): Promise<Message | null> {
  const map: Record<string, number> = { sent: STATUS.SENT, delivered: STATUS.DELIVERED, read: STATUS.READ, failed: STATUS.FAILED };
  const next = map[status];
  if (!next) return null;
  const msg = await one<Message>('SELECT * FROM crm_message WHERE external_id = $1', [externalId]);
  if (!msg || msg.direction !== 2) return null;
  if (msg.status === STATUS.FAILED) return msg;
  if (next === STATUS.FAILED ? msg.status >= STATUS.DELIVERED : RANK[next] <= RANK[msg.status]) return msg;
  const updated = (await one<Message>(
    'UPDATE crm_message SET status = $2, error = $3, status_at = now() WHERE id = $1 RETURNING *',
    [msg.id, next, next === STATUS.FAILED ? error ?? 'נכשלה' : null],
  ))!;
  for (const l of statusListeners) await l(updated);
  return updated;
}

// ---- inbox and conversation ----

// תיבת שיחות: one row per customer (or per phone for unassigned), the last message first.
export async function inbox(filter: { kind?: string; customer_id?: number }) {
  const where =
    filter.kind === 'unassigned' ? 'WHERE m.customer_id IS NULL' : filter.customer_id ? 'WHERE m.customer_id = $1' : '';
  return query(
    `SELECT DISTINCT ON (COALESCE(m.customer_id::text, 'p' || m.phone))
            m.customer_id, m.phone, m.body AS last_body, m.kind AS last_kind, m.direction AS last_direction,
            m.created_at AS last_at, c.first_name || ' ' || c.last_name AS customer_name
     FROM crm_message m LEFT JOIN crm_customer c ON c.id = m.customer_id
     ${where}
     ORDER BY COALESCE(m.customer_id::text, 'p' || m.phone), m.created_at DESC, m.id DESC`,
    filter.customer_id && filter.kind !== 'unassigned' ? [filter.customer_id] : [],
  ).then((rows: any[]) => rows.sort((a, b) => new Date(b.last_at).getTime() - new Date(a.last_at).getTime()));
}

// שיחה: all messages with a customer or a phone, oldest first, with the window status.
export async function conversation(target: { customer_id?: number; phone?: string }) {
  let messages: Message[];
  let warning: string | null = null;
  if (target.customer_id) {
    await getCustomer(target.customer_id);
    messages = await query<Message>('SELECT * FROM crm_message WHERE customer_id = $1 ORDER BY created_at, id', [target.customer_id]);
    const phones = [...new Set(messages.map((m) => m.phone))];
    for (const p of phones) if ((await customerByPhone(p)).several) warning = 'כמה לקוחות עם אותו טלפון. ההודעות משויכות ללקוח האחרון שנוצר.';
  } else if (target.phone) {
    const phone = normalizePhone(target.phone);
    messages = await query<Message>('SELECT * FROM crm_message WHERE phone = $1 AND customer_id IS NULL ORDER BY created_at, id', [phone]);
  } else throw badRequest('required', 'חסר לקוח או טלפון');
  const window = await windowStatus(target.customer_id ? { customer_id: target.customer_id } : { phone: normalizePhone(target.phone!) });
  return { messages, window, warning };
}

// שיוך שיחה ללקוח: all unassigned messages from the phone go to an existing or a new customer.
export async function linkConversation(phoneIn: string, input: { customer_id?: number; customer?: Record<string, unknown> }) {
  const phone = normalizePhone(phoneIn);
  if (!phone) throw badRequest('no_phone', 'אין מספר טלפון');
  let customerId: number;
  if (input.customer_id) {
    const c = await getCustomer(Number(input.customer_id));
    customerId = c.id;
    if (!c.phone) await pool.query('UPDATE crm_customer SET phone = $2, updated_at = now() WHERE id = $1', [c.id, phone]);
  } else if (input.customer) {
    customerId = (await createCustomer({ ...input.customer, phone })).id;
  } else throw badRequest('required', 'חסר לקוח');
  const r = await pool.query('UPDATE crm_message SET customer_id = $2 WHERE phone = $1 AND customer_id IS NULL', [phone, customerId]);
  return { customer_id: customerId, linked: r.rowCount ?? 0 };
}

// ---- templates ----

export async function listTemplates(onlyApproved = false) {
  return query(`SELECT * FROM crm_message_template ${onlyApproved ? 'WHERE status = 2' : ''} ORDER BY name, language`);
}

// סנכרון תבניות: pulls the templates from Meta (they are created in Meta's own screens).
export async function syncTemplates() {
  const conn = await activeConnection();
  if (!conn.wabaId) throw badRequest('no_waba', 'חסר מזהה החשבון העסקי');
  const remote = await fetchTemplates(conn.token, conn.wabaId);
  const CAT: Record<string, number> = { MARKETING: 1, UTILITY: 2, AUTHENTICATION: 3 };
  const ST: Record<string, number> = { APPROVED: 2, REJECTED: 3 };
  await tx(async (db) => {
    for (const t of remote) {
      const comps: any[] = t.components ?? [];
      const body = comps.find((c) => c.type === 'BODY')?.text ?? null;
      const buttons = comps.find((c) => c.type === 'BUTTONS')?.buttons ?? null;
      const vars = new Set(String(body ?? '').match(/\{\{\d+\}\}/g) ?? []).size;
      await db.query(
        `INSERT INTO crm_message_template (name, language, category, body, variable_count, buttons, status, external_id, synced_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
         ON CONFLICT (name, language) DO UPDATE SET category = EXCLUDED.category, body = EXCLUDED.body,
           variable_count = EXCLUDED.variable_count, buttons = EXCLUDED.buttons, status = EXCLUDED.status,
           external_id = EXCLUDED.external_id, synced_at = now()`,
        [t.name, t.language, CAT[t.category] ?? null, body, vars, buttons ? JSON.stringify(buttons) : null, ST[t.status] ?? 1, t.id ?? null],
      );
    }
  });
  return listTemplates();
}

// GET verification of the webhook URL by Meta.
export async function verifyWebhook(mode: unknown, token: unknown, challenge: unknown): Promise<string | null> {
  const i = await getIntegration();
  if (mode === 'subscribe' && i?.webhook_verify_token && token === i.webhook_verify_token) return String(challenge ?? '');
  return null;
}
