import { Router } from 'express';
import { requireAdmin } from '../auth/session.js';
import {
  createAutomation,
  getDefinition,
  getSettings,
  listAutomations,
  saveAutomation,
  setActive,
  updateSettings,
} from '../automations/definition.js';
import { listRuns, runSteps } from '../automations/engine.js';
import { AppError } from '../errors.js';
import { parseId } from './util.js';

// Automations and system settings: admin only (Q12).
export const automationsRouter = Router();
automationsRouter.use(requireAdmin);

automationsRouter.get('/settings', async (_req, res) => {
  res.json(await getSettings());
});
automationsRouter.put('/settings', async (req, res) => {
  res.json(await updateSettings(req.body ?? {}));
});

automationsRouter.get('/', async (_req, res) => {
  res.json(await listAutomations());
});
automationsRouter.post('/', async (req, res) => {
  res.status(201).json(await createAutomation(req.body ?? {}));
});
automationsRouter.get('/runs/:id/steps', async (req, res) => {
  res.json(await runSteps(parseId(req.params.id)));
});
automationsRouter.get('/:id', async (req, res) => {
  res.json(await getDefinition(parseId(req.params.id)));
});
automationsRouter.put('/:id', async (req, res) => {
  res.json(await saveAutomation(parseId(req.params.id), req.body ?? {}, req.user!.id, req.query.ack_loop === '1'));
});
automationsRouter.post('/:id/active', async (req, res) => {
  res.json(await setActive(parseId(req.params.id), req.body?.active === true, req.user!.id, req.body?.ack_loop === true));
});
automationsRouter.get('/:id/runs', async (req, res) => {
  res.json(await listRuns(parseId(req.params.id)));
});

// A loop warning carries the cycles so the screen can show them.
automationsRouter.use((err: unknown, _req: any, res: any, next: any) => {
  if (err instanceof AppError && err.code === 'loop_detected') {
    res.status(409).json({ error: err.code, message: err.message, cycles: (err as any).cycles });
    return;
  }
  next(err);
});
