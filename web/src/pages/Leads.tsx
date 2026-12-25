import { useEffect, useState } from 'react';
import { api } from '../api';
import { FakeLead } from '../components/DevTools';
import LeadTable from '../components/LeadTable';
import { ErrorBox, PageHead } from '../components/ui';
import { LEAD_FORM, LEAD_SOURCE, type Lead } from '../types';

// פניות: every form that was filled, the newest first.
export default function Leads() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [form, setForm] = useState('');
  const [source, setSource] = useState('');
  const [unassigned, setUnassigned] = useState(false);

  const load = () =>
    api.get<Lead[]>(`/leads?form_type=${form}&source=${source}${unassigned ? '&unassigned=1' : ''}`).then(setLeads, setError);
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [form, source, unassigned]);

  return (
    <div>
      <PageHead title="פניות">
        <FakeLead onDone={load} />
      </PageHead>
      <ErrorBox error={error} />
      <div className="row" style={{ marginBottom: 14 }}>
        <select value={form} onChange={(e) => setForm(e.target.value)} style={{ width: 'auto' }} aria-label="איפה מילא">
          <option value="">כל הטפסים</option>
          {Object.entries(LEAD_FORM).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value)} style={{ width: 'auto' }} aria-label="מקור">
          <option value="">כל המקורות</option>
          {Object.entries(LEAD_SOURCE).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={unassigned} onChange={(e) => setUnassigned(e.target.checked)} />
          רק לא משויכות
        </label>
      </div>
      <LeadTable leads={leads} onChanged={load} />
    </div>
  );
}
