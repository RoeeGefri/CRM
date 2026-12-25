import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { fmtDateTime, fmtPhone } from '../format';
import { LEAD_FORM, LEAD_SOURCE, type Lead } from '../types';
import LinkCustomer from './LinkCustomer';
import { ErrorBox, Modal } from './ui';

export default function LeadTable({ leads, onChanged, showCustomer = true }: { leads: Lead[]; onChanged: () => void; showCustomer?: boolean }) {
  const [linking, setLinking] = useState<Lead | null>(null);
  const [error, setError] = useState<unknown>(null);

  return (
    <>
      <table className="table">
        <thead>
          <tr>
            <th>מתי</th>
            <th>איפה מילא</th>
            <th>מקור</th>
            <th>קמפיין</th>
            <th>שם</th>
            <th>פרטים</th>
            <th>מה כתב</th>
            {showCustomer && <th>לקוח</th>}
          </tr>
        </thead>
        <tbody>
          {leads.map((l) => (
            <tr key={l.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(l.created_at)}</td>
              <td>{LEAD_FORM[l.form_type]}</td>
              <td>
                <span className={`badge ${l.source === 3 ? 'gray' : ''}`}>{LEAD_SOURCE[l.source]}</span>
              </td>
              <td>{l.campaign}</td>
              <td>{l.name}</td>
              <td>
                {l.phone && (
                  <div dir="ltr" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {fmtPhone(l.phone)}
                  </div>
                )}
                {l.email && <div className="small muted">{l.email}</div>}
              </td>
              <td style={{ whiteSpace: 'pre-wrap', maxWidth: 320 }}>{l.message}</td>
              {showCustomer && (
                <td>
                  {l.customer_id ? (
                    <Link to={`/customers/${l.customer_id}`}>{l.customer_name}</Link>
                  ) : (
                    <button
                      className="link"
                      onClick={() => {
                        setError(null);
                        setLinking(l);
                      }}
                    >
                      שיוך ללקוח
                    </button>
                  )}
                </td>
              )}
            </tr>
          ))}
          {!leads.length && (
            <tr>
              <td colSpan={8} className="muted">
                אין פניות
              </td>
            </tr>
          )}
        </tbody>
      </table>
      {linking && (
        <Modal title={`פנייה של ${linking.name ?? fmtPhone(linking.phone) ?? ''}`} onClose={() => setLinking(null)}>
          <LinkCustomer
            name={linking.name ?? ''}
            onLink={async (body) => {
              setError(null);
              try {
                await api.post(`/leads/${linking.id}/link`, body);
                setLinking(null);
                onChanged();
              } catch (e) {
                setError(e);
              }
            }}
          />
          <p className="small muted">לקוח חדש נוצר עם הטלפון והמייל מהפנייה.</p>
          <ErrorBox error={error} />
        </Modal>
      )}
    </>
  );
}
