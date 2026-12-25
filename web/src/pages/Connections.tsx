import { useEffect, useState } from 'react';
import { api } from '../api';
import ConnectionForm from '../components/ConnectionForm';
import { ErrorBox, PageHead } from '../components/ui';
import { fmtDateTime } from '../format';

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

// Admin: the connections to outside services (crm_integration) and the WhatsApp templates.
export default function Connections() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [error, setError] = useState<unknown>(null);
  useEffect(() => {
    api.get<Template[]>('/whatsapp/templates').then(setTemplates, setError);
  }, []);
  const apiUrl = `${location.origin}${import.meta.env.BASE_URL.replace(/\/$/, '')}/api`;

  return (
    <div>
      <PageHead title="חיבורים" />
      <ErrorBox error={error} />
      <div className="cards">
        <ConnectionForm
          kind={1}
          title="וואטסאפ"
          token
          fields={[
            { key: 'phone_number', label: 'מספר הטלפון של העסק' },
            { key: 'phone_number_id', label: 'מזהה המספר (Phone number ID)' },
            { key: 'business_account_id', label: 'מזהה החשבון העסקי (WhatsApp Business Account ID)' },
            { key: 'webhook_verify_token', label: 'מחרוזת אימות (Verify token): כל מחרוזת, אותה מזינים גם ב-Meta' },
          ]}
        >
          הכתובת להזנה ב-Meta: <code dir="ltr">{apiUrl}/whatsapp/webhook</code>
          <br />
          צריך כתובת ציבורית ב-https. את ה-App Secret שמים בקובץ ההגדרות של השרת (META_APP_SECRET).
        </ConnectionForm>
        <ConnectionForm
          kind={2}
          title="אינסטגרם"
          token
          fields={[
            { key: 'account_id', label: 'מזהה חשבון האינסטגרם העסקי' },
            { key: 'webhook_verify_token', label: 'מחרוזת אימות (Verify token)' },
          ]}
        >
          אותה כתובת כמו בוואטסאפ. צריך חשבון אינסטגרם עסקי שמחובר לעמוד הפייסבוק, והאסימון הוא של העמוד.
        </ConnectionForm>
        <ConnectionForm
          kind={3}
          title="פייסבוק"
          token
          fields={[
            { key: 'account_id', label: 'מזהה עמוד הפייסבוק' },
            { key: 'webhook_verify_token', label: 'מחרוזת אימות (Verify token)' },
          ]}
        >
          אותה כתובת כמו בוואטסאפ. האסימון של העמוד משמש גם למשיכת פניות מהטפסים של Meta.
        </ConnectionForm>
        <ConnectionForm kind={4} title="טפסים של גוגל" fields={[{ key: 'webhook_verify_token', label: 'המפתח הסודי (Key): כל מחרוזת, אותה מזינים גם בגוגל' }]}>
          הכתובת להזנה בטופס הלידים ב-Google Ads: <code dir="ltr">{apiUrl}/leads/google</code>
        </ConnectionForm>
        <div className="card">
          <div className="page-head">
            <h3>תבניות וואטסאפ</h3>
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
