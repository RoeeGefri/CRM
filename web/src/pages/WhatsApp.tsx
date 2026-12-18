import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { ErrorBox, PageHead } from '../components/ui';
import { customerName, fmtDateTime, fmtPhone } from '../format';
import { useAuth } from '../auth';
import type { Customer } from '../types';

interface Conv {
  customer_id: number | null;
  phone: string;
  customer_name: string | null;
  last_body: string | null;
  last_direction: number;
  last_at: string;
}
interface Msg {
  id: number;
  direction: number;
  kind: number;
  body: string | null;
  media_url: string | null;
  button_payload: string | null;
  status: number;
  error: string | null;
  created_at: string;
  sent_by_user_id: number | null;
  run_step_id: number | null;
}
interface Template {
  id: number;
  name: string;
  language: string;
  body: string | null;
  variable_count: number;
}

const STATUS_ICON: Record<number, string> = { 1: '🕓', 2: '✓', 3: '✓✓', 4: '✓✓ נקראה', 5: '⚠ נכשלה', 6: '' };

// Team inbox: conversations on one side, the open conversation on the other.
export default function WhatsApp() {
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<'all' | 'unassigned'>('all');
  const [convs, setConvs] = useState<Conv[]>([]);
  const [error, setError] = useState<unknown>(null);
  const customerId = Number(params.get('customer')) || null;
  const phone = params.get('phone');

  const load = () => api.get<Conv[]>(`/whatsapp/inbox?filter=${filter}`).then(setConvs, setError);
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [filter]);

  return (
    <div>
      <PageHead title="וואטסאפ">
        {isAdmin && (
          <Link to="/whatsapp/settings">
            <button className="secondary">חיבור ותבניות</button>
          </Link>
        )}
      </PageHead>
      <ErrorBox error={error} />
      <div className="wa">
        <div className="wa-list card">
          <div className="tabs" style={{ marginBottom: 8 }}>
            <button className={filter === 'all' ? '' : 'secondary'} onClick={() => setFilter('all')}>
              הכל
            </button>
            <button className={filter === 'unassigned' ? '' : 'secondary'} onClick={() => setFilter('unassigned')}>
              לא משויכות
            </button>
          </div>
          {convs.map((c) => {
            const active = c.customer_id ? c.customer_id === customerId : !customerId && c.phone === phone;
            return (
              <div
                key={`${c.customer_id ?? 'p'}-${c.phone}`}
                className={`wa-item${active ? ' active' : ''}`}
                onClick={() => setParams(c.customer_id ? { customer: String(c.customer_id) } : { phone: c.phone })}
              >
                <div className="row">
                  <b>{c.customer_name ?? <span dir="ltr">{fmtPhone(c.phone)}</span>}</b>
                  {!c.customer_id && <span className="badge orange">לא משויכת</span>}
                  <span className="spacer" />
                  <span className="small muted">{fmtDateTime(c.last_at)}</span>
                </div>
                <div className="small muted ellipsis">
                  {c.last_direction === 2 ? 'אתם: ' : ''}
                  {c.last_body}
                </div>
              </div>
            );
          })}
          {!convs.length && <div className="muted small">אין שיחות</div>}
        </div>
        <div className="wa-conv card">
          {customerId || phone ? (
            <Conversation key={`${customerId}-${phone}`} customerId={customerId} phone={phone} onChanged={load} onLinked={(id) => setParams({ customer: String(id) })} />
          ) : (
            <div className="muted">בחרו שיחה</div>
          )}
        </div>
      </div>
    </div>
  );
}

function Conversation({
  customerId,
  phone,
  onChanged,
  onLinked,
}: {
  customerId: number | null;
  phone: string | null;
  onChanged: () => void;
  onLinked: (id: number) => void;
}) {
  const [data, setData] = useState<{ messages: Msg[]; window: { open: boolean; until: string | null }; warning: string | null } | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [text, setText] = useState('');
  const [tpl, setTpl] = useState<Template | null>(null);
  const [vars, setVars] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const q = customerId ? `customer_id=${customerId}` : `phone=${phone}`;
  const load = () =>
    api.get<any>(`/whatsapp/conversation?${q}`).then((d) => {
      setData(d);
      setTimeout(() => bottom.current?.scrollIntoView(), 0);
    }, setError);
  useEffect(() => {
    load();
    if (customerId) api.get<Customer>(`/customers/${customerId}`).then(setCustomer, setError);
    api.get<Template[]>('/whatsapp/templates?approved=1').then(setTemplates, () => {});
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [q]);

  async function send(body: Record<string, unknown>) {
    setError(null);
    try {
      await api.post('/whatsapp/send', { ...(customerId ? { customer_id: customerId } : { phone }), ...body });
      setText('');
      setTpl(null);
      await load();
      onChanged();
    } catch (e) {
      setError(e);
    }
  }

  if (!data) return error ? <ErrorBox error={error} /> : <div className="loading">טוען…</div>;
  return (
    <div className="conv">
      <div className="row conv-head">
        {customer ? (
          <Link to={`/customers/${customer.id}`}>
            <b>{customerName(customer)}</b>
          </Link>
        ) : (
          <b dir="ltr">{fmtPhone(phone)}</b>
        )}
        <span className="spacer" />
        <span className={`badge ${data.window.open ? 'green' : 'gray'}`}>
          {data.window.open ? `החלון פתוח עד ${fmtDateTime(data.window.until)}` : 'החלון סגור: אפשר לשלוח רק תבנית'}
        </span>
      </div>
      {data.warning && <div className="warn small">{data.warning}</div>}
      {!customerId && phone && <LinkBox phone={phone} onLinked={onLinked} />}
      <div className="bubbles">
        {data.messages.map((m) => (
          <div key={m.id} className={`bubble ${m.direction === 1 ? 'in' : 'out'}`}>
            <div style={{ whiteSpace: 'pre-wrap' }}>
              {m.kind === 6 && '🔘 '}
              {m.kind === 4 && '📎 '}
              {m.kind === 5 && '📍 '}
              {m.body}
            </div>
            <div className="meta">
              {m.direction === 2 && !m.sent_by_user_id && !m.run_step_id && <span className="from-phone">📱 מהטלפון · </span>}
              {fmtDateTime(m.created_at)} {m.direction === 2 && STATUS_ICON[m.status]}
              {m.error && <span title={m.error}> · {m.error}</span>}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      <ErrorBox error={error} />
      <div className="composer">
        {data.window.open && (
          <div className="row">
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="הודעה…" onKeyDown={(e) => e.key === 'Enter' && text.trim() && send({ kind: 'text', text })} />
            <button disabled={!text.trim()} onClick={() => send({ kind: 'text', text })}>
              שליחה
            </button>
          </div>
        )}
        <div className="row">
          <select
            value={tpl?.id ?? ''}
            onChange={(e) => {
              const t = templates.find((x) => x.id === Number(e.target.value)) ?? null;
              setTpl(t);
              setVars(Array(t?.variable_count ?? 0).fill(''));
            }}
            style={{ width: 'auto' }}
          >
            <option value="">תבנית…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} ({t.language})
              </option>
            ))}
          </select>
          {tpl &&
            vars.map((v, i) => (
              <input key={i} value={v} placeholder={`{{${i + 1}}}`} onChange={(e) => setVars(vars.map((x, j) => (j === i ? e.target.value : x)))} style={{ width: 120 }} />
            ))}
          {tpl && <button onClick={() => send({ kind: 'template', template_id: tpl.id, variables: vars })}>שליחת תבנית</button>}
        </div>
        {tpl?.body && <div className="small muted">{tpl.body}</div>}
      </div>
    </div>
  );
}

// שיוך שיחה ללקוח: to an existing customer, or a new one.
function LinkBox({ phone, onLinked }: { phone: string; onLinked: (id: number) => void }) {
  const [mode, setMode] = useState<'existing' | 'new'>('existing');
  const [lastName, setLastName] = useState('');
  const [found, setFound] = useState<Customer[]>([]);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [error, setError] = useState<unknown>(null);

  async function search() {
    setFound(await api.post<Customer[]>('/customers/search', { filters: [{ field: 'last_name', value: lastName }] }));
  }
  async function link(body: Record<string, unknown>) {
    try {
      const r = await api.post<{ customer_id: number }>('/whatsapp/link', { phone, ...body });
      onLinked(r.customer_id);
    } catch (e) {
      setError(e);
    }
  }
  return (
    <div className="card linkbox">
      <div className="row">
        <b>שיוך ללקוח</b>
        <label className="check">
          <input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} /> לקוח קיים
        </label>
        <label className="check">
          <input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /> לקוח חדש
        </label>
      </div>
      {mode === 'existing' ? (
        <>
          <div className="row">
            <input value={lastName} onChange={(e) => setLastName(e.target.value)} placeholder="שם משפחה" style={{ width: 200 }} />
            <button className="secondary" onClick={search}>
              חיפוש
            </button>
          </div>
          {found.map((c) => (
            <div key={c.id} className="row">
              <span>
                {customerName(c)} {c.phone && <span dir="ltr">· {fmtPhone(c.phone)}</span>}
              </span>
              <button className="link" onClick={() => link({ customer_id: c.id })}>
                שיוך
              </button>
            </div>
          ))}
        </>
      ) : (
        <div className="row">
          <input value={first} onChange={(e) => setFirst(e.target.value)} placeholder="שם" style={{ width: 140 }} />
          <input value={last} onChange={(e) => setLast(e.target.value)} placeholder="שם משפחה" style={{ width: 140 }} />
          <button onClick={() => link({ customer: { first_name: first, last_name: last } })}>יצירה ושיוך</button>
        </div>
      )}
      <ErrorBox error={error} />
    </div>
  );
}
