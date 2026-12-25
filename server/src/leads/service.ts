// Leads process (8): receive a lead (from the site, Google or Meta), list, link to a customer.
import crypto from 'node:crypto';
import { one, query } from '../db.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { normalizePhone } from '../phone.js';
import { cleanCustomerField, createCustomer, getCustomer, type CustomerField } from '../customers/service.js';
import { customerByPhone } from '../customers/by-phone.js';
import { emit } from '../hooks.js';
import { activeConnection, getIntegration, INTEGRATION } from '../integrations/service.js';
import { fetchLead } from '../whatsapp/meta.js';

export const FORM = { SITE: 1, GOOGLE: 2, META: 3 } as const;
export const LEAD_SOURCE = { GOOGLE_PAID: 1, META_PAID: 2, OTHER: 3 } as const;

export interface Lead {
  id: number;
  form_type: number;
  source: number;
  campaign: string | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  message: string | null;
  customer_id: number | null;
  external_id: string | null;
  created_at: string;
}

export interface LeadInput {
  form_type: number;
  source: number;
  campaign?: string | null;
  name?: string | null;
  phone?: string | null;
  email?: string | null;
  message?: string | null;
  external_id?: string | null;
}

const text = (v: unknown): string | null => String(v ?? '').trim() || null;

// קליטת פנייה: saves the lead, finds the customer by phone (the newest one if several) and fires trigger 7.
// Never creates a customer by itself. Returns null when this external_id was already received.
export async function receiveLead(input: LeadInput): Promise<Lead | null> {
  if (![1, 2, 3].includes(input.form_type)) throw badRequest('invalid_lead', 'סוג טופס לא תקין');
  if (![1, 2, 3].includes(input.source)) throw badRequest('invalid_lead', 'מקור לא תקין');
  const phone = normalizePhone(String(input.phone ?? '')) || null;
  const customerId = phone ? (await customerByPhone(phone)).id : null;
  const lead = await one<Lead>(
    `INSERT INTO crm_lead (form_type, source, campaign, name, phone, email, message, customer_id, external_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (external_id) DO NOTHING RETURNING *`,
    [input.form_type, input.source, text(input.campaign), text(input.name), phone, text(input.email), text(input.message), customerId, text(input.external_id)],
  );
  if (!lead) return null;
  await emit({ type: 'lead.received', leadId: lead.id, customerId, formType: lead.form_type, source: lead.source });
  return lead;
}

// The site's form. sourceKey is what the site already works out for each visitor (google_ads / meta_ads / ...).
export async function receiveSiteLead(b: Record<string, unknown>): Promise<Lead | null> {
  if (!text(b.name) && !text(b.phone) && !text(b.email)) throw badRequest('invalid_lead', 'פנייה ריקה');
  const key = String(b.source_key ?? '');
  const source = key === 'google_ads' ? LEAD_SOURCE.GOOGLE_PAID : key === 'meta_ads' ? LEAD_SOURCE.META_PAID : LEAD_SOURCE.OTHER;
  return receiveLead({
    form_type: FORM.SITE,
    source,
    campaign: text(b.campaign),
    name: text(b.name),
    phone: text(b.phone),
    email: text(b.email),
    message: text(b.message),
  });
}

function sameSecret(a: string, b: string): boolean {
  const h = (s: string) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

// What the form asked, by field name: the known fields go to their columns, everything else to the message.
function splitFields(fields: { key: string; label: string; value: string }[]) {
  const get = (...keys: string[]) => fields.find((f) => keys.includes(f.key) && f.value)?.value ?? '';
  const known = ['full_name', 'first_name', 'last_name', 'phone_number', 'phone', 'email'];
  return {
    name: get('full_name') || `${get('first_name')} ${get('last_name')}`.trim(),
    phone: get('phone_number', 'phone'),
    email: get('email'),
    message: fields
      .filter((f) => !known.includes(f.key) && f.value)
      .map((f) => `${f.label}: ${f.value}`)
      .join('\n'),
  };
}

// קליטה מגוגל: Google Ads calls this for every form filled inside an ad, with the key typed there.
// A lead that Google marks as a test is accepted but not saved.
export async function receiveGoogleLead(b: any): Promise<Lead | null> {
  const i = await getIntegration(INTEGRATION.GOOGLE_LEADS);
  if (!i?.is_active || !i.webhook_verify_token || !sameSecret(String(b?.google_key ?? ''), i.webhook_verify_token)) {
    throw new AppError(401, 'bad_key', 'מפתח שגוי');
  }
  if (b.is_test === true) return null;
  if (!b.lead_id) throw badRequest('invalid_lead', 'חסר מזהה פנייה');
  const columns: any[] = Array.isArray(b.user_column_data) ? b.user_column_data : [];
  return receiveLead({
    form_type: FORM.GOOGLE,
    source: LEAD_SOURCE.GOOGLE_PAID,
    campaign: text(b.campaign_id),
    ...splitFields(
      columns.map((c) => ({
        key: String(c?.column_id ?? '').toLowerCase(),
        label: String(c?.column_name || c?.column_id || ''),
        value: String(c?.string_value ?? '').trim(),
      })),
    ),
    external_id: `google:${b.lead_id}`,
  });
}

// קליטה ממטא: the webhook brings only the lead's id; its details are fetched from Meta
// with the token of the Facebook connection.
export async function receiveMetaLead(leadgenId: string): Promise<Lead | null> {
  const externalId = `meta:${leadgenId}`;
  if (await one('SELECT 1 FROM crm_lead WHERE external_id = $1', [externalId])) return null;
  const { token } = await activeConnection(INTEGRATION.FACEBOOK);
  const d = await fetchLead(token, leadgenId);
  const fields: any[] = Array.isArray(d.field_data) ? d.field_data : [];
  return receiveLead({
    form_type: FORM.META,
    source: LEAD_SOURCE.META_PAID,
    campaign: text(d.campaign_name ?? d.campaign_id),
    ...splitFields(
      fields.map((f) => ({
        key: String(f?.name ?? '').toLowerCase(),
        label: String(f?.name ?? '').replace(/_/g, ' '),
        value: (Array.isArray(f?.values) ? f.values : []).map(String).join(', ').trim(),
      })),
    ),
    external_id: externalId,
  });
}

export async function getLead(id: number): Promise<Lead> {
  const l = await one<Lead>('SELECT * FROM crm_lead WHERE id = $1', [id]);
  if (!l) throw notFound('פנייה');
  return l;
}

// פניות: the newest first.
export async function listLeads(filter: { form_type?: number; source?: number; unassigned?: boolean; customer_id?: number }, limit = 500) {
  const params: unknown[] = [];
  const where: string[] = [];
  const add = (field: string, v: number) => {
    params.push(v);
    where.push(`l.${field} = $${params.length}`);
  };
  if (filter.form_type) add('form_type', filter.form_type);
  if (filter.source) add('source', filter.source);
  if (filter.customer_id) add('customer_id', filter.customer_id);
  if (filter.unassigned) where.push('l.customer_id IS NULL');
  params.push(limit);
  return query<Lead & { customer_name: string | null }>(
    `SELECT l.*, c.first_name || ' ' || c.last_name AS customer_name
     FROM crm_lead l LEFT JOIN crm_customer c ON c.id = l.customer_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY l.created_at DESC, l.id DESC LIMIT $${params.length}`,
    params,
  );
}

// The lead's phone / email if a customer may have it (a form can hold anything), else nothing.
function usable(field: CustomerField, value: string | null): unknown {
  try {
    return value ? cleanCustomerField(field, value) : null;
  } catch {
    return null;
  }
}

// שיוך פנייה ללקוח: to an existing customer, or a new one with the name, phone and email of the lead.
export async function linkLead(id: number, input: { customer_id?: unknown; customer?: Record<string, unknown> }) {
  const lead = await getLead(id);
  let customerId: number;
  if (input.customer_id) customerId = (await getCustomer(Number(input.customer_id))).id;
  else if (input.customer) {
    customerId = (
      await createCustomer({ phone: usable('phone', lead.phone), email: usable('email', lead.email), ...input.customer })
    ).id;
  } else throw badRequest('required', 'חסר לקוח');
  await query('UPDATE crm_lead SET customer_id = $2 WHERE id = $1', [id, customerId]);
  return { ...lead, customer_id: customerId };
}
