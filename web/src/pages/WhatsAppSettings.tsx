import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { ErrorBox, Field, PageHead } from '../components/ui';
import { fmtDateTime, fmtPhone } from '../format';

interface Integration {
  is_active: boolean;
  phone_number: string | null;
  phone_number_id: string | null;
  business_account_id: string | null;
  webhook_verify_token: string | null;
  has_access_token: boolean;
}
interface Template {
  id: number;
  name: string;
  language: string;
  category: number | null;
  body: string | null;
  variable_count: number;
  status: number;
  synced_at: string | null;
}

const CATEGORY: Record<number, string> = { 1: 'שיווק', 2: 'עדכון', 3: 'אימות' };
const TSTATUS: Record<number, [string, string]> = { 1: ['ממתינה', 'orange'], 2: ['מאושרת', 'green'], 3: ['נדחתה', 'red'] };

// Admin: the connection to Meta (crm_integration) and the templates.
export default function WhatsAppSettings() {
  const [form, setForm] = useState({ is_active: false, phone_number: '', phone_number_id: '', business_account_id: '', webhook_verify_token: '', access_token: '' });
  const [hasToken, setHasToken] = useState(false);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    api.get<Integration | null>('/whatsapp/integration').then((i) => {
      if (!i) return;
      setForm({
        is_active: i.is_active,
        phone_number: i.phone_number ? fmtPhone(i.phone_number) : '',
        phone_number_id: i.phone_number_id ?? '',
        business_account_id: i.business_account_id ?? '',
        webhook_verify_token: i.webhook_verify_token ?? '',
        access_token: '',
      });
      setHasToken(i.has_access_token);
    }, setError);
    api.get<Template[]>('/whatsapp/templates').then(setTemplates, setError);
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const body: Record<string, unknown> = { ...form };
      if (!form.access_token) delete body.access_token;
      const i = await api.put<Integration>('/whatsapp/integration', body);
      setHasToken(i.has_access_token);
      setForm({ ...form, access_token: '' });
      setMsg('נשמר');
    } catch (err) {
      setError(err);
    }
  }

  const set = (k: string, v: unknown) => setForm({ ...form, [k]: v });
  const webhookUrl = `${location.origin}/api/whatsapp/webhook`;

  return (
    <div>
      <div className="small">
        <Link to="/whatsapp">וואטסאפ</Link> /
      </div>
      <PageHead title="חיבור וואטסאפ ותבניות" />
      <ErrorBox error={error} />
      <div className="cards">
        <form className="card form" onSubmit={save}>
          <h3>חיבור ל-Meta (WhatsApp Cloud API)</h3>
          <Field label="מספר הטלפון של העסק">
            <input dir="ltr" value={form.phone_number} onChange={(e) => set('phone_number', e.target.value)} />
          </Field>
          <Field label="Phone number ID">
            <input dir="ltr" value={form.phone_number_id} onChange={(e) => set('phone_number_id', e.target.value)} />
          </Field>
          <Field label="WhatsApp Business Account ID">
            <input dir="ltr" value={form.business_account_id} onChange={(e) => set('business_account_id', e.target.value)} />
          </Field>
          <Field label={`Access token ${hasToken ? '(שמור. השאירו ריק כדי לא לשנות)' : ''}`}>
            <input dir="ltr" type="password" value={form.access_token} onChange={(e) => set('access_token', e.target.value)} />
          </Field>
          <Field label="Webhook verify token (כל מחרוזת, אותה מזינים ב-Meta)">
            <input dir="ltr" value={form.webhook_verify_token} onChange={(e) => set('webhook_verify_token', e.target.value)} />
          </Field>
          <label className="check">
            <input type="checkbox" checked={form.is_active} onChange={(e) => set('is_active', e.target.checked)} />
            פעיל
          </label>
          <div className="small muted">
            כתובת ה-webhook להזנה ב-Meta: <code dir="ltr">{webhookUrl}</code>
            <br />
            Meta צריכה כתובת ציבורית ב-https. ב-localhost משתמשים בכלי כמו ngrok. את ה-App Secret שמים ב-.env (META_APP_SECRET).
          </div>
          <div className="form-actions">
            <button type="submit">שמירה</button>
            {msg && <span className="small muted">{msg}</span>}
          </div>
        </form>
        <div className="card">
          <div className="page-head">
            <h3>תבניות</h3>
            <button
              className="secondary"
              onClick={async () => {
                setError(null);
                try {
                  setTemplates(await api.post<Template[]>('/whatsapp/templates/sync'));
                } catch (e) {
                  setError(e);
                }
              }}
            >
              סנכרון מ-Meta
            </button>
          </div>
          <p className="small muted">את התבניות יוצרים ומאשרים בממשק של Meta. רק תבנית מאושרת זמינה לשליחה ובאוטומציה.</p>
          <table className="table">
            <thead>
              <tr>
                <th>שם</th>
                <th>שפה</th>
                <th>קטגוריה</th>
                <th>סטטוס</th>
                <th>משתנים</th>
              </tr>
            </thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.id} title={t.body ?? ''}>
                  <td dir="ltr" style={{ textAlign: 'right' }}>
                    {t.name}
                  </td>
                  <td>{t.language}</td>
                  <td>{t.category ? CATEGORY[t.category] : ''}</td>
                  <td>
                    <span className={`badge ${TSTATUS[t.status][1]}`}>{TSTATUS[t.status][0]}</span>
                  </td>
                  <td>{t.variable_count}</td>
                </tr>
              ))}
              {!templates.length && (
                <tr>
                  <td colSpan={5} className="muted">
                    אין תבניות. סנכרון מושך אותן מ-Meta.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {templates[0]?.synced_at && <div className="small muted">סונכרן: {fmtDateTime(templates[0].synced_at)}</div>}
        </div>
      </div>
    </div>
  );
}
