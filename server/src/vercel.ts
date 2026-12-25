// Entry for Vercel (the Digital Frame site): the whole API as one serverless function, api/crm.mjs,
// built by `npm run build:vercel`. vercel.json rewrites /admin/crm/api/<path> to /api/crm?p=<path>.
// Nothing runs between requests: the timers of a normal server are replaced by POST /api/worker/tick,
// called every minute by Supabase pg_cron. Work after a response is kept alive with waitUntil.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { waitUntil } from '@vercel/functions';

// Settings on Vercel carry a CRM_ prefix (CRM_DATABASE_URL, CRM_SESSION_SECRET...), so they never
// mix with the site's own variables. They are copied to the plain names before the app loads.
for (const [k, v] of Object.entries(process.env)) {
  if (k.startsWith('CRM_') && v !== undefined) process.env[k.slice(4)] = v;
}

const { setBackgroundRunner } = await import('./background.js');
const { createApp } = await import('./app.js');
const { toAppUrl } = await import('./vercel-url.js');

setBackgroundRunner((work) => waitUntil(work()));
const app = createApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  req.url = toAppUrl(req.url ?? '/');
  return (app as unknown as (req: IncomingMessage, res: ServerResponse) => void)(req, res);
}
