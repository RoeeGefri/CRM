import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './components/Layout';
import Login from './pages/Login';
import Users from './pages/Users';
import Home from './pages/Home';

export default function App() {
  const { user, isAdmin } = useAuth();
  if (user === undefined) return <div className="loading">טוען…</div>;
  if (!user) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        {isAdmin && <Route path="/users" element={<Users />} />}
        <Route path="/" element={<Home />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
