import { useAuth } from '../auth';

export default function Home() {
  const { user } = useAuth();
  return (
    <div>
      <h2>שלום {user?.full_name}</h2>
    </div>
  );
}
