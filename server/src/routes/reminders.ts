import { Router } from 'express';
import { addReminder, cancelReminder, myReminders, updateReminder } from '../reminders/service.js';
import { parseId } from './util.js';

// Reminders of the logged-in user only.
export const remindersRouter = Router();

remindersRouter.get('/', async (req, res) => {
  res.json(
    await myReminders(req.user!.id, {
      status: req.query.status ? String(req.query.status) : undefined,
      customer_id: Number(req.query.customer_id) || undefined,
      event_id: Number(req.query.event_id) || undefined,
    }),
  );
});
remindersRouter.post('/', async (req, res) => {
  res.status(201).json(await addReminder(req.user!.id, req.body ?? {}));
});
remindersRouter.patch('/:id', async (req, res) => {
  res.json(await updateReminder(req.user!.id, parseId(req.params.id), req.body ?? {}));
});
remindersRouter.post('/:id/cancel', async (req, res) => {
  res.json(await cancelReminder(req.user!.id, parseId(req.params.id)));
});
