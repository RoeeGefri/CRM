import { useNavigate, useParams } from 'react-router-dom';
import ReminderList from '../components/ReminderList';

// The user's own reminders. /reminders/:id opens one of them (the click on its notification).
export default function Reminders() {
  const nav = useNavigate();
  const { id } = useParams();
  return (
    <ReminderList heading={<h2>תזכורות</h2>} openId={Number(id) || undefined} onOpened={() => id && nav('/reminders', { replace: true })} />
  );
}
