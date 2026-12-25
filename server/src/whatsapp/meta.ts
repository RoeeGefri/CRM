// Calls to Meta's official Graph API: WhatsApp Cloud API, Instagram and Facebook messages, lead forms.
import crypto from 'node:crypto';
import { config } from '../config.js';

export const GRAPH = () => `https://graph.facebook.com/${config.metaApiVersion}`;

// Tests replace this.
export let metaFetch: typeof fetch = (...args) => fetch(...args);
export function setMetaFetch(fn: typeof fetch) {
  metaFetch = fn;
}

export class MetaError extends Error {}

async function call(token: string, method: string, path: string, body?: unknown): Promise<any> {
  const res = await metaFetch(`${GRAPH()}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new MetaError(data?.error?.message ?? `Meta החזיר ${res.status}`);
  return data;
}

// Sends a message. Returns Meta's message id.
export async function sendToMeta(token: string, phoneNumberId: string, payload: Record<string, unknown>): Promise<string> {
  const data = await call(token, 'POST', `${phoneNumberId}/messages`, { messaging_product: 'whatsapp', ...payload });
  const id = data?.messages?.[0]?.id;
  if (!id) throw new MetaError('Meta לא החזיר מזהה הודעה');
  return id;
}

// Instagram / Facebook: a text to a sender id, with the page's token. Returns Meta's message id.
export async function sendChatToMeta(token: string, recipientId: string, text: string, isFacebook: boolean): Promise<string> {
  const data = await call(token, 'POST', 'me/messages', {
    recipient: { id: recipientId },
    ...(isFacebook ? { messaging_type: 'RESPONSE' } : {}),
    message: { text },
  });
  if (!data?.message_id) throw new MetaError('Meta לא החזיר מזהה הודעה');
  return data.message_id;
}

// The name of someone who wrote to us on Instagram / Facebook (their messages carry only an id).
export async function fetchProfileName(token: string, senderId: string, isInstagram: boolean): Promise<string | null> {
  const d = await call(token, 'GET', `${encodeURIComponent(senderId)}?fields=${isInstagram ? 'name,username' : 'first_name,last_name'}`);
  return (isInstagram ? d.name || d.username : `${d.first_name ?? ''} ${d.last_name ?? ''}`.trim()) || null;
}

// The details of a lead from an ad form. The campaign needs an extra permission on the ad account,
// so if Meta refuses it the lead is fetched without it.
export async function fetchLead(token: string, leadgenId: string): Promise<any> {
  const id = encodeURIComponent(leadgenId);
  try {
    return await call(token, 'GET', `${id}?fields=field_data,campaign_id,campaign_name`);
  } catch (e) {
    if (!(e instanceof MetaError)) throw e;
    return call(token, 'GET', `${id}?fields=field_data`);
  }
}

export async function fetchTemplates(token: string, wabaId: string): Promise<any[]> {
  const out: any[] = [];
  let path = `${wabaId}/message_templates?limit=100`;
  for (let i = 0; i < 20 && path; i++) {
    const data = await call(token, 'GET', path);
    out.push(...(data.data ?? []));
    const next: string | undefined = data.paging?.next;
    path = next ? next.replace(`${GRAPH()}/`, '') : '';
  }
  return out;
}

// Webhook signature: X-Hub-Signature-256 = sha256 HMAC of the raw body with the app secret.
export function validSignature(rawBody: Buffer, header: string | undefined): boolean {
  if (!config.metaAppSecret) return !config.isProduction; // no secret configured: accepted only outside production
  if (!header?.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', config.metaAppSecret).update(rawBody).digest('hex');
  const got = header.slice(7);
  return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

// access_token is stored encrypted (AES-256-GCM). The key comes from ENCRYPTION_KEY.
function key(): Buffer {
  return crypto.createHash('sha256').update(config.encryptionKey).digest();
}
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${enc.toString('base64')}`;
}
export function decrypt(stored: string): string {
  const [v, iv, tag, data] = stored.split(':');
  if (v !== 'v1') throw new Error('bad token format');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
  d.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
}
