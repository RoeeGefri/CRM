import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import dagre from '@dagrejs/dagre';
import { api, ApiError } from '../api';
import ActionParams from '../components/automation/ActionParams';
import ConditionsEditor from '../components/automation/ConditionsEditor';
import AutomationRuns from '../components/automation/AutomationRuns';
import { ErrorBox, Field, Modal } from '../components/ui';
import {
  ACTIONS,
  CUSTOMER_DATE_FIELDS,
  CUSTOMER_FIELD_OPTIONS,
  EVENT_ONLY_ACTIONS,
  CONTACT_ONLY_ACTIONS,
  TRIGGERS,
  defaultParams,
  type Action,
  type AutomationDef,
} from '../automationMeta';
import { CHANNEL, LEAD_FORM, LEAD_SOURCE } from '../types';
import { useGraphNodes } from '../components/graphNodes';
import type { Flow, FlowFull, UserOption } from '../types';

// ---------- graph nodes ----------

type NodeData = { title: string; subtitle?: string; kind: 'trigger' | 'action' | 'if' | 'end' | 'finish'; selected?: boolean; thenLeft?: boolean };

function GraphNode({ data }: NodeProps<Node<NodeData>>) {
  const cls = `gnode ${data.kind}${data.selected ? ' selected' : ''}`;
  return (
    <div className={cls}>
      {data.kind !== 'trigger' && <Handle type="target" position={Position.Top} />}
      <div className="gtitle">{data.title}</div>
      {data.subtitle && <div className="gsub">{data.subtitle}</div>}
      {data.kind === 'if' ? (
        <>
          {/* "yes" on the side where its target was laid out (right by default, RTL), so the lines don't cross */}
          <Handle type="source" id="then" position={Position.Bottom} style={{ left: data.thenLeft ? '30%' : '70%', background: '#2e7d32' }} />
          <Handle type="source" id="else" position={Position.Bottom} style={{ left: data.thenLeft ? '70%' : '30%', background: '#c62828' }} />
        </>
      ) : data.kind === 'finish' || data.kind === 'end' ? null : (
        <Handle type="source" id="next" position={Position.Bottom} />
      )}
    </div>
  );
}
const nodeTypes = { g: GraphNode };

const W = 230;
const H = 70;

function layout(nodes: Node[], edges: Edge[]): Node[] {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: 'TB', nodesep: 50, ranksep: 70 });
  g.setDefaultEdgeLabel(() => ({}));
  nodes.forEach((n) => g.setNode(n.id, { width: n.data.kind === 'finish' ? 90 : W, height: n.data.kind === 'finish' ? 40 : H }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);
  return nodes.map((n) => {
    const p = g.node(n.id);
    const w = n.data.kind === 'finish' ? 90 : W;
    const h = n.data.kind === 'finish' ? 40 : H;
    return { ...n, position: { x: p.x - w / 2, y: p.y - h / 2 } };
  });
}

// ---------- helpers ----------

const sorted = (actions: Action[]) => [...actions].sort((a, b) => a.seq - b.seq);
const nextInOrder = (actions: Action[], seq: number) => sorted(actions).find((a) => a.seq > seq)?.seq ?? null;

function summary(a: Action, users: UserOption[], flowCache: Record<number, FlowFull>, flow: FlowFull | null): string {
  const p = a.params ?? {};
  const stateName = (f: FlowFull | null | undefined, id: number) => f?.states.find((s) => s.id === id)?.name ?? '?';
  const userName = (id: number) => users.find((u) => u.id === id)?.full_name ?? `#${id}`;
  switch (a.action_type) {
    case 1:
      return `${CUSTOMER_FIELD_OPTIONS.find((f) => f.value === p.field)?.label ?? p.field} = ${p.value ?? ''}`;
    case 2:
      return p.to_state ? `← ${stateName(flow, p.to_state)}` : 'לא נבחר מצב';
    case 3:
      return p.flow ? flowCache[p.flow]?.name ?? '' : 'לא נבחרה סדרה';
    case 4:
      return `${p.to ?? ''} · ${p.subject ?? ''}`;
    case 7:
      return `${p.user === 'owner' ? 'לאחראי' : userName(p.user)}: ${p.text ?? ''}`;
    case 8:
      return `${p.method} ${p.url}`;
    case 9:
      return `${p.amount} ${{ minutes: 'דקות', hours: 'שעות', days: 'ימים' }[p.unit as string] ?? ''}`;
    case 10:
      return `${a.conditions.length} תנאים · ${a.condition_logic === 2 ? 'או' : 'וגם'}`;
    case 11:
      return p.mode === 'fixed' ? userName(p.user) : p.mode === 'round_robin' ? 'לפי תור' : 'הכי מעט פתוחים';
    case 12:
      return p.result === 'failed' ? `נכשלה: ${p.message ?? ''}` : 'הצליחה';
    case 5:
      return { text: 'טקסט', template: 'תבנית', buttons: 'כפתורים', document: 'מסמך' }[p.kind as string] + (p.text ? `: ${p.text}` : '');
    case 13:
      return `עד ${p.amount} ${{ minutes: 'דקות', hours: 'שעות', days: 'ימים' }[p.unit as string] ?? ''}`;
    default:
      return '';
  }
}

// ---------- the page ----------

export default function AutomationEditor() {
  const { id } = useParams();
  const [def, setDef] = useState<AutomationDef | null>(null);
  const [dirty, setDirty] = useState(false);
  const [selected, setSelected] = useState<'trigger' | number>('trigger');
  const [flows, setFlows] = useState<Flow[]>([]);
  const [flowCache, setFlowCache] = useState<Record<number, FlowFull>>({});
  const [users, setUsers] = useState<UserOption[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [okMsg, setOkMsg] = useState('');
  const [loopWarn, setLoopWarn] = useState<{ cycles: string[][]; retry: () => Promise<void> } | null>(null);
  const [tab, setTab] = useState<'graph' | 'runs'>('graph');
  const moved = useRef<Record<string, { x: number; y: number }>>({});

  useEffect(() => {
    api.get<AutomationDef>(`/automations/${id}`).then(setDef, setError);
    api.get<Flow[]>('/flows').then(async (fs) => {
      setFlows(fs);
      const all = await Promise.all(fs.map((f) => api.get<FlowFull>(`/flows/${f.id}`)));
      setFlowCache(Object.fromEntries(all.map((f) => [f.id, f])));
    }, setError);
    api.get<UserOption[]>('/users/options').then(setUsers, () => {});
  }, [id]);

  const update = useCallback((fn: (d: AutomationDef) => AutomationDef) => {
    setDef((d) => (d ? fn(d) : d));
    setDirty(true);
    setOkMsg('');
  }, []);
  const updateAction = (seq: number, patch: Partial<Action>) =>
    update((d) => ({ ...d, actions: d.actions.map((a) => (a.seq === seq ? { ...a, ...patch } : a)) }));

  const flow = def?.flow_id ? flowCache[def.flow_id] ?? null : null;
  const isEventTrigger = def?.trigger_type === 1 || def?.trigger_type === 2;

  // ----- graph -----
  const { nodes: computed, edges } = useMemo(() => {
    if (!def) return { nodes: [] as Node[], edges: [] as Edge[] };
    const acts = sorted(def.actions);
    const nodes: Node<NodeData>[] = [];
    const edges: Edge[] = [];
    let trigSub = '';
    if (def.trigger_type === 1) trigSub = flow?.name ?? 'בחירת סדרה';
    if (def.trigger_type === 2) trigSub = `${flow?.name ?? ''} · ${flow?.states.find((s) => s.id === def.state_id)?.name ?? 'בחירת מצב'}`;
    if (def.trigger_type === 4) trigSub = CUSTOMER_FIELD_OPTIONS.find((f) => f.value === def.field_name)?.label ?? 'בחירת שדה';
    if (def.trigger_type === 5)
      trigSub = `${CUSTOMER_DATE_FIELDS.find((f) => f.value === def.field_name)?.label ?? ''} ${def.offset_amount ?? 0} ${def.offset_unit === 1 ? 'שעות' : 'ימים'}`;
    if (def.trigger_type === 7)
      trigSub = [def.lead_form_type && LEAD_FORM[def.lead_form_type], def.lead_source && LEAD_SOURCE[def.lead_source]].filter(Boolean).join(' · ') || 'כל הפניות';
    if (def.trigger_type === 6) trigSub = `${def.channel ? CHANNEL[def.channel] : 'כל הערוצים'}${def.new_contacts_only ? ' · רק פונה חדש' : ''}`;
    if (def.conditions.length) trigSub += ` · ${def.conditions.length} תנאים`;
    nodes.push({ id: 'trigger', type: 'g', position: { x: 0, y: 0 }, data: { kind: 'trigger', title: `טריגר: ${TRIGGERS[def.trigger_type]}`, subtitle: trigSub, selected: selected === 'trigger' } });
    let finishN = 0;
    const finish = (from: string, handle: string, label?: string, color?: string) => {
      const fid = `finish-${finishN++}`;
      nodes.push({ id: fid, type: 'g', position: { x: 0, y: 0 }, data: { kind: 'finish', title: 'סיום' }, selectable: false });
      edges.push({ id: `${from}-${handle}-end`, source: from, sourceHandle: handle, target: fid, label, style: { stroke: color ?? '#999' }, markerEnd: { type: MarkerType.ArrowClosed, color: color ?? '#999' }, data: { from, handle } });
    };
    if (acts.length) edges.push({ id: 'trigger-first', source: 'trigger', target: `a-${acts[0].seq}`, deletable: false, markerEnd: { type: MarkerType.ArrowClosed } });
    for (const a of acts) {
      const nid = `a-${a.seq}`;
      nodes.push({
        id: nid,
        type: 'g',
        position: { x: 0, y: 0 },
        data: {
          kind: a.action_type === 10 ? 'if' : a.action_type === 12 ? 'end' : 'action',
          title: `${a.seq}. ${ACTIONS[a.action_type] ?? `פעולה ${a.action_type}`}`,
          subtitle: summary(a, users, flowCache, flow),
          selected: selected === a.seq,
        },
      });
      if (a.action_type === 10) {
        for (const [handle, target, label, color] of [
          ['then', a.then_seq, 'כן', '#2e7d32'],
          ['else', a.else_seq, 'לא', '#c62828'],
        ] as const) {
          if (target !== null && acts.some((x) => x.seq === target)) {
            edges.push({ id: `${nid}-${handle}`, source: nid, sourceHandle: handle, target: `a-${target}`, label, style: { stroke: color }, labelStyle: { fill: color, fontWeight: 700 }, markerEnd: { type: MarkerType.ArrowClosed, color }, data: { from: nid, handle } });
          } else finish(nid, handle, label, color);
        }
      } else if (a.action_type !== 12) {
        if (a.next_seq !== null) {
          edges.push({ id: `${nid}-next`, source: nid, sourceHandle: 'next', target: `a-${a.next_seq}`, markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: '#2f5bea' }, data: { from: nid, handle: 'next' } });
        } else {
          const n = nextInOrder(acts, a.seq);
          if (n !== null) {
            edges.push({ id: `${nid}-order`, source: nid, sourceHandle: 'next', target: `a-${n}`, label: 'לפי הסדר', deletable: false, style: { strokeDasharray: '5 4', stroke: '#999' }, markerEnd: { type: MarkerType.ArrowClosed, color: '#999' } });
          } else finish(nid, 'next');
        }
      }
    }
    const laid = layout(nodes, edges).map((n) => (moved.current[n.id] ? { ...n, position: moved.current[n.id] } : n));
    const xOf = (id: string | undefined) => laid.find((n) => n.id === id)?.position.x;
    const withSides = laid.map((n) => {
      if (n.data.kind !== 'if') return n;
      const tx = xOf(edges.find((e) => e.source === n.id && e.sourceHandle === 'then')?.target);
      const ex = xOf(edges.find((e) => e.source === n.id && e.sourceHandle === 'else')?.target);
      return tx !== undefined && ex !== undefined && tx < ex ? { ...n, data: { ...n.data, thenLeft: true } } : n;
    });
    return { nodes: withSides, edges };
  }, [def, selected, users, flowCache, flow]);
  const { nodes, onNodesChange } = useGraphNodes(computed);

  const onConnect = (c: Connection) => {
    if (!def || !c.target?.startsWith('a-') || !c.source?.startsWith('a-')) return;
    const from = Number(c.source.slice(2));
    const to = Number(c.target.slice(2));
    const a = def.actions.find((x) => x.seq === from);
    if (!a) return;
    if (a.action_type === 10) updateAction(from, c.sourceHandle === 'else' ? { else_seq: to } : { then_seq: to });
    else if (a.action_type !== 12) updateAction(from, { next_seq: to });
  };

  const onEdgesDelete = (es: Edge[]) => {
    for (const e of es) {
      const d = e.data as { from?: string; handle?: string } | undefined;
      if (!d?.from) continue;
      const seq = Number(d.from.slice(2));
      if (d.handle === 'then') updateAction(seq, { then_seq: null });
      else if (d.handle === 'else') updateAction(seq, { else_seq: null });
      else updateAction(seq, { next_seq: null });
    }
  };

  // ----- actions -----
  function addAction(type: number) {
    if (!def) return;
    const seq = def.actions.length ? Math.max(...def.actions.map((a) => a.seq)) + 1 : 1;
    update((d) => ({
      ...d,
      actions: [
        ...d.actions,
        {
          seq,
          action_type: type,
          params: defaultParams(type, def.trigger_type),
          next_seq: null,
          on_failure: type === 10 ? null : 1,
          condition_logic: type === 10 ? 1 : null,
          then_seq: null,
          else_seq: null,
          conditions: type === 10 ? [{ source: 1, field_name: 'first_name', step_seq: null, operator: 6, value: null }] : [],
        },
      ],
    }));
    setSelected(seq);
  }

  function removeAction(seq: number) {
    update((d) => ({
      ...d,
      actions: d.actions
        .filter((a) => a.seq !== seq)
        .map((a) => ({
          ...a,
          next_seq: a.next_seq === seq ? null : a.next_seq,
          then_seq: a.then_seq === seq ? null : a.then_seq,
          else_seq: a.else_seq === seq ? null : a.else_seq,
          conditions: a.conditions.filter((c) => c.step_seq !== seq),
        })),
    }));
    setSelected('trigger');
  }

  function renumber(oldSeq: number, newSeq: number) {
    if (!def || !Number.isInteger(newSeq) || newSeq < 1 || def.actions.some((a) => a.seq === newSeq)) return;
    const fix = (v: number | null) => (v === oldSeq ? newSeq : v);
    update((d) => ({
      ...d,
      actions: d.actions.map((a) => ({
        ...a,
        seq: a.seq === oldSeq ? newSeq : a.seq,
        next_seq: fix(a.next_seq),
        then_seq: fix(a.then_seq),
        else_seq: fix(a.else_seq),
        conditions: a.conditions.map((c) => ({ ...c, step_seq: fix(c.step_seq) })),
      })),
    }));
    moved.current = {};
    setSelected(newSeq);
  }

  // ----- save / activate -----
  async function save(ack = false): Promise<void> {
    if (!def) return;
    setError(null);
    try {
      const saved = await api.put<AutomationDef>(`/automations/${id}${ack ? '?ack_loop=1' : ''}`, def);
      setDef(saved);
      setDirty(false);
      setOkMsg('נשמר');
      setLoopWarn(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'loop_detected') setLoopWarn({ cycles: e.body.cycles, retry: () => save(true) });
      else setError(e);
    }
  }

  async function setActive(active: boolean, ack = false): Promise<void> {
    if (!def) return;
    setError(null);
    try {
      if (dirty) await save();
      const d = await api.post<AutomationDef>(`/automations/${id}/active`, { active, ack_loop: ack });
      setDef(d);
      setLoopWarn(null);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'loop_detected') setLoopWarn({ cycles: e.body.cycles, retry: () => setActive(active, true) });
      else setError(e);
    }
  }

  if (!def) return error ? <ErrorBox error={error} /> : <div className="loading">טוען…</div>;
  const sel = selected === 'trigger' ? null : def.actions.find((a) => a.seq === selected) ?? null;
  const seqs = sorted(def.actions).map((a) => a.seq);
  const availableActions = Object.entries(ACTIONS).filter(
    ([k]) => (isEventTrigger || !EVENT_ONLY_ACTIONS.has(Number(k))) && (def.trigger_type === 6 || def.trigger_type === 7 || !CONTACT_ONLY_ACTIONS.has(Number(k))),
  );

  return (
    <div className="editor">
      <div className="small">
        <Link to="/automations">אוטומציות</Link> /
      </div>
      <div className="page-head">
        <h2>{def.name}</h2>
        <div className="actions">
          {def.is_active ? <span className="badge green">פעילה</span> : <span className="badge gray">לא פעילה</span>}
          <div className="tabs">
            <button className={tab === 'graph' ? '' : 'secondary'} onClick={() => setTab('graph')}>
              גרף
            </button>
            <button className={tab === 'runs' ? '' : 'secondary'} onClick={() => setTab('runs')}>
              ריצות
            </button>
          </div>
          <button className="secondary" onClick={() => setActive(!def.is_active)}>
            {def.is_active ? 'כיבוי' : 'הפעלה'}
          </button>
          <button disabled={!dirty} onClick={() => save()}>
            שמירה
          </button>
          {okMsg && <span className="small muted">{okMsg}</span>}
        </div>
      </div>
      <ErrorBox error={error} />
      {def.loop_ack_at && <div className="warn small">הופעלה למרות לולאה בין אוטומציות.</div>}

      {tab === 'runs' ? (
        <AutomationRuns automationId={def.id} actions={def.actions} />
      ) : (
        <div className="editor-body">
          <div className="panel card">
            {sel === null ? (
              <TriggerPanel def={def} flows={flows} flow={flow} update={update} isEventTrigger={isEventTrigger} />
            ) : (
              <div className="form">
                <div className="row">
                  <h3 style={{ margin: 0 }}>צעד</h3>
                  <input
                    type="number"
                    defaultValue={sel.seq}
                    key={sel.seq}
                    style={{ width: 70 }}
                    onBlur={(e) => renumber(sel.seq, Number(e.target.value))}
                    title="מספר הצעד. הצעד הראשון בריצה הוא בעל המספר הנמוך"
                  />
                  <span className="spacer" />
                  <button className="danger" onClick={() => removeAction(sel.seq)}>
                    מחיקה
                  </button>
                </div>
                <Field label="סוג פעולה">
                  <select
                    value={sel.action_type}
                    onChange={(e) => {
                      const t = Number(e.target.value);
                      updateAction(sel.seq, {
                        action_type: t,
                        params: defaultParams(t, def.trigger_type),
                        on_failure: t === 10 ? null : sel.on_failure ?? 1,
                        condition_logic: t === 10 ? 1 : null,
                        next_seq: t === 10 ? null : sel.next_seq,
                        then_seq: null,
                        else_seq: null,
                        conditions: t === 10 ? [{ source: 1, field_name: 'first_name', step_seq: null, operator: 6, value: null }] : [],
                      });
                    }}
                  >
                    {availableActions.map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </Field>
                <ActionParams
                  action={sel}
                  onChange={(params) => updateAction(sel.seq, { params })}
                  flow={flow}
                  flows={flows}
                  flowCache={flowCache}
                  users={users}
                  trigger={def.trigger_type}
                />
                {sel.action_type === 10 ? (
                  <>
                    <ConditionsEditor
                      conditions={sel.conditions}
                      logic={sel.condition_logic ?? 1}
                      onChange={(conditions, logic) => updateAction(sel.seq, { conditions, condition_logic: logic })}
                      sources={isEventTrigger ? [1, 2, 3, 4, 5, 6, 7, 8, 9] : [1, 4, 5, 6, 7, 8, 9]}
                      flow={flow}
                      steps={seqs}
                    />
                    <StepSelect label="אם כן, עבור לצעד" value={sel.then_seq} seqs={seqs} self={sel.seq} onChange={(v) => updateAction(sel.seq, { then_seq: v })} emptyLabel="סיום הריצה" />
                    <StepSelect label="אם לא, עבור לצעד" value={sel.else_seq} seqs={seqs} self={sel.seq} onChange={(v) => updateAction(sel.seq, { else_seq: v })} emptyLabel="סיום הריצה" />
                  </>
                ) : (
                  sel.action_type !== 12 && (
                    <>
                      <StepSelect label="הצעד הבא" value={sel.next_seq} seqs={seqs} self={sel.seq} onChange={(v) => updateAction(sel.seq, { next_seq: v })} emptyLabel="לפי הסדר" />
                      <Field label="בכישלון">
                        <select value={sel.on_failure ?? 1} onChange={(e) => updateAction(sel.seq, { on_failure: Number(e.target.value) })}>
                          <option value={1}>הריצה נכשלת</option>
                          <option value={2}>ממשיכים לצעד הבא</option>
                        </select>
                      </Field>
                    </>
                  )
                )}
                <button className="link" onClick={() => setSelected('trigger')}>
                  ← חזרה לטריגר
                </button>
              </div>
            )}
          </div>
          <div className="canvas-wrap">
            <div className="canvas-toolbar">
              <select
                value=""
                onChange={(e) => e.target.value && addAction(Number(e.target.value))}
                style={{ width: 'auto' }}
              >
                <option value="">+ הוספת פעולה…</option>
                {availableActions.map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <span className="small muted">גוררים מהנקודה שבתחתית צעד אל צעד אחר כדי לחבר. בוחרים חץ ולוחצים Delete כדי להסיר.</span>
            </div>
            <div className="canvas" dir="ltr">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                onConnect={onConnect}
                onEdgesDelete={onEdgesDelete}
                onNodeClick={(_e, n) => {
                  if (n.id === 'trigger') setSelected('trigger');
                  else if (n.id.startsWith('a-')) setSelected(Number(n.id.slice(2)));
                }}
                onNodeDragStop={(_e, n) => {
                  moved.current[n.id] = n.position;
                }}
                onNodesChange={onNodesChange}
                fitView
                defaultEdgeOptions={{ type: 'smoothstep' }}
                deleteKeyCode={['Delete', 'Backspace']}
                proOptions={{ hideAttribution: true }}
              >
                <Background />
                <Controls showInteractive={false} />
              </ReactFlow>
            </div>
          </div>
        </div>
      )}

      {loopWarn && (
        <Modal title="נמצאה לולאה בין אוטומציות" onClose={() => setLoopWarn(null)}>
          <p>הפעולות של האוטומציה יכולות להפעיל שוב את עצמן דרך אוטומציות אחרות:</p>
          <ul>
            {loopWarn.cycles.map((c, i) => (
              <li key={i}>{c.join(' ← ')}</li>
            ))}
          </ul>
          <p className="small muted">בזמן ריצה, שרשרת עמוקה מהעומק המקסימלי בהגדרות נעצרת עם שגיאה.</p>
          <div className="form-actions">
            <button className="danger" onClick={() => loopWarn.retry()}>
              להמשיך בכל זאת
            </button>
            <button className="secondary" onClick={() => setLoopWarn(null)}>
              ביטול
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function StepSelect({
  label,
  value,
  seqs,
  self,
  onChange,
  emptyLabel,
}: {
  label: string;
  value: number | null;
  seqs: number[];
  self: number;
  onChange: (v: number | null) => void;
  emptyLabel: string;
}) {
  return (
    <Field label={label}>
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
        <option value="">{emptyLabel}</option>
        {seqs.map((s) => (
          <option key={s} value={s}>
            צעד {s}
            {s === self ? ' (עצמו)' : ''}
          </option>
        ))}
      </select>
    </Field>
  );
}

function TriggerPanel({
  def,
  flows,
  flow,
  update,
  isEventTrigger,
}: {
  def: AutomationDef;
  flows: Flow[];
  flow: FlowFull | null;
  update: (fn: (d: AutomationDef) => AutomationDef) => void;
  isEventTrigger: boolean;
}) {
  const set = (patch: Partial<AutomationDef>) => update((d) => ({ ...d, ...patch }));
  return (
    <div className="form">
      <Field label="שם">
        <input value={def.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="תיאור">
        <textarea value={def.description ?? ''} onChange={(e) => set({ description: e.target.value })} />
      </Field>
      <h3 style={{ margin: '6px 0 0' }}>טריגר</h3>
      <Field label="מתי מתחילה ריצה">
        <select
          value={def.trigger_type}
          onChange={(e) => {
            const t = Number(e.target.value);
            set({
              trigger_type: t,
              flow_id: t === 1 || t === 2 ? def.flow_id : null,
              state_id: null,
              field_name: t === 4 ? 'notes' : t === 5 ? 'birth_date' : null,
              offset_amount: t === 5 ? 0 : null,
              offset_unit: t === 5 ? 2 : null,
              conditions: t === 1 || t === 2 ? def.conditions : def.conditions.filter((c) => c.source === 1 || c.source === 9),
              new_contacts_only: t === 6 ? def.new_contacts_only : false,
              channel: t === 6 ? def.channel : null,
              lead_form_type: t === 7 ? def.lead_form_type : null,
              lead_source: t === 7 ? def.lead_source : null,
            });
          }}
        >
          {Object.entries(TRIGGERS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </Field>
      {isEventTrigger && (
        <Field label="סדרה">
          <select value={def.flow_id ?? ''} onChange={(e) => set({ flow_id: Number(e.target.value) || null, state_id: null })}>
            <option value="">בחירה…</option>
            {flows.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {def.trigger_type === 2 && (
        <Field label="מצב">
          <select value={def.state_id ?? ''} onChange={(e) => set({ state_id: Number(e.target.value) || null })}>
            <option value="">בחירה…</option>
            {flow?.states.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {def.trigger_type === 4 && (
        <Field label="השדה">
          <select value={def.field_name ?? ''} onChange={(e) => set({ field_name: e.target.value })}>
            {CUSTOMER_FIELD_OPTIONS.filter((f) => !['id', 'created_at', 'updated_at'].includes(f.value)).map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      {def.trigger_type === 5 && (
        <>
          <Field label="שדה תאריך">
            <select value={def.field_name ?? ''} onChange={(e) => set({ field_name: e.target.value })}>
              {CUSTOMER_DATE_FIELDS.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </Field>
          <div className="row">
            <input type="number" value={def.offset_amount ?? 0} onChange={(e) => set({ offset_amount: Number(e.target.value) })} style={{ width: 90 }} />
            <select value={def.offset_unit ?? 2} onChange={(e) => set({ offset_unit: Number(e.target.value) })} style={{ width: 'auto' }}>
              <option value={1}>שעות</option>
              <option value={2}>ימים</option>
            </select>
          </div>
          <div className="small muted">שלילי = לפני, חיובי = אחרי. תאריך לידה נספר כל שנה.</div>
        </>
      )}
      {def.trigger_type === 6 && (
        <Field label="ערוץ">
          <select value={def.channel ?? ''} onChange={(e) => set({ channel: Number(e.target.value) || null })}>
            <option value="">כל הערוצים</option>
            {Object.entries(CHANNEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
      )}
      {def.trigger_type === 6 && (
        <label className="check">
          <input type="checkbox" checked={def.new_contacts_only} onChange={(e) => set({ new_contacts_only: e.target.checked })} />
          רק פונה שאינו מוכר
        </label>
      )}
      {def.trigger_type === 7 && (
        <>
          <Field label="איפה מילא">
            <select value={def.lead_form_type ?? ''} onChange={(e) => set({ lead_form_type: Number(e.target.value) || null })}>
              <option value="">כל הטפסים</option>
              {Object.entries(LEAD_FORM).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Field label="מקור">
            <select value={def.lead_source ?? ''} onChange={(e) => set({ lead_source: Number(e.target.value) || null })}>
              <option value="">כל המקורות</option>
              {Object.entries(LEAD_SOURCE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        </>
      )}
      <div className="field">
        <span>תנאים להתחלת ריצה</span>
        <ConditionsEditor
          conditions={def.conditions}
          logic={def.condition_logic}
          onChange={(conditions, logic) => set({ conditions, condition_logic: logic })}
          sources={isEventTrigger ? [1, 2, 3, 9] : def.trigger_type === 6 ? [1, 6, 7, 9] : [1, 9]}
          flow={flow}
          steps={[]}
        />
      </div>
      <Field label="מקסימום צעדים לריצה">
        <input type="number" min={1} value={def.max_steps_per_run} onChange={(e) => set({ max_steps_per_run: Number(e.target.value) })} />
      </Field>
    </div>
  );
}
