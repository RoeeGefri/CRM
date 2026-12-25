import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import LinkCustomer from '../components/LinkCustomer';
import { FakeMessage } from '../components/DevTools';
import { ChannelBadge, ErrorBox, PageHead } from '../components/ui';
import { customerName, fmtDateTime, fmtPhone } from '../format';
import { useAuth } from '../auth';
import { CHANNEL, type Customer } from '../types';

interface Conv {
  customer_id: number | null;
  channel: number;
  phone: string | null;
  sender_id: string | null;
  contact_name: string | null;
  customer_name: string | null;
  last_body: string | null;
  last_direction: number;
  last_at: string;
}
interface Msg {
  id: number;
  channel: number;
  contact_name: string | null;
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

// Where an answer can be sent, each channel with its own 24h window.
interface Channel {
  channel: number;
  open: boolean;
  until: string | null;
}
// An open conversation: a customer, or while unassigned a phone (WhatsApp) or a sender id (Instagram, Facebook).
type Target = { customer_id: number } | { phone: string } | { channel: number; sender_id: string };
const toQuery = (t: Target) => new URLSearchParams(Object.entries(t).map(([k, v]) => [k, String(v)])).toString();

const STATUS_ICON: Record<number, string> = { 1: '🕓', 2: '✓', 3: '✓✓', 4: '✓✓ נקראה', 5: '⚠ נכשלה', 6: '' };

// Team inbox: conversations on one side, the open conversation on the other.
export default function WhatsApp() {
  const { isAdmin } = useAuth();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<'all' | 'unassigned'>('all');
  const [convs, setConvs] = useState<Conv[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [channel, setChannel] = useState('');
  const customerId = Number(params.get('customer')) || null;
  const phone = params.get('phone');
  const sender = params.get('sender');
  const senderChannel = Number(params.get('channel'));
  const target: Target | null = customerId ? { customer_id: customerId } : sender ? { channel: senderChannel, sender_id: sender } : phone ? { phone } : null;

  const load = () => api.get<Conv[]>(`/whatsapp/inbox?filter=${filter}&channel=${channel}`).then(setConvs, setError);
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [filter, channel]);

  return (
    <div>
      <PageHead title="הודעות">
        <FakeMessage onDone={load} />
        {isAdmin && (
          <Link to="/connections">
            <button className="secondary">חיבורים ותבניות</button>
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
          <select value={channel} onChange={(e) => setChannel(e.target.value)} style={{ marginBottom: 8 }} aria-label="ערוץ">
            <option value="">כל הערוצים</option>
            {Object.entries(CHANNEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          {convs.map((c) => {
            const active = c.customer_id
              ? c.customer_id === customerId
              : !customerId && (c.sender_id ? c.sender_id === sender && c.channel === senderChannel : c.phone === phone);
            return (
              <div
                key={c.customer_id ?? `${c.channel}-${c.phone ?? c.sender_id}`}
                className={`wa-item${active ? ' active' : ''}`}
                onClick={() => setParams(c.customer_id ? { customer: String(c.customer_id) } : c.sender_id ? { channel: String(c.channel), sender: c.sender_id } : { phone: c.phone! })}
              >
                <div className="row">
                  <b>{c.customer_name ?? c.contact_name ?? <span dir="ltr">{c.phone ? fmtPhone(c.phone) : c.sender_id}</span>}</b>
                  <ChannelBadge channel={c.channel} />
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
          {target ? (
            <Conversation key={toQuery(target)} target={target} onChanged={load} onLinked={(id) => {
                setParams({ customer: String(id) });
                load();
              }} />
          ) : (
            <div className="muted">בחרו שיחה</div>
          )}
        </div>
      </div>
    </div>
  );
}

function Conversation({ target, onChanged, onLinked }: { target: Target; onChanged: () => void; onLinked: (id: number) => void }) {
  const customerId = 'customer_id' in target ? target.customer_id : null;
  const [data, setData] = useState<{ messages: Msg[]; channels: Channel[]; warning: string | null } | null>(null);
  const [picked, setPicked] = useState<number | null>(null); // the channel to answer in
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [text, setText] = useState('');
  const [tpl, setTpl] = useState<Template | null>(null);
  const [vars, setVars] = useState<string[]>([]);
  const [error, setError] = useState<unknown>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const q = toQuery(target);
  const load = () =>
    api.get<{ messages: Msg[]; channels: Channel[]; warning: string | null }>(`/whatsapp/conversation?${q}`).then((d) => {
      setData(d);
      // Start where the last message was. It stays put after that, so a message that arrives in another
      // channel while someone is typing doesn't change where their answer goes.
      const last = d.messages.at(-1)?.channel;
      setPicked((p) => p ?? (d.channels.find((c) => c.channel === last) ?? d.channels[0])?.channel ?? null);
      setTimeout(() => bottom.current?.scrollIntoView(), 0);
    }, setError);
  useEffect(() => {
    load();
    if (customerId) api.get<Customer>(`/customers/${customerId}`).then(setCustomer, setError);
    api.get<Template[]>('/whatsapp/templates?approved=1').then(setTemplates, () => {});
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [q]);

  const reply = data?.channels.find((c) => c.channel === picked);
  const contactName = data?.messages.filter((m) => m.contact_name).at(-1)?.contact_name;

  async function send(body: Record<string, unknown>) {
    setError(null);
    try {
      await api.post('/whatsapp/send', { ...target, channel: reply?.channel, ...body });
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
          <b>{contactName ?? <span dir="ltr">{'phone' in target ? fmtPhone(target.phone) : 'sender_id' in target ? target.sender_id : ''}</span>}</b>
        )}
        {contactName && 'phone' in target && <span dir="ltr">{fmtPhone(target.phone)}</span>}
        <span className="spacer" />
        {data.channels.length > 1 ? (
          <label className="check small">
            עונים ב:
            <select value={reply?.channel} onChange={(e) => setPicked(Number(e.target.value))} style={{ width: 'auto' }}>
              {data.channels.map((c) => (
                <option key={c.channel} value={c.channel}>
                  {CHANNEL[c.channel]}
                </option>
              ))}
            </select>
          </label>
        ) : (
          reply && <ChannelBadge channel={reply.channel} />
        )}
        {reply && (
          <span className={`badge ${reply.open ? 'green' : 'gray'}`}>
            {reply.open
              ? `החלון פתוח עד ${fmtDateTime(reply.until)}`
              : reply.channel === 1
                ? 'החלון סגור: אפשר לשלוח רק תבנית'
                : 'החלון סגור: אפשר לענות רק אחרי שהלקוח יכתוב שוב'}
          </span>
        )}
      </div>
      {data.warning && <div className="warn small">{data.warning}</div>}
      {!customerId && <LinkBox target={target} name={contactName ?? ''} onLinked={onLinked} />}
      <div className="bubbles">
        {data.messages.map((m) => (
          <div key={m.id} className={`bubble ${m.direction === 1 ? 'in' : 'out'}`}>
            <div style={{ whiteSpace: 'pre-wrap' }}>
              {m.kind === 6 && '🔘 '}
              {m.kind === 4 && (m.media_url?.startsWith('https://') ? <a href={m.media_url} target="_blank" rel="noreferrer">📎 </a> : '📎 ')}
              {m.kind === 5 && '📍 '}
              {m.body}
            </div>
            <div className="meta">
              {m.direction === 2 && !m.sent_by_user_id && !m.run_step_id && <span className="from-phone">📱 {m.channel === 1 ? 'מהטלפון' : 'מהאפליקציה'} · </span>}
              {data.channels.length > 1 && <span>{CHANNEL[m.channel]} · </span>}
              {fmtDateTime(m.created_at)} {m.direction === 2 && STATUS_ICON[m.status]}
              {m.error && <span title={m.error}> · {m.error}</span>}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      <ErrorBox error={error} />
      <div className="composer">
        {reply?.open && (
          <div className="row">
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="הודעה…" style={{ flex: 1, width: 'auto' }} onKeyDown={(e) => e.key === 'Enter' && text.trim() && send({ kind: 'text', text })} />
            <button disabled={!text.trim()} onClick={() => send({ kind: 'text', text })}>
              שליחה
            </button>
          </div>
        )}
        {reply?.channel === 1 && (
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
        )}
        {tpl?.body && <div className="small muted">{tpl.body}</div>}
      </div>
    </div>
  );
}

// שיוך שיחה ללקוח: to an existing customer, or a new one.
function LinkBox({ target, name, onLinked }: { target: Target; name: string; onLinked: (id: number) => void }) {
  const [error, setError] = useState<unknown>(null);
  return (
    <div className="card linkbox">
      <LinkCustomer
        name={name}
        onLink={async (body) => {
          setError(null);
          try {
            onLinked((await api.post<{ customer_id: number }>('/whatsapp/link', { ...target, ...body })).customer_id);
          } catch (e) {
            setError(e);
          }
        }}
      />
      <ErrorBox error={error} />
    </div>
  );
}
