import { Router } from 'express';
import { requireAdmin } from '../auth/session.js';
import {
  addState,
  addTransition,
  createFlow,
  getFlowFull,
  listFlows,
  possibleTransitions,
  removeState,
  removeTransition,
  updateFlow,
  updateState,
  validateFlow,
} from '../flows/service.js';
import { parseId } from './util.js';

// Reading flows: everyone (events need them). Changing flows: admin only (Q12).
export const flowsRouter = Router();

flowsRouter.get('/', async (_req, res) => {
  res.json(await listFlows());
});
flowsRouter.get('/:id', async (req, res) => {
  res.json(await getFlowFull(parseId(req.params.id)));
});
flowsRouter.get('/states/:id/next', async (req, res) => {
  res.json(await possibleTransitions(parseId(req.params.id)));
});
flowsRouter.get('/:id/validate', requireAdmin, async (req, res) => {
  res.json(await validateFlow(parseId(req.params.id)));
});

flowsRouter.post('/', requireAdmin, async (req, res) => {
  res.status(201).json(await createFlow(req.body ?? {}));
});
flowsRouter.patch('/:id', requireAdmin, async (req, res) => {
  res.json(await updateFlow(parseId(req.params.id), req.body ?? {}));
});
flowsRouter.post('/:id/states', requireAdmin, async (req, res) => {
  res.status(201).json(await addState(parseId(req.params.id), req.body ?? {}));
});
flowsRouter.patch('/states/:id', requireAdmin, async (req, res) => {
  res.json(await updateState(parseId(req.params.id), req.body ?? {}));
});
flowsRouter.delete('/states/:id', requireAdmin, async (req, res) => {
  res.json(await removeState(parseId(req.params.id)));
});
flowsRouter.post('/:id/transitions', requireAdmin, async (req, res) => {
  res.status(201).json(await addTransition(parseId(req.params.id), req.body ?? {}));
});
flowsRouter.delete('/transitions/:id', requireAdmin, async (req, res) => {
  res.json(await removeTransition(parseId(req.params.id)));
});
