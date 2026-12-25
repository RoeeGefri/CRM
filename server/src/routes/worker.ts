import { Router } from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { tick } from '../automations/engine.js';

// POST /api/worker/tick: fires due reminders, runs time-based triggers, timed-out waits and due steps once.
// Called every minute by a scheduler (Supabase pg_cron) where no server runs all the time (Vercel).
// Needs "Authorization: Bearer <CRON_SECRET>"; without CRON_SECRET set the endpoint does not exist.
export const workerRouter = Router();

function authorized(header: string | undefined): boolean {
  if (!config.cronSecret) return false;
  const a = Buffer.from(header ?? '');
  const b = Buffer.from(`Bearer ${config.cronSecret}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

workerRouter.post('/tick', async (req, res) => {
  if (!config.cronSecret) {
    res.status(404).json({ error: 'not_found', message: 'לא נמצא' });
    return;
  }
  if (!authorized(req.get('authorization'))) {
    res.status(401).json({ error: 'unauthorized', message: 'אין הרשאה' });
    return;
  }
  res.json(await tick());
});
