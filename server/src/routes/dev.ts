import { Router } from 'express';
import { AppError } from '../errors.js';
import { receiveLead } from '../leads/service.js';
import { devLoginAllowed } from './auth.js';

// Fake leads and messages, to try the screens and the automations without Google and Meta.
// Works only where the dev login works: DEV_LOGIN=true, localhost, never in production.
export const devRouter = Router();
devRouter.use((req, _res, next) => {
  if (!devLoginAllowed(req)) throw new AppError(404, 'not_found', 'לא נמצא');
  next();
});

devRouter.post('/lead', async (req, res) => {
  const b = req.body ?? {};
  res.status(201).json(
    await receiveLead({
      form_type: Number(b.form_type),
      source: Number(b.source),
      campaign: b.campaign,
      name: b.name,
      phone: b.phone,
      email: b.email,
      message: b.message,
      external_id: Number(b.form_type) === 1 ? null : `dev:${Date.now()}`,
    }),
  );
});
