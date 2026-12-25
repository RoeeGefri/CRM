import { Router } from 'express';
import { markAllRead, myNotifications, openNotification, unreadCount } from '../notifications/service.js';
import { parseId } from './util.js';

// Notifications of the logged-in user only. They are created by automations (action 7) and reminders, not from a screen.
export const notificationsRouter = Router();

notificationsRouter.get('/', async (req, res) => {
  res.json(await myNotifications(req.user!.id, Number(req.query.limit) || 50));
});
notificationsRouter.get('/unread-count', async (req, res) => {
  res.json({ count: await unreadCount(req.user!.id) });
});
notificationsRouter.post('/:id/open', async (req, res) => {
  res.json(await openNotification(req.user!.id, parseId(req.params.id)));
});
notificationsRouter.post('/read-all', async (req, res) => {
  res.json({ marked: await markAllRead(req.user!.id) });
});
