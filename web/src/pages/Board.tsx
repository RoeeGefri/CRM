import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import NewReminder from '../components/NewReminder';
import { ErrorBox, PageHead } from '../components/ui';
import { fmtDate } from '../format';
import type { EventRow, Flow, FlowFull, FlowState } from '../types';

const LAST_FLOW = 'crm.board.flow';

// States ordered by distance from a start state (start first), the rest at the end.
function orderStates(flow: FlowFull): FlowState[] {
  const level = new Map<number, number>();
  const queue: number[] = [];
  for (const s of flow.states) if (s.is_start) {
    level.set(s.id, 0);
    queue.push(s.id);
  }
  while (queue.length) {
    const cur = queue.shift()!;
    for (const t of flow.transitions) {
      if (t.from_state_id === cur && !level.has(t.to_state_id)) {
        level.set(t.to_state_id, level.get(cur)! + 1);
        queue.push(t.to_state_id);
      }
    }
  }
  const far = 1e6;
  return [...flow.states].sort(
    (a, b) =>
      Number(a.is_end) - Number(b.is_end) ||
      (level.get(a.id) ?? far) - (level.get(b.id) ?? far) ||
      a.id - b.id,
  );
}

// לוח אירועים: the events of one flow in columns by current state. Drag a card to move the event
// (מעבר מצב); only states with a transition from the current state accept it.
export default function Board() {
  const { flowId } = useParams();
  const nav = useNavigate();
  const [flows, setFlows] = useState<Flow[]>([]);
  const [flow, setFlow] = useState<FlowFull | null>(null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [owner, setOwner] = useState('');
  const [dragging, setDragging] = useState<EventRow | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [remind, setRemind] = useState<EventRow | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api.get<Flow[]>('/flows').then((fs) => {
      setFlows(fs);
      if (!flowId && fs.length) {
        const last = Number(localStorage.getItem(LAST_FLOW));
        const pick = fs.find((f) => f.id === last) ?? fs.find((f) => f.is_active) ?? fs[0];
        nav(`/board/${pick.id}`, { replace: true });
      }
    }, setError);
  }, []);

  const load = () => {
    if (!flowId) return;
    setError(null);
    api.get<FlowFull>(`/flows/${flowId}`).then(setFlow, setError);
    api.post<EventRow[]>('/events/search', { filters: [{ field: 'flow_id', value: flowId }], limit: 5000 }).then(setEvents, setError);
  };
  useEffect(() => {
    if (flowId) localStorage.setItem(LAST_FLOW, flowId);
    setFlow(null);
    setEvents([]);
    setOwner('');
    load();
  }, [flowId]);

  const states = useMemo(() => (flow ? orderStates(flow) : []), [flow]);
  const owners = useMemo(() => {
    const m = new Map<number, string>();
    for (const e of events) if (e.owner_user_id) m.set(e.owner_user_id, e.owner_name ?? '');
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [events]);
  const shown = events.filter((e) => !owner || (owner === 'none' ? !e.owner_user_id : String(e.owner_user_id) === owner));

  const allowed = (e: EventRow, stateId: number) =>
    !!flow?.transitions.some((t) => t.from_state_id === e.current_state_id && t.to_state_id === stateId);

  async function drop(stateId: number) {
    const e = dragging;
    setDragging(null);
    setOver(null);
    if (!e || e.current_state_id === stateId || !allowed(e, stateId)) return;
    const state = states.find((s) => s.id === stateId)!;
    const before = events;
    // Show the move right away; put it back if the server refuses.
    setEvents((list) =>
      list.map((x) =>
        x.id === e.id ? { ...x, current_state_id: stateId, current_state_name: state.name, current_state_is_end: state.is_end } : x,
      ),
    );
    setBusy(e.id);
    try {
      await api.post(`/events/${e.id}/move`, { to_state_id: stateId });
      const updated = await api.get<EventRow>(`/events/${e.id}`);
      setEvents((list) => list.map((x) => (x.id === e.id ? { ...x, ...updated, id: e.id } : x)));
    } catch (err) {
      setEvents(before);
      setError(err);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="board-page">
      <PageHead title="לוח אירועים">
        <select value={flowId ?? ''} onChange={(ev) => nav(`/board/${ev.target.value}`)}>
          {flows.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
              {f.is_active ? '' : ' (לא פעילה)'}
            </option>
          ))}
        </select>
        <select value={owner} onChange={(ev) => setOwner(ev.target.value)}>
          <option value="">כל האחראים</option>
          <option value="none">ללא אחראי</option>
          {owners.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <button className="secondary" onClick={load}>
          רענון
        </button>
      </PageHead>
      <ErrorBox error={error} />
      <NewReminder
        links={remind && { customer: { id: remind.customer_id, name: remind.customer_name }, eventId: remind.id }}
        onClose={() => setRemind(null)}
      />
      {!flows.length && <div className="muted">אין סדרות עדיין.</div>}
      {flow && <p className="small muted" style={{ marginTop: 0 }}>גוררים כרטיס לעמודה אחרת כדי להעביר את האירוע. רק מצבים שיש אליהם מעבר מהמצב הנוכחי מקבלים אותו.</p>}
      {flow && (
        <div className="board">
          {states.map((s) => {
            const cards = shown.filter((e) => e.current_state_id === s.id);
            const canDrop = dragging ? dragging.current_state_id !== s.id && allowed(dragging, s.id) : false;
            const cls = ['board-col'];
            if (dragging && dragging.current_state_id !== s.id) cls.push(canDrop ? 'can-drop' : 'no-drop');
            if (over === s.id && canDrop) cls.push('over');
            return (
              <section
                key={s.id}
                className={cls.join(' ')}
                onDragOver={(ev) => {
                  if (!canDrop) return;
                  ev.preventDefault();
                  setOver(s.id);
                }}
                onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
                onDrop={(ev) => {
                  ev.preventDefault();
                  drop(s.id);
                }}
              >
                <header className={`board-head${s.is_start ? ' start' : ''}${s.is_end ? ' end' : ''}`}>
                  <span className="board-title">
                    {s.is_start && <span title="מצב התחלה">▶ </span>}
                    {s.is_end && <span title="מצב סיום">■ </span>}
                    {s.name}
                  </span>
                  <span className="board-count">{cards.length}</span>
                </header>
                <div className="board-cards">
                  {cards.map((e) => (
                    <article
                      key={e.id}
                      className={`board-card${busy === e.id ? ' busy' : ''}${dragging?.id === e.id ? ' dragging' : ''}`}
                      draggable={busy !== e.id}
                      onDragStart={(ev) => {
                        ev.dataTransfer.effectAllowed = 'move';
                        ev.dataTransfer.setData('text/plain', String(e.id));
                        setDragging(e);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                      onClick={() => nav(`/events/${e.id}`)}
                    >
                      <div className="board-card-title">
                        <Link to={`/customers/${e.customer_id}`} onClick={(ev) => ev.stopPropagation()}>
                          {e.customer_name}
                        </Link>
                        <span className="board-card-side">
                          <span className="muted small">#{e.id}</span>
                          <button
                            className="ghost"
                            title="תזכורת חדשה"
                            aria-label={`תזכורת חדשה: ${e.customer_name}`}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setRemind(e);
                            }}
                          >
                            ⏰
                          </button>
                        </span>
                      </div>
                      <div className="board-card-meta">
                        <span>נפתח {fmtDate(e.opened_date)}</span>
                        <span className={e.owner_name ? '' : 'muted'}>{e.owner_name ?? 'ללא אחראי'}</span>
                      </div>
                    </article>
                  ))}
                  {!cards.length && <div className="board-empty">{canDrop ? 'שחררו כאן' : 'אין אירועים'}</div>}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
