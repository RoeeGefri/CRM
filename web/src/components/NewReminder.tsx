import { useEffect, useState } from 'react';
import ReminderForm, { type ReminderLinks } from './ReminderForm';
import { Modal } from './ui';

// הוספת תזכורת from a customer page, an event page or a card on the board: the customer / event are already filled.
// Keep it mounted; links = null means closed.
export default function NewReminder({ links, onClose, onSaved }: { links: ReminderLinks | null; onClose: () => void; onSaved?: () => void }) {
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(t);
  }, [saved]);

  return (
    <>
      {links && (
        <Modal title="תזכורת חדשה" onClose={onClose}>
          <ReminderForm
            links={links}
            onSaved={() => {
              setSaved(true);
              onClose();
              onSaved?.();
            }}
          />
        </Modal>
      )}
      {saved && (
        <div className="toast" role="status">
          ✓ התזכורת נקבעה
        </div>
      )}
    </>
  );
}
