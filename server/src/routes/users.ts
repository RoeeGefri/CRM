import { Router } from 'express';
import { requireAdmin } from '../auth/session.js';
import { addUser, listUsers, updateUser } from '../users/service.js';
import { parseId } from './util.js';

// User management: admin only (Q12).
export const usersRouter = Router();
usersRouter.use(requireAdmin);

usersRouter.get('/', async (_req, res) => {
  res.json(await listUsers());
});

usersRouter.post('/', async (req, res) => {
  res.status(201).json(await addUser(req.body ?? {}));
});

usersRouter.patch('/:id', async (req, res) => {
  res.json(await updateUser(req.user!, parseId(req.params.id), req.body ?? {}));
});
