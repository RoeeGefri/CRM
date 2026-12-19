import {
  CUSTOMER_FIELD_OPTIONS,
  EVENT_FIELD_OPTIONS,
  OPERATORS,
  SOURCES,
  type Condition,
} from '../../automationMeta';
import type { FlowFull } from '../../types';

// A list of conditions joined by AND / OR. Used for the trigger and for IF actions.
export default function ConditionsEditor({
  conditions,
  logic,
  onChange,
  sources,
  flow,
  steps,
}: {
  conditions: Condition[];
  logic: number;
  onChange: (c: Condition[], logic: number) => void;
  sources: number[];
  flow: FlowFull | null;
  steps: number[];
}) {
  const set = (i: number, c: Partial<Condition>) =>
    onChange(
      conditions.map((x, j) => (j === i ? { ...x, ...c } : x)),
      logic,
    );
  const add = () =>
    onChange([...conditions, { source: sources[0], field_name: 'first_name', step_seq: null, operator: 1, value: '' }], logic);

  return (
    <div className="conds">
      {conditions.length > 1 && (
        <div className="row small">
          <span>חיבור:</span>
          <select value={logic} onChange={(e) => onChange(conditions, Number(e.target.value))} style={{ width: 'auto' }}>
            <option value={1}>וגם (כל התנאים)</option>
            <option value={2}>או (אחד מהתנאים)</option>
          </select>
        </div>
      )}
      {conditions.map((c, i) => (
        <div className="cond" key={i}>
          <select
            value={c.source}
            onChange={(e) => {
              const source = Number(e.target.value);
              set(i, {
                source,
                field_name: source === 1 ? 'first_name' : source === 2 ? 'opened_date' : null,
                step_seq: source === 4 || source === 5 ? steps[0] ?? null : null,
                value: source === 4 ? 'success' : source === 8 || source === 9 ? 'yes' : '',
              });
            }}
          >
            {sources.map((s) => (
              <option key={s} value={s}>
                {SOURCES[s]}
              </option>
            ))}
          </select>
          {(c.source === 1 || c.source === 2) && (
            <select value={c.field_name ?? ''} onChange={(e) => set(i, { field_name: e.target.value })}>
              {(c.source === 1 ? CUSTOMER_FIELD_OPTIONS : EVENT_FIELD_OPTIONS).map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          )}
          {(c.source === 4 || c.source === 5) && (
            <select value={c.step_seq ?? ''} onChange={(e) => set(i, { step_seq: Number(e.target.value) })}>
              {steps.map((s) => (
                <option key={s} value={s}>
                  צעד {s}
                </option>
              ))}
            </select>
          )}
          <select value={c.operator} onChange={(e) => set(i, { operator: Number(e.target.value) })}>
            {Object.entries(OPERATORS)
              .filter(([k]) => (c.source !== 3 && c.source !== 8 && c.source !== 9) || k === '1' || k === '2')
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
          </select>
          {c.operator !== 5 && c.operator !== 6 && (
            <>
              {c.source === 3 ? (
                <select value={c.value ?? ''} onChange={(e) => set(i, { value: e.target.value })}>
                  <option value="">בחירה…</option>
                  {flow?.states.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              ) : c.source === 8 ? (
                <select value={c.value ?? 'yes'} onChange={(e) => set(i, { value: e.target.value })}>
                  <option value="yes">ענה</option>
                  <option value="no">לא ענה</option>
                </select>
              ) : c.source === 9 ? (
                <select value={c.value ?? 'yes'} onChange={(e) => set(i, { value: e.target.value })}>
                  <option value="yes">יש</option>
                  <option value="no">אין</option>
                </select>
              ) : c.source === 4 ? (
                <select value={c.value ?? ''} onChange={(e) => set(i, { value: e.target.value })}>
                  <option value="success">הצליח</option>
                  <option value="failed">נכשל</option>
                </select>
              ) : (
                <input value={c.value ?? ''} onChange={(e) => set(i, { value: e.target.value })} placeholder="ערך" />
              )}
            </>
          )}
          <button
            className="ghost"
            title="הסרת תנאי"
            onClick={() =>
              onChange(
                conditions.filter((_, j) => j !== i),
                logic,
              )
            }
          >
            ✕
          </button>
        </div>
      ))}
      <button className="secondary" onClick={add}>
        + תנאי
      </button>
    </div>
  );
}
