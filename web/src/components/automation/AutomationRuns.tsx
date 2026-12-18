import { Fragment, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { ACTIONS, RUN_STATUS, STEP_STATUS, type Action } from '../../automationMeta';
import { fmtDateTime } from '../../format';
import { ErrorBox } from '../ui';

interface Run {
  id: number;
  customer_id: number | null;
  customer_name: string | null;
  event_id: number | null;
  parent_run_id: number | null;
  depth: number;
  status: number;
  started_at: string;
  finished_at: string | null;
  error: string | null;
}
interface Step {
  id: number;
  seq: number | null;
  action_type: number | null;
  status: number;
  condition_result: boolean | null;
  scheduled_for: string;
  executed_at: string | null;
  error: string | null;
}

// The runs of an automation, newest first; click a run to see its steps.
export default function AutomationRuns({ automationId }: { automationId: number; actions: Action[] }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [error, setError] = useState<unknown>(null);

  const load = () => api.get<Run[]>(`/automations/${automationId}/runs`).then(setRuns, setError);
  useEffect(() => {
    load();
  }, [automationId]);

  async function toggle(id: number) {
    if (open === id) return setOpen(null);
    setSteps(await api.get<Step[]>(`/automations/runs/${id}/steps`));
    setOpen(id);
  }

  return (
    <div>
      <ErrorBox error={error} />
      <div className="row" style={{ marginBottom: 8 }}>
        <button className="secondary" onClick={load}>
          רענון
        </button>
      </div>
      <table className="table">
        <thead>
          <tr>
            <th>#</th>
            <th>לקוח</th>
            <th>מצב</th>
            <th>עומק</th>
            <th>התחלה</th>
            <th>סיום</th>
            <th>שגיאה</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <Fragment key={r.id}>
              <tr className="clickable" onClick={() => toggle(r.id)}>
                <td>{r.id}</td>
                <td>
                  {r.customer_id ? (
                    <Link to={`/customers/${r.customer_id}`} onClick={(e) => e.stopPropagation()}>
                      {r.customer_name}
                    </Link>
                  ) : (
                    '—'
                  )}
                  {r.event_id && (
                    <>
                      {' · '}
                      <Link to={`/events/${r.event_id}`} onClick={(e) => e.stopPropagation()}>
                        אירוע
                      </Link>
                    </>
                  )}
                </td>
                <td>
                  <span className={`badge ${RUN_STATUS[r.status].cls}`}>{RUN_STATUS[r.status].label}</span>
                </td>
                <td>{r.depth}</td>
                <td>{fmtDateTime(r.started_at)}</td>
                <td>{fmtDateTime(r.finished_at)}</td>
                <td className="small">{r.error}</td>
              </tr>
              {open === r.id && (
                <tr>
                  <td colSpan={7} style={{ background: '#fafbfc' }}>
                    <table className="table">
                      <thead>
                        <tr>
                          <th>צעד</th>
                          <th>פעולה</th>
                          <th>מצב</th>
                          <th>תנאי</th>
                          <th>מתוכנן ל</th>
                          <th>בוצע</th>
                          <th>שגיאה</th>
                        </tr>
                      </thead>
                      <tbody>
                        {steps.map((s) => (
                          <tr key={s.id}>
                            <td>{s.seq ?? '—'}</td>
                            <td>{s.action_type ? ACTIONS[s.action_type] ?? s.action_type : 'נמחקה'}</td>
                            <td>
                              <span className={`badge ${STEP_STATUS[s.status].cls}`}>{STEP_STATUS[s.status].label}</span>
                            </td>
                            <td>{s.condition_result === null ? '' : s.condition_result ? 'כן' : 'לא'}</td>
                            <td>{fmtDateTime(s.scheduled_for)}</td>
                            <td>{fmtDateTime(s.executed_at)}</td>
                            <td className="small">{s.error}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
          {!runs.length && (
            <tr>
              <td colSpan={7} className="muted">
                אין ריצות
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
