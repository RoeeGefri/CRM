import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './components/Layout';
import Login from './pages/Login';
import Users from './pages/Users';
import Customers from './pages/Customers';
import CustomerPage from './pages/CustomerPage';
import Flows from './pages/Flows';
import Events from './pages/Events';
import Board from './pages/Board';
import Notifications from './pages/Notifications';
import Reminders from './pages/Reminders';
import Automations from './pages/Automations';
import AutomationEditor from './pages/AutomationEditor';
import WhatsApp from './pages/WhatsApp';
import Connections from './pages/Connections';
import Leads from './pages/Leads';
import EventPage from './pages/EventPage';
import FlowPage from './pages/FlowPage';

export default function App() {
  const { user, isAdmin } = useAuth();
  if (user === undefined) return <div className="loading">טוען…</div>;
  if (!user) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        {isAdmin && <Route path="/users" element={<Users />} />}
        {isAdmin && <Route path="/flows" element={<Flows />} />}
        {isAdmin && <Route path="/flows/:id" element={<FlowPage />} />}
        {isAdmin && <Route path="/automations" element={<Automations />} />}
        {isAdmin && <Route path="/automations/:id" element={<AutomationEditor />} />}
        <Route path="/customers" element={<Customers />} />
        <Route path="/customers/:id" element={<CustomerPage />} />
        <Route path="/board" element={<Board />} />
        <Route path="/board/:flowId" element={<Board />} />
        <Route path="/events" element={<Events />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/reminders" element={<Reminders />} />
        <Route path="/reminders/:id" element={<Reminders />} />
        <Route path="/whatsapp" element={<WhatsApp />} />
        {isAdmin && <Route path="/connections" element={<Connections />} />}
        <Route path="/leads" element={<Leads />} />
        <Route path="/events/:id" element={<EventPage />} />
        <Route path="/" element={<Navigate to="/customers" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
