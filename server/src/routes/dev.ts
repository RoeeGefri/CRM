import { Router } from 'express';
import { AppError, badRequest } from '../errors.js';
import { normalizePhone } from '../phone.js';
import { receiveLead } from '../leads/service.js';
import { CHANNEL, receiveChatEcho, receiveChatMessage, receiveEcho, receiveMessage } from '../whatsapp/service.js';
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

// from = the customer: a phone on WhatsApp, any id on Instagram and Facebook.
// echo = the business wrote it to them, in the phone / the Instagram or Facebook app.
devRouter.post('/message', async (req, res) => {
  const b = req.body ?? {};
  const channel = Number(b.channel);
  const id = `dev:${Date.now()}`;
  const text = String(b.text ?? '');
  const from = String(b.from ?? '').trim();
  if (!from || !text.trim()) throw badRequest('required', 'חסר שולח או טקסט');
  let msg;
  if (channel === CHANNEL.WHATSAPP) {
    const m = { id, type: 'text', text: { body: text } };
    const phone = normalizePhone(from);
    msg = b.echo ? await receiveEcho({ ...m, to: phone }) : await receiveMessage({ ...m, from: phone }, b.name || null);
  } else {
    const message = { mid: id, text };
    msg = b.echo
      ? await receiveChatEcho(channel, { recipient: { id: from }, message })
      : await receiveChatMessage(channel, { sender: { id: from }, message }, b.name || null);
  }
  res.status(201).json(msg);
});
