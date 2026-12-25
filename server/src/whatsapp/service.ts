// Messages process (6), for WhatsApp, Instagram and Facebook: webhook, inbound, status updates, 24h window, send,
// inbox, conversation, link a conversation to a customer, template sync. Meta's official APIs, directly.
import { one, query, pool, tx, type Db } from '../db.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { normalizePhone } from '../phone.js';
import { createCustomer, getCustomer } from '../customers/service.js';
import { customerByPhone } from '../customers/by-phone.js';
import { emit } from '../hooks.js';
import { activeConnection, INTEGRATION } from '../integrations/service.js';
import { receiveMetaLead } from '../leads/service.js';
import { fetchProfileName, fetchTemplates, sendChatToMeta, sendToMeta } from './meta.js';

export const KIND = { TEXT: 1, TEMPLATE: 2, BUTTONS: 3, MEDIA: 4, LOCATION: 5, BUTTON_PRESS: 6 } as const;
export const STATUS = { QUEUED: 1, SENT: 2, DELIVERED: 3, READ: 4, FAILED: 5, RECEIVED: 6 } as const;
export const CHANNEL = { WHATSAPP: 1, INSTAGRAM: 2, FACEBOOK: 3 } as const;
export const CHANNEL_NAME: Record<number, string> = { 1: 'וואטסאפ', 2: 'אינסטגרם', 3: 'פייסבוק' };
const WINDOW_MS = 24 * 60 * 60 * 1000;

export interface Message {
  id: number;
  customer_id: number | null;
  event_id: number | null;
  channel: number;
  direction: number;
  phone: string | null; // WhatsApp only
  sender_id: string | null; // Instagram and Facebook only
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

// ---- who is on the other side ----

// A conversation is with a customer, or (while unassigned) with a phone on WhatsApp / a sender id on the others.
export interface Contact {
  channel?: number;
  customer_id?: number | null;
  phone?: string | null;
  sender_id?: string | null;
}

// The customer field that holds the sender id of a channel.
const idField = (channel: number) => (channel === CHANNEL.INSTAGRAM ? 'instagram_id' : 'facebook_id');

function checkChannel(v: unknown): number {
  const channel = Number(v ?? CHANNEL.WHATSAPP);
  if (!CHANNEL_NAME[channel]) throw badRequest('invalid_channel', 'ערוץ לא תקין');
  return channel;
}

async function customerBySender(channel: number, senderId: string): Promise<number | null> {
  return (await one<{ id: number }>(`SELECT id FROM crm_customer WHERE ${idField(channel)} = $1`, [senderId]))?.id ?? null;
}

// ---- 24 hour window ----

// האם החלון פתוח: less than 24 hours since the last inbound message, in each channel separately.
export async function windowStatus(target: Contact): Promise<{ open: boolean; until: string | null }> {
  const [field, value] = target.customer_id
    ? ['customer_id', target.customer_id]
    : target.sender_id
      ? ['sender_id', target.sender_id]
      : ['phone', target.phone];
  const last = await one<{ t: Date }>(
    `SELECT max(created_at) AS t FROM crm_message WHERE ${field} = $1 AND channel = $2 AND direction = 1`,
    [value, target.channel ?? CHANNEL.WHATSAPP],
  );
  if (!last?.t) return { open: false, until: null };
  const until = new Date(new Date(last.t).getTime() + WINDOW_MS);
  return { open: until.getTime() > Date.now(), until: until.toISOString() };
}

// ---- send ----

export interface SendInput {
  channel?: number; // WhatsApp when empty
  customer_id?: number | null;
  phone?: string | null;
  sender_id?: string | null;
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
  if (checkChannel(input.channel) !== CHANNEL.WHATSAPP) return sendChat(input);
  let customerId = input.customer_id ?? null;
  let phone = input.phone ? normalizePhone(input.phone) : null;
  if (customerId) {
    const c = await getCustomer(customerId);
    phone ??= c.phone;
  } else if (phone) {
    customerId = (await customerByPhone(phone)).id;
  }
  if (!phone) throw badRequest('no_phone', 'אין מספר טלפון');
  const conn = await activeConnection(INTEGRATION.WHATSAPP);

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
  return deliver(msg, () => sendToMeta(conn.token, conn.phone_number_id!, payload));
}

// Instagram and Facebook: a text, only inside the 24h window (there are no templates there).
async function sendChat(input: SendInput): Promise<Message> {
  const channel = input.channel!;
  let customerId = input.customer_id ?? null;
  let senderId = input.sender_id ?? null;
  if (customerId) senderId = (await getCustomer(customerId))[idField(channel)];
  else if (senderId) customerId = await customerBySender(channel, senderId);
  if (!senderId) throw badRequest('no_sender', `אין שיחת ${CHANNEL_NAME[channel]} עם הלקוח`);
  if (input.kind !== 'text') throw badRequest('invalid_kind', `ב${CHANNEL_NAME[channel]} אפשר לשלוח רק טקסט`);
  if (!input.text?.trim()) throw badRequest('required', 'חסר טקסט');
  const conn = await activeConnection(channel);
  if (!(await windowStatus({ channel, sender_id: senderId })).open) {
    throw badRequest('window_closed', `עברו 24 שעות מההודעה האחרונה של הלקוח, ולכן אי אפשר לשלוח ב${CHANNEL_NAME[channel]}`);
  }
  const text = input.text;
  const msg = (await one<Message>(
    `INSERT INTO crm_message (customer_id, event_id, channel, direction, sender_id, kind, body, status, sent_by_user_id, run_step_id)
     VALUES ($1, $2, $3, 2, $4, $5, $6, 1, $7, $8) RETURNING *`,
    [customerId, input.event_id ?? null, channel, senderId, KIND.TEXT, text, input.sent_by_user_id ?? null, input.run_step_id ?? null],
  ))!;
  return deliver(msg, () => sendChatToMeta(conn.token, senderId, text, channel === CHANNEL.FACEBOOK));
}

// Hands a saved message to Meta: "sent" with Meta's id, or "failed" with the reason.
async function deliver(msg: Message, send: () => Promise<string>): Promise<Message> {
  try {
    const externalId = await send();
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

// Leads from Meta's ad forms, in the same webhook. These are handled before Meta gets its answer:
// the webhook brings only an id, so if the details can't be fetched the caller answers 500 and Meta tries again.
export const hasLeads = (body: any): boolean =>
  (body?.entry ?? []).some((e: any) => (e?.changes ?? []).some((c: any) => c?.field === 'leadgen'));

export async function processLeads(body: any): Promise<void> {
  for (const entry of body?.entry ?? []) {
    for (const change of entry?.changes ?? []) {
      const id = change?.field === 'leadgen' ? change.value?.leadgen_id : null;
      if (id) await receiveMetaLead(String(id));
    }
  }
}

// קליטת webhook: called after the signature was checked and Meta got its 200.
export async function processWebhook(body: any): Promise<void> {
  const chat = body?.object === 'instagram' ? CHANNEL.INSTAGRAM : body?.object === 'page' ? CHANNEL.FACEBOOK : null;
  for (const entry of body?.entry ?? []) {
    for (const e of chat ? entry?.messaging ?? [] : []) {
      try {
        await receiveChatEvent(chat!, e);
      } catch (err) {
        console.error('chat webhook', err);
      }
    }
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

// קליטת הודעה נכנסת from WhatsApp. The customer is found by the phone.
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
  await emit({ type: 'message.received', messageId: msg.id, customerId, channel: CHANNEL.WHATSAPP, isNewContact: customerId === null });
  return msg;
}

// One event of an Instagram or Facebook conversation: a message, a pressed button, delivered or read.
async function receiveChatEvent(channel: number, e: any): Promise<void> {
  const sender = e?.sender?.id;
  if (e?.message || e?.postback) {
    if (e.message?.is_deleted) return;
    if (e.message?.is_echo) await receiveChatEcho(channel, e);
    else await receiveChatMessage(channel, e);
  } else if (e?.delivery) {
    for (const mid of e.delivery.mids ?? []) await updateStatus(mid, 'delivered', null);
  } else if (e?.read) {
    // Instagram names the message; Facebook gives a time, and everything until then was read
    if (e.read.mid) await updateStatus(e.read.mid, 'read', null);
    else if (e.read.watermark && sender) {
      const read = await query<{ external_id: string }>(
        `SELECT external_id FROM crm_message WHERE channel = $1 AND sender_id = $2 AND direction = 2
           AND status IN (2, 3) AND external_id IS NOT NULL AND created_at <= $3`,
        [channel, sender, new Date(Number(e.read.watermark))],
      );
      for (const m of read) await updateStatus(m.external_id, 'read', null);
    }
  }
}

// What an Instagram / Facebook message carries (shared by inbound messages and echoes).
function chatContent(e: any): { kind: number; body: string; mediaUrl: string | null; button: string | null } {
  const m = e.message ?? {};
  if (e.postback || m.quick_reply) {
    const button = e.postback?.payload ?? m.quick_reply?.payload ?? e.postback?.title ?? null;
    return { kind: KIND.BUTTON_PRESS, body: e.postback?.title ?? m.text ?? button ?? '', mediaUrl: null, button };
  }
  if (m.attachments?.length) {
    const a = m.attachments[0];
    return { kind: KIND.MEDIA, body: m.text ?? `[${a?.type ?? 'attachment'}]`, mediaUrl: a?.payload?.url ?? null, button: null };
  }
  return { kind: KIND.TEXT, body: m.text ?? '[הודעה שלא נתמכת]', mediaUrl: null, button: null };
}

// קליטת הודעה נכנסת from Instagram or Facebook. The customer is found by the sender id.
// name = the sender's name when it is already known; otherwise Meta is asked for it once.
export async function receiveChatMessage(channel: number, e: any, name: string | null = null): Promise<Message | null> {
  const senderId = e?.sender?.id ? String(e.sender.id) : '';
  const mid = e?.message?.mid ?? e?.postback?.mid;
  if (!senderId || !mid) return null;
  const m = e.message ?? {};
  const { kind, body, mediaUrl, button } = chatContent(e);
  const customerId = await customerBySender(channel, senderId);
  const replyTo = m.reply_to?.mid
    ? (await one<{ id: number }>('SELECT id FROM crm_message WHERE external_id = $1', [m.reply_to.mid]))?.id ?? null
    : null;
  const known =
    name?.trim() ||
    (
      await one<{ contact_name: string }>(
        `SELECT contact_name FROM crm_message WHERE channel = $1 AND sender_id = $2 AND contact_name IS NOT NULL
         ORDER BY created_at DESC LIMIT 1`,
        [channel, senderId],
      )
    )?.contact_name ||
    null;
  const ts = e.timestamp ? new Date(Number(e.timestamp)) : new Date();
  let msg = await one<Message>(
    `INSERT INTO crm_message (customer_id, channel, direction, sender_id, kind, body, media_url, button_payload, reply_to_message_id, external_id, status, created_at, status_at, contact_name)
     VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, 6, $10, $10, $11)
     ON CONFLICT (external_id) DO NOTHING RETURNING *`,
    [customerId, channel, senderId, kind, body, mediaUrl, button, replyTo, mid, ts, known],
  );
  if (!msg) return null; // duplicate delivery from Meta
  if (!known) {
    // the message is already safe; a missing name never stops it
    const fetched = await activeConnection(channel)
      .then((c) => fetchProfileName(c.token, senderId, channel === CHANNEL.INSTAGRAM))
      .catch(() => null);
    if (fetched) msg = (await one<Message>('UPDATE crm_message SET contact_name = $2 WHERE id = $1 RETURNING *', [msg.id, fetched]))!;
  }
  for (const l of inboundListeners) await l(msg);
  await emit({ type: 'message.received', messageId: msg.id, customerId, channel, isNewContact: customerId === null });
  return msg;
}

// קליטת הודעה שנשלחה מהאפליקציה: an answer someone wrote in the Instagram / Facebook app itself. Meta sends a
// copy of it, saved like the WhatsApp one below: outgoing, no sender and no run step, starts nothing, opens no window.
export async function receiveChatEcho(channel: number, e: any): Promise<Message | null> {
  const mid = e?.message?.mid;
  const to = e?.recipient?.id ? String(e.recipient.id) : ''; // in an echo the customer is the recipient
  if (!mid || !to) return null;
  if (await one('SELECT 1 FROM crm_message WHERE external_id = $1', [mid])) return null;
  const { kind, body, mediaUrl } = chatContent(e);
  // Meta also copies what we send from here, sometimes before its answer to the sending itself arrives.
  // Then the message is already saved and only waits for its id.
  const own = await one<Message>(
    `UPDATE crm_message SET external_id = $4, status = 2, status_at = now()
     WHERE id = (SELECT id FROM crm_message WHERE channel = $1 AND sender_id = $2 AND direction = 2 AND status = 1
                   AND external_id IS NULL AND body = $3 AND created_at > now() - interval '5 minutes' ORDER BY id LIMIT 1)
     RETURNING *`,
    [channel, to, body, mid],
  );
  if (own) return null;
  const ts = e.timestamp ? new Date(Number(e.timestamp)) : new Date();
  const msg = await one<Message>(
    `INSERT INTO crm_message (customer_id, channel, direction, sender_id, kind, body, media_url, external_id, status, created_at, status_at)
     VALUES ($1, $2, 2, $3, $4, $5, $6, $7, 2, $8, $8) ON CONFLICT (external_id) DO NOTHING RETURNING *`,
    [await customerBySender(channel, to), channel, to, kind, body, mediaUrl, mid, ts],
  );
  return msg ?? null;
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

// תיבת שיחות: one row per customer (or per phone / sender for unassigned), the last message first.
export async function inbox(filter: { kind?: string; customer_id?: number; channel?: number }) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filter.kind === 'unassigned') where.push('m.customer_id IS NULL');
  else if (filter.customer_id) {
    params.push(filter.customer_id);
    where.push(`m.customer_id = $${params.length}`);
  }
  if (filter.channel) {
    params.push(checkChannel(filter.channel));
    where.push(`m.channel = $${params.length}`);
  }
  const key = "COALESCE(m.customer_id::text, 'p' || m.phone, 's' || m.channel || ':' || m.sender_id)";
  const rows = await query<any>(
    `SELECT DISTINCT ON (${key})
            m.customer_id, m.channel, m.phone, m.sender_id, m.body AS last_body, m.kind AS last_kind,
            m.direction AS last_direction, m.created_at AS last_at, c.first_name || ' ' || c.last_name AS customer_name,
            CASE WHEN m.customer_id IS NULL THEN (
              SELECT x.contact_name FROM crm_message x
              WHERE x.channel = m.channel AND (x.phone = m.phone OR x.sender_id = m.sender_id) AND x.contact_name IS NOT NULL
              ORDER BY x.created_at DESC LIMIT 1) END AS contact_name
     FROM crm_message m LEFT JOIN crm_customer c ON c.id = m.customer_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY ${key}, m.created_at DESC, m.id DESC`,
    params,
  );
  return rows.sort((a, b) => new Date(b.last_at).getTime() - new Date(a.last_at).getTime());
}

// שיחה: all messages with a customer (every channel), or with an unassigned phone / sender, oldest first.
// channels = where an answer can be sent, each with its own 24h window.
export async function conversation(target: Contact) {
  let messages: Message[];
  let warning: string | null = null;
  let contacts: (Contact & { channel: number })[];
  if (target.customer_id) {
    const c = await getCustomer(target.customer_id);
    messages = await query<Message>('SELECT * FROM crm_message WHERE customer_id = $1 ORDER BY created_at, id', [c.id]);
    for (const p of new Set(messages.map((m) => m.phone))) {
      if (p && (await customerByPhone(p)).several) warning = 'כמה לקוחות עם אותו טלפון. ההודעות משויכות ללקוח האחרון שנוצר.';
    }
    contacts = [
      ...(c.phone ? [CHANNEL.WHATSAPP] : []),
      ...(c.instagram_id ? [CHANNEL.INSTAGRAM] : []),
      ...(c.facebook_id ? [CHANNEL.FACEBOOK] : []),
    ].map((channel) => ({ channel, customer_id: c.id }));
  } else if (target.sender_id) {
    const channel = checkChannel(target.channel);
    messages = await query<Message>(
      'SELECT * FROM crm_message WHERE channel = $1 AND sender_id = $2 AND customer_id IS NULL ORDER BY created_at, id',
      [channel, target.sender_id],
    );
    contacts = [{ channel, sender_id: target.sender_id }];
  } else if (target.phone) {
    const phone = normalizePhone(target.phone);
    messages = await query<Message>('SELECT * FROM crm_message WHERE phone = $1 AND customer_id IS NULL ORDER BY created_at, id', [phone]);
    contacts = [{ channel: CHANNEL.WHATSAPP, phone }];
  } else throw badRequest('required', 'חסר לקוח, טלפון או שולח');
  const channels = await Promise.all(contacts.map(async (c) => ({ channel: c.channel, ...(await windowStatus(c)) })));
  return { messages, channels, warning };
}

// שיוך שיחה ללקוח: all unassigned messages from the phone / sender go to an existing or a new customer.
// The customer keeps the phone (if they had none) or the sender id, so the next messages find them.
export async function linkConversation(contact: Contact, input: { customer_id?: number; customer?: Record<string, unknown> }) {
  if (contact.sender_id) return linkSender(checkChannel(contact.channel), contact.sender_id, input);
  const phone = normalizePhone(contact.phone ?? '');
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

async function linkSender(channel: number, senderId: string, input: { customer_id?: number; customer?: Record<string, unknown> }) {
  if (channel === CHANNEL.WHATSAPP) throw badRequest('invalid_channel', 'ערוץ לא תקין');
  const field = idField(channel);
  let customerId: number;
  if (input.customer_id) {
    const c = await getCustomer(Number(input.customer_id));
    customerId = c.id;
    // answers go to the saved id, so a second account on the same customer would mix two people's conversations
    if (c[field] && c[field] !== senderId) throw new AppError(409, 'other_sender', `ללקוח כבר משויך חשבון ${CHANNEL_NAME[channel]} אחר`);
  } else if (input.customer) {
    customerId = (await createCustomer(input.customer)).id;
  } else throw badRequest('required', 'חסר לקוח');
  await pool.query(`UPDATE crm_customer SET ${field} = $2, updated_at = now() WHERE id = $1 AND ${field} IS NULL`, [customerId, senderId]);
  const r = await pool.query('UPDATE crm_message SET customer_id = $3 WHERE channel = $1 AND sender_id = $2 AND customer_id IS NULL', [
    channel,
    senderId,
    customerId,
  ]);
  return { customer_id: customerId, linked: r.rowCount ?? 0 };
}

// ---- templates ----

export async function listTemplates(onlyApproved = false) {
  return query(`SELECT * FROM crm_message_template ${onlyApproved ? 'WHERE status = 2' : ''} ORDER BY name, language`);
}

// סנכרון תבניות: pulls the templates from Meta (they are created in Meta's own screens).
export async function syncTemplates() {
  const conn = await activeConnection(INTEGRATION.WHATSAPP);
  if (!conn.business_account_id) throw badRequest('no_waba', 'חסר מזהה החשבון העסקי');
  const remote = await fetchTemplates(conn.token, conn.business_account_id);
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
  if (mode !== 'subscribe' || typeof token !== 'string' || !token) return null;
  // one address for WhatsApp, Instagram and Facebook; each connection has its own verify token
  const ok = await one('SELECT 1 FROM crm_integration WHERE kind IN (1, 2, 3) AND webhook_verify_token = $1', [token]);
  return ok ? String(challenge ?? '') : null;
}
