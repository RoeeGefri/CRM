import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { CHANNEL, LEAD_FORM, LEAD_SOURCE } from '../types';
import { ErrorBox, Field, Modal } from './ui';

// Buttons that make fake leads and messages, to try the system without Google and Meta.
// Shown only where the dev login is on (localhost, never in production).
let devLogin: Promise<boolean> | null = null;
function useDev(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    devLogin ??= api.get<{ devLogin: boolean }>('/auth/config').then((c) => c.devLogin, () => false);
    devLogin.then(setOn);
  }, []);
  return on;
}

function DevButton({ label, url, body, onDone, children }: { label: string; url: string; body: Record<string, unknown>; onDone: () => void; children: ReactNode }) {
  const on = useDev();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!on) return null;
  return (
    <>
      <button className="secondary" onClick={() => setOpen(true)}>
        🧪 {label}
      </button>
      {open && (
        <Modal title={label} onClose={() => setOpen(false)}>
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              setError(null);
              try {
                await api.post(url, body);
                setOpen(false);
                onDone();
              } catch (err) {
                setError(err);
              }
            }}
          >
            <div className="small muted">כאילו הגיע מבחוץ: הלקוח מזוהה והאוטומציות פועלות. הכפתור מופיע רק במחשב שמריץ את המערכת לפיתוח.</div>
            {children}
            <ErrorBox error={error} />
            <div className="form-actions">
              <button type="submit">שליחה</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}

export function FakeLead({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ form_type: 1, source: 3, campaign: '', name: 'רונית לוי', phone: '054-1112222', email: '', message: 'אשמח לפרטים' });
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });
  return (
    <DevButton label="פניית ניסיון" url="/dev/lead" body={f} onDone={onDone}>
      <div className="form-grid">
        <Field label="איפה מילא">
          <select
            value={f.form_type}
            onChange={(e) => {
              const t = Number(e.target.value);
              setF({ ...f, form_type: t, source: t === 2 ? 1 : t === 3 ? 2 : 3 });
            }}
          >
            {Object.entries(LEAD_FORM).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="מקור">
          <select value={f.source} onChange={(e) => set('source', Number(e.target.value))}>
            {Object.entries(LEAD_SOURCE).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label="שם">
          <input value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
        <Field label="טלפון">
          <input dir="ltr" value={f.phone} onChange={(e) => set('phone', e.target.value)} />
        </Field>
        <Field label="מייל">
          <input dir="ltr" value={f.email} onChange={(e) => set('email', e.target.value)} />
        </Field>
        <Field label="קמפיין">
          <input value={f.campaign} onChange={(e) => set('campaign', e.target.value)} />
        </Field>
      </div>
      <Field label="מה כתב">
        <textarea value={f.message} onChange={(e) => set('message', e.target.value)} />
      </Field>
    </DevButton>
  );
}

export function FakeMessage({ onDone }: { onDone: () => void }) {
  const [f, setF] = useState({ channel: 2, from: 'test-instagram-1', name: 'דני כהן', text: 'היי, אשמח לפרטים', echo: false });
  const set = (k: string, v: unknown) => setF({ ...f, [k]: v });
  return (
    <DevButton label="הודעת ניסיון" url="/dev/message" body={f} onDone={onDone}>
      <div className="form-grid">
        <Field label="ערוץ">
          <select
            value={f.channel}
            onChange={(e) => {
              const c = Number(e.target.value);
              setF({ ...f, channel: c, from: c === 1 ? '054-1112222' : c === 2 ? 'test-instagram-1' : 'test-facebook-1' });
            }}
          >
            {Object.entries(CHANNEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <Field label={f.channel === 1 ? 'טלפון הלקוח' : 'מזהה הלקוח (כל טקסט)'}>
          <input dir="ltr" value={f.from} onChange={(e) => set('from', e.target.value)} />
        </Field>
        <Field label="שם הפרופיל">
          <input value={f.name} onChange={(e) => set('name', e.target.value)} />
        </Field>
      </div>
      <Field label="ההודעה">
        <textarea value={f.text} onChange={(e) => set('text', e.target.value)} />
      </Field>
      <label className="check">
        <input type="checkbox" checked={f.echo} onChange={(e) => set('echo', e.target.checked)} />
        אנחנו כתבנו אותה ללקוח, ישירות מהאפליקציה
      </label>
    </DevButton>
  );
}
