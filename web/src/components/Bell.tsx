import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { api } from '../api';

// The bell with the unread count (מספר שלא נקראו). Refreshes every 30 seconds and after reading.
const listeners = new Set<() => void>();
export const notifyBell = () => listeners.forEach((f) => f());

export default function Bell() {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const load = () =>
      api.get<{ count: number }>('/notifications/unread-count').then((r) => setCount(r.count), () => {});
    load();
    listeners.add(load);
    const t = setInterval(load, 30000);
    return () => {
      listeners.delete(load);
      clearInterval(t);
    };
  }, []);
  return (
    <NavLink to="/notifications">
      <span>🔔 התראות</span>
      {count > 0 && <span className="count">{count}</span>}
    </NavLink>
  );
}
