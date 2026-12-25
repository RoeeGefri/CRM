import { Router } from 'express';
import { requireAdmin } from '../auth/session.js';
import { getIntegrationPublic, saveIntegration } from '../integrations/service.js';
import { parseId } from './util.js';

// The connection settings, one per kind (admin only).
export const integrationsRouter = Router();
integrationsRouter.use(requireAdmin);

integrationsRouter.get('/:kind', async (req, res) => {
  res.json(await getIntegrationPublic(parseId(req.params.kind)));
});
integrationsRouter.put('/:kind', async (req, res) => {
  res.json(await saveIntegration(parseId(req.params.kind), req.body ?? {}));
});
