import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { fmtPhone } from '../format';
import { ErrorBox, Field } from './ui';

type Key = 'phone_number' | 'phone_number_id' | 'business_account_id' | 'account_id' | 'webhook_verify_token';
type Integration = Record<Key, string | null> & { is_active: boolean; has_access_token: boolean };

// The settings of one connection (crm_integration). token = the kind has an access token.
export default function ConnectionForm({
  kind,
  title,
  fields,
  token = false,
  children,
}: {
  kind: number;
  title: string;
  fields: { key: Key; label: string }[];
  token?: boolean;
  children?: ReactNode;
}) {
  const [form, setForm] = useState<Partial<Record<Key, string>>>({});
  const [active, setActive] = useState(false);
  const [accessToken, setAccessToken] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    api.get<Integration | null>(`/integrations/${kind}`).then((i) => {
      if (!i) return;
      setForm(Object.fromEntries(fields.map((f) => [f.key, f.key === 'phone_number' ? fmtPhone(i[f.key]) : i[f.key] ?? ''])));
      setActive(i.is_active);
      setHasToken(i.has_access_token);
    }, setError);
  }, [kind]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg('');
    try {
      const i = await api.put<Integration>(`/integrations/${kind}`, { ...form, is_active: active, ...(accessToken ? { access_token: accessToken } : {}) });
      setHasToken(i.has_access_token);
      setAccessToken('');
      setMsg('נשמר');
    } catch (err) {
      setError(err);
    }
  }

  return (
    <form className="card form" onSubmit={save}>
      <h3>{title}</h3>
      {fields.map((f) => (
        <Field key={f.key} label={f.label}>
          <input dir="ltr" value={form[f.key] ?? ''} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
        </Field>
      ))}
      {token && (
        <Field label={`אסימון גישה (Access token) ${hasToken ? '· שמור. השאירו ריק כדי לא לשנות' : ''}`}>
          <input dir="ltr" type="password" autoComplete="off" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} />
        </Field>
      )}
      <label className="check">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
        פעיל
      </label>
      {children && <div className="small muted">{children}</div>}
      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="submit">שמירה</button>
        {msg && <span className="small muted">{msg}</span>}
      </div>
    </form>
  );
}
