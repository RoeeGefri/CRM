import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import FlowGraph from '../components/FlowGraph';
import { ErrorBox, Field, Modal, PageHead } from '../components/ui';
import type { FlowFull, FlowState } from '../types';

type StateDraft = { id?: number; name: string; is_start: boolean; is_end: boolean };

// Flow editing: admin only (the menu shows it only to admins, and the server checks).
export default function FlowPage() {
  const { id } = useParams();
  const [flow, setFlow] = useState<FlowFull | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [stateDraft, setStateDraft] = useState<StateDraft | null>(null);
  const [flowDraft, setFlowDraft] = useState<{ name: string; description: string } | null>(null);
  const [tr, setTr] = useState({ from: '', to: '' });

  const load = () => api.get<FlowFull>(`/flows/${id}`).then(setFlow, setError);
  useEffect(() => {
    load();
  }, [id]);

  async function run(fn: () => Promise<unknown>, after?: () => void) {
    setError(null);
    setMsg(null);
    try {
      await fn();
      after?.();
      await load();
    } catch (e) {
      setError(e);
    }
  }

  if (!flow) return error ? <ErrorBox error={error} /> : <div className="loading">טוען…</div>;
  const stateName = (sid: number) => flow.states.find((s) => s.id === sid)?.name ?? '?';

  async function check() {
    setError(null);
    const r = await api.get<{ valid: boolean; errors: string[] }>(`/flows/${id}/validate`);
    setMsg({ ok: r.valid, text: r.valid ? 'הסדרה תקינה' : r.errors.join(' · ') });
  }

  async function saveState(e: React.FormEvent) {
    e.preventDefault();
    const d = stateDraft!;
    await run(
      () =>
        d.id
          ? api.patch(`/flows/states/${d.id}`, { name: d.name, is_start: d.is_start, is_end: d.is_end })
          : api.post(`/flows/${id}/states`, d),
      () => setStateDraft(null),
    );
  }

  return (
    <div>
      <div className="small">
        <Link to="/flows">סדרות</Link> /
      </div>
      <PageHead title={flow.name}>
        {flow.is_active ? <span className="badge green">פעילה</span> : <span className="badge gray">לא פעילה</span>}
        <button className="secondary" onClick={() => setFlowDraft({ name: flow.name, description: flow.description ?? '' })}>
          עריכה
        </button>
        <Link className="btn secondary" to={`/board/${id}`}>
          לוח אירועים
        </Link>
        <button className="secondary" onClick={check}>
          בדיקת תקינות
        </button>
        <button onClick={() => run(() => api.patch(`/flows/${id}`, { is_active: !flow.is_active }))}>
          {flow.is_active ? 'כיבוי' : 'הפעלה'}
        </button>
      </PageHead>
      {flow.description && <p className="muted">{flow.description}</p>}
      <ErrorBox error={error} />
      {msg && <div className={msg.ok ? 'okbox' : 'warn'}>{msg.text}</div>}

      <FlowGraph flow={flow} />

      <div className="cards section">
        <div className="card">
          <div className="page-head">
            <h3>מצבים</h3>
            <button onClick={() => setStateDraft({ name: '', is_start: false, is_end: false })}>הוספת מצב</button>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>שם</th>
                <th>התחלה</th>
                <th>סיום</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {flow.states.map((s: FlowState) => (
                <tr key={s.id}>
                  <td>{s.name}</td>
                  <td>{s.is_start ? '✓' : ''}</td>
                  <td>{s.is_end ? '✓' : ''}</td>
                  <td>
                    <div className="row">
                    <button className="link" onClick={() => setStateDraft({ ...s })}>
                      עדכון
                    </button>
                    <button
                      className="link"
                      onClick={() =>
                        confirm(`להסיר את ״${s.name}״ ואת המעברים שלו?`) && run(() => api.del(`/flows/states/${s.id}`))
                      }
                    >
                      הסרה
                    </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card">
          <h3>מעברים</h3>
          <table className="table">
            <thead>
              <tr>
                <th>ממצב</th>
                <th>למצב</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {flow.transitions.map((t) => (
                <tr key={t.id}>
                  <td>{stateName(t.from_state_id)}</td>
                  <td>{stateName(t.to_state_id)}</td>
                  <td>
                    <button className="link" onClick={() => run(() => api.del(`/flows/transitions/${t.id}`))}>
                      הסרה
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="row section">
            <select value={tr.from} onChange={(e) => setTr({ ...tr, from: e.target.value })} style={{ width: 'auto' }}>
              <option value="">ממצב…</option>
              {flow.states.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <span>←</span>
            <select value={tr.to} onChange={(e) => setTr({ ...tr, to: e.target.value })} style={{ width: 'auto' }}>
              <option value="">למצב…</option>
              {flow.states.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              disabled={!tr.from || !tr.to}
              onClick={() =>
                run(
                  () => api.post(`/flows/${id}/transitions`, { from_state_id: Number(tr.from), to_state_id: Number(tr.to) }),
                  () => setTr({ from: '', to: '' }),
                )
              }
            >
              הוספת מעבר
            </button>
          </div>
        </div>
      </div>

      {stateDraft && (
        <Modal title={stateDraft.id ? 'עדכון מצב' : 'הוספת מצב'} onClose={() => setStateDraft(null)}>
          <form className="form" onSubmit={saveState}>
            <Field label="שם">
              <input value={stateDraft.name} onChange={(e) => setStateDraft({ ...stateDraft, name: e.target.value })} required />
            </Field>
            <label className="check">
              <input
                type="checkbox"
                checked={stateDraft.is_start}
                onChange={(e) => setStateDraft({ ...stateDraft, is_start: e.target.checked })}
              />
              מצב התחלה
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={stateDraft.is_end}
                onChange={(e) => setStateDraft({ ...stateDraft, is_end: e.target.checked })}
              />
              מצב סיום
            </label>
            <div className="form-actions">
              <button type="submit">שמירה</button>
            </div>
          </form>
        </Modal>
      )}
      {flowDraft && (
        <Modal title="עדכון סדרה" onClose={() => setFlowDraft(null)}>
          <form
            className="form"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => api.patch(`/flows/${id}`, flowDraft), () => setFlowDraft(null));
            }}
          >
            <Field label="שם">
              <input value={flowDraft.name} onChange={(e) => setFlowDraft({ ...flowDraft, name: e.target.value })} required />
            </Field>
            <Field label="תיאור">
              <textarea
                value={flowDraft.description}
                onChange={(e) => setFlowDraft({ ...flowDraft, description: e.target.value })}
              />
            </Field>
            <div className="form-actions">
              <button type="submit">שמירה</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
