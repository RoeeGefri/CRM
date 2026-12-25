// Connections to outside services (crm_integration): one row per kind.
import { one, pool, type Db } from '../db.js';
import { AppError, badRequest, notFound } from '../errors.js';
import { normalizePhone } from '../phone.js';
import { decrypt, encrypt } from '../whatsapp/meta.js';

// 1-3 are also the values of crm_message.channel.
export const INTEGRATION = { WHATSAPP: 1, INSTAGRAM: 2, FACEBOOK: 3, GOOGLE_LEADS: 4 } as const;
const NAME: Record<number, string> = { 1: 'וואטסאפ', 2: 'אינסטגרם', 3: 'פייסבוק', 4: 'טפסים של גוגל' };

export interface Integration {
  id: number;
  kind: number;
  is_active: boolean;
  phone_number: string | null;
  phone_number_id: string | null;
  business_account_id: string | null;
  account_id: string | null;
  access_token: string | null;
  webhook_verify_token: string | null;
  created_at: string;
}

export async function getIntegration(kind: number, db: Db = pool): Promise<Integration | undefined> {
  return one<Integration>('SELECT * FROM crm_integration WHERE kind = $1', [kind], db);
}

// For the screen: the access token is never sent back after saving.
export async function getIntegrationPublic(kind: number) {
  if (!NAME[kind]) throw notFound('חיבור');
  const i = await getIntegration(kind);
  if (!i) return null;
  const { access_token, ...rest } = i;
  return { ...rest, has_access_token: !!access_token };
}

export async function saveIntegration(kind: number, input: Record<string, unknown>) {
  if (!NAME[kind]) throw notFound('חיבור');
  const cur = await getIntegration(kind);
  // each kind has its own fields; anything else that was sent is ignored
  const allowed: Record<number, string[]> = {
    1: ['phone_number', 'phone_number_id', 'business_account_id', 'webhook_verify_token'],
    2: ['account_id', 'webhook_verify_token'],
    3: ['account_id', 'webhook_verify_token'],
    4: ['webhook_verify_token'],
  };
  const str = (k: keyof Integration): string | null => {
    if (!allowed[kind].includes(k)) return null;
    return input[k] === undefined ? (cur?.[k] as string | null) ?? null : String(input[k] ?? '').trim() || null;
  };
  const token =
    kind !== INTEGRATION.GOOGLE_LEADS && typeof input.access_token === 'string' && input.access_token.trim()
      ? encrypt(input.access_token.trim())
      : cur?.access_token ?? null;
  const active = input.is_active === undefined ? cur?.is_active ?? false : input.is_active === true;
  const phone = str('phone_number');
  const phoneNumberId = str('phone_number_id');
  const accountId = str('account_id');
  const verify = str('webhook_verify_token');
  if (active) {
    if (kind === INTEGRATION.WHATSAPP && (!phoneNumberId || !token)) {
      throw badRequest('integration_incomplete', 'להפעלה צריך מזהה מספר ואסימון גישה');
    }
    if ((kind === INTEGRATION.INSTAGRAM || kind === INTEGRATION.FACEBOOK) && (!accountId || !token)) {
      throw badRequest('integration_incomplete', 'להפעלה צריך מזהה חשבון ואסימון גישה');
    }
    if (kind === INTEGRATION.GOOGLE_LEADS && !verify) throw badRequest('integration_incomplete', 'להפעלה צריך מפתח סודי');
  }
  await pool.query(
    `INSERT INTO crm_integration (kind, is_active, phone_number, phone_number_id, business_account_id, account_id, access_token, webhook_verify_token)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (kind) DO UPDATE SET is_active = EXCLUDED.is_active, phone_number = EXCLUDED.phone_number,
       phone_number_id = EXCLUDED.phone_number_id, business_account_id = EXCLUDED.business_account_id,
       account_id = EXCLUDED.account_id, access_token = EXCLUDED.access_token, webhook_verify_token = EXCLUDED.webhook_verify_token`,
    [kind, active, phone ? normalizePhone(phone) : null, phoneNumberId, str('business_account_id'), accountId, token, verify],
  );
  return getIntegrationPublic(kind);
}

// An active connection with its token, or an error the user can understand.
export async function activeConnection(kind: number): Promise<Integration & { token: string }> {
  const i = await getIntegration(kind);
  if (!i || !i.is_active || !i.access_token) throw new AppError(400, 'no_connection', `אין חיבור ${NAME[kind]} פעיל`);
  return { ...i, token: decrypt(i.access_token) };
}
