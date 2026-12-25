import express, { type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from './errors.js';
import { requireUser } from './auth/session.js';
import { authRouter } from './routes/auth.js';
import { usersRouter } from './routes/users.js';
import { customersRouter } from './routes/customers.js';
import { flowsRouter } from './routes/flows.js';
import { eventsRouter } from './routes/events.js';
import { notificationsRouter } from './routes/notifications.js';
import { remindersRouter } from './routes/reminders.js';
import { leadsIntakeRouter, leadsRouter } from './routes/leads.js';
import { integrationsRouter } from './routes/integrations.js';
import { devRouter } from './routes/dev.js';
import { automationsRouter } from './routes/automations.js';
import { registerAutomationHooks } from './automations/engine.js';
import { registerLeadAutomations } from './leads/automation.js';
import { registerWhatsAppAutomations } from './whatsapp/automation.js';
import { whatsappRouter, whatsappWebhookRouter } from './routes/whatsapp.js';
import { workerRouter } from './routes/worker.js';

export function createApp() {
  registerAutomationHooks();
  registerWhatsAppAutomations();
  registerLeadAutomations();
  const app = express();
  // rawBody is kept for the WhatsApp webhook signature check
  app.use(express.json({ limit: '1mb', verify: (req, _res, buf) => ((req as any).rawBody = buf) }));
  app.use(cookieParser());

  app.use('/api/auth', authRouter);
  app.use('/api/whatsapp/webhook', whatsappWebhookRouter);
  app.use('/api/worker', workerRouter);
  app.use('/api/leads', leadsIntakeRouter);
  // Everything below needs a logged-in, active user.
  app.use('/api', requireUser);
  app.use('/api/users', usersRouter);
  app.use('/api/customers', customersRouter);
  app.use('/api/flows', flowsRouter);
  app.use('/api/events', eventsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/reminders', remindersRouter);
  app.use('/api/leads', leadsRouter);
  app.use('/api/integrations', integrationsRouter);
  app.use('/api/dev', devRouter);
  app.use('/api/automations', automationsRouter);
  app.use('/api/whatsapp', whatsappRouter);

  app.use('/api', (_req, _res, next) => next(new AppError(404, 'not_found', 'לא נמצא')));

  // In production the server also serves the built web app.
  const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (fs.existsSync(web)) {
    app.use(express.static(web));
    app.get(/^(?!\/api).*/, (_req, res) => res.sendFile(path.join(web, 'index.html')));
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    if ((err as { type?: string })?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'bad_json', message: 'בקשה לא תקינה' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'server_error', message: 'שגיאת שרת' });
  });
  return app;
}
