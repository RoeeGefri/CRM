import { useEffect, useState } from 'react';
import { api } from '../api';
import { customerName, fmtDate, toLocalInput } from '../format';
import type { EventRow, Reminder } from '../types';
import CustomerPicker from './CustomerPicker';
import { ErrorBox, Field } from './ui';

export interface ReminderLinks {
  customer?: { id: number; name: string };
  eventId?: number;
}

function tomorrowMorning(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return toLocalInput(d);
}

// Add a reminder, or update an existing one. links = the customer / event of the page it was opened from.
export default function ReminderForm({ reminder, links, onSaved }: { reminder?: Reminder; links?: ReminderLinks; onSaved: () => void }) {
  const firstTime = reminder ? toLocalInput(new Date(reminder.remind_at)) : tomorrowMorning();
  const [notes, setNotes] = useState(reminder?.notes ?? '');
  const [at, setAt] = useState(firstTime);
  const [customer, setCustomer] = useState<{ id: number; name: string } | null>(
    reminder ? (reminder.customer_id ? { id: reminder.customer_id, name: reminder.customer_name ?? '' } : null) : links?.customer ?? null,
  );
  const [eventId, setEventId] = useState<number | null>(reminder ? reminder.event_id : links?.eventId ?? null);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    setEvents([]);
    if (customer) api.get<EventRow[]>(`/events/by-customer/${customer.id}`).then(setEvents, setError);
  }, [customer?.id]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const body: Record<string, unknown> = { notes, customer_id: customer?.id ?? null, event_id: eventId };
    // the time is sent only when it was changed: a new time returns the reminder to waiting
    if (!reminder || at !== firstTime) body.remind_at = at ? new Date(at).toISOString() : null;
    try {
      if (reminder) await api.patch(`/reminders/${reminder.id}`, body);
      else await api.post('/reminders', body);
      onSaved();
    } catch (err) {
      setError(err);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <Field label="מה להזכיר">
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} required autoFocus />
      </Field>
      <Field label="מתי">
        <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} required style={{ width: 'auto', alignSelf: 'flex-start' }} />
      </Field>
      {reminder && reminder.status !== 1 && <div className="small muted">מועד חדש מחזיר את התזכורת לממתינה.</div>}
      <div className="field">
        <span>לקוח (לא חובה)</span>
        {customer ? (
          <div className="row">
            <b>{customer.name}</b>
            <button
              type="button"
              className="link"
              onClick={() => {
                setCustomer(null);
                setEventId(null);
              }}
            >
              הסרה
            </button>
          </div>
        ) : (
          <CustomerPicker onPick={(c) => setCustomer({ id: c.id, name: customerName(c) })} />
        )}
      </div>
      {customer && (
        <Field label="אירוע של הלקוח (לא חובה)">
          <select value={eventId ?? ''} onChange={(e) => setEventId(Number(e.target.value) || null)}>
            <option value="">ללא</option>
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.flow_name} · {ev.current_state_name} · {fmtDate(ev.opened_date)}
              </option>
            ))}
          </select>
        </Field>
      )}
      <ErrorBox error={error} />
      <div className="form-actions">
        <button type="submit">{reminder ? 'שמירה' : 'הוספת תזכורת'}</button>
      </div>
    </form>
  );
}
