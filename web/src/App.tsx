import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './components/Layout';
import Login from './pages/Login';
import Users from './pages/Users';
import Customers from './pages/Customers';
import CustomerPage from './pages/CustomerPage';
import Flows from './pages/Flows';
import Events from './pages/Events';
import Notifications from './pages/Notifications';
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
        <Route path="/customers" element={<Customers />} />
        <Route path="/customers/:id" element={<CustomerPage />} />
        <Route path="/events" element={<Events />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/events/:id" element={<EventPage />} />
        <Route path="/" element={<Navigate to="/customers" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
