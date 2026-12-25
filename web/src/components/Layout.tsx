import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth';
import { ROLE_LABEL } from '../types';
import Bell from './Bell';

// Menu items are added stage by stage.
export const NAV: { to: string; label: string; admin?: boolean }[] = [
  { to: '/customers', label: 'לקוחות' },
  { to: '/events', label: 'אירועים' },
  { to: '/board', label: 'לוח אירועים' },
  { to: '/leads', label: 'פניות' },
  { to: '/reminders', label: 'תזכורות' },
  { to: '/whatsapp', label: 'וואטסאפ' },
  { to: '/flows', label: 'סדרות', admin: true },
  { to: '/automations', label: 'אוטומציות', admin: true },
  { to: '/connections', label: 'חיבורים', admin: true },
  { to: '/users', label: 'משתמשים', admin: true },
];

export default function Layout() {
  const { user, logout, isAdmin } = useAuth();
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">CRM</div>
        <nav>
          <Bell />
          {/* Partners (Digital Frame) are managed in the business system, so no users screen */}
          {NAV.filter((n) => (!n.admin || isAdmin) && !(n.to === '/users' && user?.partner_id)).map((n) => (
            <NavLink key={n.to} to={n.to}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="me">
          <div>{user?.full_name}</div>
          <div className="small muted">{user && ROLE_LABEL[user.role]}</div>
          <button className="link" onClick={logout}>
            יציאה
          </button>
        </div>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
