import { Router } from 'express';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { AppError } from '../errors.js';
import { linkLead, listLeads, receiveGoogleLead, receiveSiteLead } from '../leads/service.js';
import { parseId } from './util.js';

// Called without a login: Google Ads (checked by its key) and the site's server (checked by SITE_LEAD_SECRET).
export const leadsIntakeRouter = Router();

// Google expects 200 with {} for a good lead, 4XX when it should not try again and 5XX when it should.
leadsIntakeRouter.post('/google', async (req, res) => {
  await receiveGoogleLead(req.body ?? {});
  res.json({});
});

function siteAuthorized(header: string | undefined): boolean {
  const a = Buffer.from(header ?? '');
  const b = Buffer.from(`Bearer ${config.siteLeadSecret}`);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
leadsIntakeRouter.post('/site', async (req, res) => {
  if (!config.siteLeadSecret) throw new AppError(404, 'not_found', 'לא נמצא');
  if (!siteAuthorized(req.get('authorization'))) throw new AppError(401, 'unauthorized', 'אין הרשאה');
  await receiveSiteLead(req.body ?? {});
  res.status(201).json({ ok: true });
});

// Screens: every logged-in user.
export const leadsRouter = Router();

leadsRouter.get('/', async (req, res) => {
  res.json(
    await listLeads({
      form_type: Number(req.query.form_type) || undefined,
      source: Number(req.query.source) || undefined,
      unassigned: req.query.unassigned === '1',
      customer_id: Number(req.query.customer_id) || undefined,
    }),
  );
});
leadsRouter.post('/:id/link', async (req, res) => {
  res.json(await linkLead(parseId(req.params.id), req.body ?? {}));
});
