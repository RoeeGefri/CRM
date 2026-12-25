import { Router, type Request } from 'express';
import { requireAdmin } from '../auth/session.js';
import { background } from '../background.js';
import { AppError, badRequest } from '../errors.js';
import { validSignature } from '../whatsapp/meta.js';
import {
  conversation,
  inbox,
  linkConversation,
  listTemplates,
  hasLeads,
  processLeads,
  processWebhook,
  sendMessage,
  syncTemplates,
  verifyWebhook,
} from '../whatsapp/service.js';

// Meta calls these two without a login. The POST is checked by its signature.
export const whatsappWebhookRouter = Router();

whatsappWebhookRouter.get('/', async (req, res) => {
  const challenge = await verifyWebhook(req.query['hub.mode'], req.query['hub.verify_token'], req.query['hub.challenge']);
  if (challenge === null) res.sendStatus(403);
  else res.type('text/plain').send(challenge);
});

whatsappWebhookRouter.post('/', async (req: Request & { rawBody?: Buffer }, res) => {
  if (!validSignature(req.rawBody ?? Buffer.from(''), req.get('x-hub-signature-256'))) {
    res.sendStatus(401);
    return;
  }
  const body = req.body;
  if (hasLeads(body)) {
    try {
      await processLeads(body);
    } catch (e) {
      console.error('meta lead', e);
      // no connection: trying again won't help. Anything else: 500, so Meta sends it again.
      if (!(e instanceof AppError)) {
        res.sendStatus(500);
        return;
      }
    }
  }
  // answer Meta right away, process in the background
  res.sendStatus(200);
  background('whatsapp webhook', () => processWebhook(body));
});

// Screens: every logged-in user, except template sync (admin).
export const whatsappRouter = Router();

whatsappRouter.get('/inbox', async (req, res) => {
  res.json(await inbox({ kind: String(req.query.filter ?? 'all'), customer_id: Number(req.query.customer_id) || undefined, channel: Number(req.query.channel) || undefined }));
});
whatsappRouter.get('/conversation', async (req, res) => {
  res.json(
    await conversation({
      customer_id: Number(req.query.customer_id) || undefined,
      phone: req.query.phone ? String(req.query.phone) : undefined,
      channel: Number(req.query.channel) || undefined,
      sender_id: req.query.sender_id ? String(req.query.sender_id) : undefined,
    }),
  );
});
whatsappRouter.post('/send', async (req, res) => {
  const b = req.body ?? {};
  if (!['text', 'template', 'buttons', 'document'].includes(b.kind)) throw badRequest('invalid_kind', 'סוג הודעה לא תקין');
  res.json(
    await sendMessage({
      channel: b.channel,
      customer_id: b.customer_id ?? null,
      phone: b.phone ?? null,
      sender_id: b.sender_id ?? null,
      kind: b.kind,
      text: b.text,
      template_id: b.template_id ?? null,
      variables: b.variables,
      buttons: b.buttons,
      document_url: b.document_url,
      sent_by_user_id: req.user!.id,
    }),
  );
});
whatsappRouter.post('/link', async (req, res) => {
  const b = req.body ?? {};
  res.json(await linkConversation({ phone: b.phone, channel: b.channel, sender_id: b.sender_id }, b));
});
whatsappRouter.get('/templates', async (req, res) => {
  res.json(await listTemplates(req.query.approved === '1'));
});
whatsappRouter.post('/templates/sync', requireAdmin, async (_req, res) => {
  res.json(await syncTemplates());
});
