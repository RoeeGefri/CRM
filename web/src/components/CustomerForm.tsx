import { useState } from 'react';
import { api } from '../api';
import { fmtPhone } from '../format';
import { CUSTOMER_FIELDS, type Customer } from '../types';
import { ErrorBox, Field } from './ui';

// Used for הקמת לקוח and עדכון לקוח.
export default function CustomerForm({ customer, onSaved }: { customer?: Customer; onSaved: (c: Customer) => void }) {
  const [draft, setDraft] = useState<Record<string, string>>(() => {
    const d: Record<string, string> = {};
    for (const f of CUSTOMER_FIELDS) {
      const v = customer?.[f.key];
      d[f.key] = v === null || v === undefined ? '' : f.kind === 'phone' ? fmtPhone(String(v)) : String(v);
    }
    return d;
  });
  const [error, setError] = useState<unknown>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body: Record<string, string | null> = {};
    for (const f of CUSTOMER_FIELDS) body[f.key] = draft[f.key].trim() === '' ? null : draft[f.key];
    try {
      const c = customer
        ? await api.patch<Customer>(`/customers/${customer.id}`, body)
        : await api.post<Customer>('/customers', body);
      onSaved(c);
    } catch (err) {
      setError(err);
    }
  }

  const set = (k: string, v: string) => setDraft({ ...draft, [k]: v });

  return (
    <form onSubmit={save} className="form">
      <div className="form-grid">
        {CUSTOMER_FIELDS.filter((f) => f.kind !== 'notes').map((f) => (
          <Field key={f.key} label={f.label + (f.required ? ' *' : '')}>
            {f.kind === 'gender' ? (
              <select value={draft[f.key]} onChange={(e) => set(f.key, e.target.value)}>
                <option value="">—</option>
                <option value="1">זכר</option>
                <option value="2">נקבה</option>
              </select>
            ) : (
              <input
                type={f.kind === 'date' ? 'date' : f.kind === 'email' ? 'email' : 'text'}
                dir={f.kind === 'phone' || f.kind === 'email' ? 'ltr' : undefined}
                value={draft[f.key]}
                required={f.required}
                onChange={(e) => set(f.key, e.target.value)}
              />
            )}
          </Field>
        ))}
      </div>
      <Field label="הערות">
        <textarea value={draft.notes} onChange={(e) => set('notes', e.target.value)} />
      </Field>
      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="submit">שמירה</button>
      </div>
    </form>
  );
}
