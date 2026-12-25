import { useEffect, useState } from 'react';
import { api } from '../../api';
import { CUSTOMER_FIELD_OPTIONS, VARIABLES_HINT, type Action } from '../../automationMeta';
import type { Flow, FlowFull, UserOption } from '../../types';
import { Field } from '../ui';

// The params form for one action type (what is saved in crm_automation_action.params).
export default function ActionParams({
  action,
  onChange,
  flow,
  flows,
  flowCache,
  users,
  trigger,
}: {
  action: Action;
  onChange: (p: Record<string, any>) => void;
  flow: FlowFull | null;
  flows: Flow[];
  flowCache: Record<number, FlowFull>;
  users: UserOption[];
  trigger: number; // the automation's trigger type
}) {
  const p = action.params ?? {};
  const set = (k: string, v: unknown) => onChange({ ...p, [k]: v });
  const hint = <div className="small muted">{VARIABLES_HINT}</div>;

  switch (action.action_type) {
    case 1:
      return (
        <>
          <Field label="שדה">
            <select value={p.field} onChange={(e) => set('field', e.target.value)}>
              {CUSTOMER_FIELD_OPTIONS.filter((f) => !['id', 'created_at', 'updated_at'].includes(f.value)).map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="ערך">
            <input value={p.value ?? ''} onChange={(e) => set('value', e.target.value)} />
          </Field>
          {hint}
        </>
      );
    case 2:
      return (
        <Field label="למצב">
          <select value={p.to_state ?? ''} onChange={(e) => set('to_state', Number(e.target.value) || null)}>
            <option value="">בחירה…</option>
            {flow?.states.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      );
    case 3: {
      const f = p.flow ? flowCache[p.flow] : null;
      return (
        <>
          <Field label="סדרה">
            <select value={p.flow ?? ''} onChange={(e) => onChange({ flow: Number(e.target.value) || null, start_state: null })}>
              <option value="">בחירה…</option>
              {flows.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="מצב התחלה">
            <select value={p.start_state ?? ''} onChange={(e) => set('start_state', Number(e.target.value) || null)}>
              <option value="">היחיד בסדרה</option>
              {f?.states
                .filter((s) => s.is_start)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
            </select>
          </Field>
        </>
      );
    }
    case 4:
      return (
        <>
          <Field label="נמען">
            <input dir="ltr" value={p.to ?? ''} onChange={(e) => set('to', e.target.value)} />
          </Field>
          <Field label="נושא">
            <input value={p.subject ?? ''} onChange={(e) => set('subject', e.target.value)} />
          </Field>
          <Field label="תוכן">
            <textarea value={p.body ?? ''} onChange={(e) => set('body', e.target.value)} />
          </Field>
          {hint}
        </>
      );
    case 7:
      return (
        <>
          <Field label="למי">
            <select value={p.user ?? ''} onChange={(e) => set('user', e.target.value === 'owner' ? 'owner' : Number(e.target.value))}>
              <option value="owner">האחראי של האירוע</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="טקסט">
            <textarea value={p.text ?? ''} onChange={(e) => set('text', e.target.value)} />
          </Field>
          {hint}
        </>
      );
    case 8:
      return (
        <>
          <Field label="כתובת">
            <input dir="ltr" value={p.url ?? ''} onChange={(e) => set('url', e.target.value)} />
          </Field>
          <Field label="שיטה">
            <select value={p.method ?? 'POST'} onChange={(e) => set('method', e.target.value)}>
              <option>POST</option>
              <option>GET</option>
            </select>
          </Field>
          <Field label="גוף (JSON, אפשר עם משתנים)">
            <textarea
              dir="ltr"
              defaultValue={p.body === null || p.body === undefined ? '' : JSON.stringify(p.body, null, 2)}
              onBlur={(e) => {
                const t = e.target.value.trim();
                if (!t) return set('body', null);
                try {
                  set('body', JSON.parse(t));
                } catch {
                  set('body', t);
                }
              }}
            />
          </Field>
          <div className="small muted">תשובה שאינה 2xx או חוסר תשובה תוך 10 שניות: הצעד נכשל.</div>
        </>
      );
    case 9:
      return (
        <div className="row">
          <input type="number" min={1} value={p.amount ?? 1} onChange={(e) => set('amount', Number(e.target.value))} style={{ width: 90 }} />
          <select value={p.unit ?? 'days'} onChange={(e) => set('unit', e.target.value)} style={{ width: 'auto' }}>
            <option value="minutes">דקות</option>
            <option value="hours">שעות</option>
            <option value="days">ימים</option>
          </select>
        </div>
      );
    case 11:
      return (
        <>
          <Field label="אופן">
            <select value={p.mode} onChange={(e) => onChange(e.target.value === 'fixed' ? { mode: 'fixed', user: null } : { mode: e.target.value, users: [] })}>
              <option value="fixed">משתמש קבוע</option>
              <option value="round_robin">לפי תור (round robin)</option>
              <option value="least_open">למי שיש הכי מעט אירועים פתוחים</option>
            </select>
          </Field>
          {p.mode === 'fixed' ? (
            <Field label="משתמש">
              <select value={p.user ?? ''} onChange={(e) => set('user', Number(e.target.value) || null)}>
                <option value="">בחירה…</option>
                {users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
              </select>
            </Field>
          ) : (
            <div className="field">
              <span>משתמשים</span>
              {users.map((u) => (
                <label key={u.id} className="check">
                  <input
                    type="checkbox"
                    checked={(p.users ?? []).includes(u.id)}
                    onChange={(e) =>
                      set('users', e.target.checked ? [...(p.users ?? []), u.id] : (p.users ?? []).filter((x: number) => x !== u.id))
                    }
                  />
                  {u.full_name}
                </label>
              ))}
            </div>
          )}
        </>
      );
    case 5:
      return <WhatsAppParams p={p} onChange={onChange} />;
    case 13:
      return (
        <>
          <div className="small muted">מחכה עד כמה זמן לתשובה. ממשיכה בתשובה הראשונה, או בסוף הזמן בלי תשובה.</div>
          <div className="row">
            <input type="number" min={1} value={p.amount ?? 1} onChange={(e) => set('amount', Number(e.target.value))} style={{ width: 90 }} />
            <select value={p.unit ?? 'days'} onChange={(e) => set('unit', e.target.value)} style={{ width: 'auto' }}>
              <option value="minutes">דקות</option>
              <option value="hours">שעות</option>
              <option value="days">ימים</option>
            </select>
          </div>
        </>
      );
    case 14:
      return (
        <>
          <div className="small muted">{trigger === 7 ? 'יוצרת לקוח מהפנייה שהפעילה את הריצה: הטלפון והמייל מהפנייה, והפנייה משויכת אליו.' : 'יוצרת לקוח מההודעה שהפעילה את הריצה: הטלפון מההודעה (באינסטגרם ובפייסבוק: מזהה השולח), וכל ההודעות של השולח משויכות אליו.'} נכשלת אם לריצה כבר יש לקוח (אפשר לשים לפניה תנאי ״יש לקוח״).</div>
          <Field label="שם פרטי">
            <input value={p.first_name ?? ''} onChange={(e) => set('first_name', e.target.value)} placeholder={trigger === 7 ? '{lead.name}' : '{message.name}'} />
          </Field>
          <Field label="שם משפחה">
            <input value={p.last_name ?? ''} onChange={(e) => set('last_name', e.target.value)} placeholder={trigger === 7 ? 'פנייה' : 'שם הערוץ'} />
          </Field>
          {CUSTOMER_FIELD_OPTIONS.filter((f) => !['id', 'created_at', 'updated_at', 'first_name', 'last_name', 'phone'].includes(f.value)).map((f) => (
            <Field key={f.value} label={f.label}>
              <input value={p[f.value] ?? ''} onChange={(e) => set(f.value, e.target.value)} />
            </Field>
          ))}
          <div className="small muted">שם פרטי ריק: מספר הטלפון או מזהה השולח. {trigger === 7 ? '' : '{message.name} = שם הפרופיל.'}</div>
          {hint}
        </>
      );
    case 12:
      return (
        <>
          <Field label="תוצאה">
            <select value={p.result} onChange={(e) => onChange(e.target.value === 'failed' ? { result: 'failed', message: '' } : { result: 'success' })}>
              <option value="success">הצליחה</option>
              <option value="failed">נכשלה</option>
            </select>
          </Field>
          {p.result === 'failed' && (
            <Field label="הסבר">
              <input value={p.message ?? ''} onChange={(e) => set('message', e.target.value)} />
            </Field>
          )}
        </>
      );
    default:
      return null;
  }
}

interface Template {
  id: number;
  name: string;
  language: string;
  body: string | null;
  variable_count: number;
}

function WhatsAppParams({ p, onChange }: { p: Record<string, any>; onChange: (p: Record<string, any>) => void }) {
  const [templates, setTemplates] = useState<Template[]>([]);
  useEffect(() => {
    api.get<Template[]>('/whatsapp/templates?approved=1').then(setTemplates, () => {});
  }, []);
  const set = (k: string, v: unknown) => onChange({ ...p, [k]: v });
  const tpl = templates.find((t) => t.id === p.template);
  return (
    <>
      <Field label="אל (טלפון)">
        <input dir="ltr" value={p.to ?? '{customer.phone}'} onChange={(e) => set('to', e.target.value)} />
      </Field>
      <Field label="סוג">
        <select
          value={p.kind}
          onChange={(e) => {
            const kind = e.target.value;
            onChange(
              kind === 'template'
                ? { to: p.to, kind, template: null, variables: [] }
                : kind === 'buttons'
                  ? { to: p.to, kind, text: p.text ?? '', buttons: ['', ''] }
                  : kind === 'document'
                    ? { to: p.to, kind, text: p.text ?? '', document_url: 'https://' }
                    : { to: p.to, kind, text: p.text ?? '' },
            );
          }}
        >
          <option value="text">טקסט</option>
          <option value="template">תבנית</option>
          <option value="buttons">כפתורים</option>
          <option value="document">מסמך</option>
        </select>
      </Field>
      {p.kind === 'template' ? (
        <>
          <Field label="תבנית (רק מאושרות)">
            <select
              value={p.template ?? ''}
              onChange={(e) => {
                const t = templates.find((x) => x.id === Number(e.target.value));
                onChange({ ...p, template: t?.id ?? null, variables: Array(t?.variable_count ?? 0).fill('') });
              }}
            >
              <option value="">בחירה…</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.language})
                </option>
              ))}
            </select>
          </Field>
          {tpl?.body && <div className="small muted">{tpl.body}</div>}
          {(p.variables ?? []).map((v: string, i: number) => (
            <Field key={i} label={`{{${i + 1}}}`}>
              <input value={v} onChange={(e) => set('variables', p.variables.map((x: string, j: number) => (j === i ? e.target.value : x)))} />
            </Field>
          ))}
        </>
      ) : (
        <Field label={p.kind === 'document' ? 'כיתוב (לא חובה)' : 'טקסט'}>
          <textarea value={p.text ?? ''} onChange={(e) => set('text', e.target.value)} />
        </Field>
      )}
      {p.kind === 'buttons' &&
        [0, 1, 2].map((i) => (
          <Field key={i} label={`כפתור ${i + 1}${i ? ' (לא חובה)' : ''}`}>
            <input
              maxLength={20}
              value={(p.buttons ?? [])[i] ?? ''}
              onChange={(e) => {
                const b = [...(p.buttons ?? [])];
                b[i] = e.target.value;
                set('buttons', b);
              }}
            />
          </Field>
        ))}
      {p.kind === 'document' && (
        <Field label="קישור למסמך">
          <input dir="ltr" value={p.document_url ?? ''} onChange={(e) => set('document_url', e.target.value)} />
        </Field>
      )}
      <div className="small muted">{VARIABLES_HINT}. מחוץ לחלון 24 השעות מותרת רק תבנית. הצעד מצליח כשההודעה נמסרה.</div>
    </>
  );
}
