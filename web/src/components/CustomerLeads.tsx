import { useEffect, useState } from 'react';
import { api } from '../api';
import type { Lead } from '../types';
import LeadTable from './LeadTable';

// The customer's leads, on the customer page. Hidden when there are none.
export default function CustomerLeads({ customerId }: { customerId: number }) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const load = () => api.get<Lead[]>(`/leads?customer_id=${customerId}`).then(setLeads, () => {});
  useEffect(() => {
    load();
  }, [customerId]);
  if (!leads.length) return null;
  return (
    <div className="section">
      <h3>פניות</h3>
      <LeadTable leads={leads} onChanged={load} showCustomer={false} />
    </div>
  );
}
