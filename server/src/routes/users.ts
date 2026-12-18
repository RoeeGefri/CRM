import { Router } from 'express';
import { requireAdmin } from '../auth/session.js';
import { activeUserOptions, addUser, listUsers, updateUser } from '../users/service.js';
import { parseId } from './util.js';

// User management: admin only (Q12).
export const usersRouter = Router();

// Active users (id and name) for choosing an event owner. Everyone may change an owner, so everyone
// needs this short list. See QUESTIONS.md U2.
usersRouter.get('/options', async (_req, res) => {
  res.json(await activeUserOptions());
});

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
