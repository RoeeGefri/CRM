// A list of filters: field + value each. All must match (AND), as in חיפוש לקוח / חיפוש אירועים.
export interface FilterDef {
  key: string;
  label: string;
  kind?: 'text' | 'date' | 'select';
  options?: { value: string; label: string }[];
}
export interface Filter {
  field: string;
  value: string;
}

export default function Filters({
  defs,
  filters,
  onChange,
}: {
  defs: FilterDef[];
  filters: Filter[];
  onChange: (f: Filter[]) => void;
}) {
  const update = (i: number, f: Filter) => onChange(filters.map((x, j) => (j === i ? f : x)));
  return (
    <div className="filters">
      {filters.map((f, i) => {
        const def = defs.find((d) => d.key === f.field) ?? defs[0];
        return (
          <div className="filter-row" key={i}>
            <select value={f.field} onChange={(e) => update(i, { field: e.target.value, value: '' })}>
              {defs.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </select>
            <span className="muted">=</span>
            {def.kind === 'select' ? (
              <select value={f.value} onChange={(e) => update(i, { ...f, value: e.target.value })}>
                <option value="">—</option>
                {def.options?.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type={def.kind === 'date' ? 'date' : 'text'}
                value={f.value}
                onChange={(e) => update(i, { ...f, value: e.target.value })}
              />
            )}
            <button className="ghost" onClick={() => onChange(filters.filter((_, j) => j !== i))} title="הסרת סינון">
              ✕
            </button>
          </div>
        );
      })}
      <div>
        <button className="secondary" onClick={() => onChange([...filters, { field: defs[0].key, value: '' }])}>
          + סינון
        </button>
      </div>
    </div>
  );
}
