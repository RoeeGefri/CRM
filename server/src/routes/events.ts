import { Router } from 'express';
import {
  changeOwner,
  customerEvents,
  eventHistory,
  getEvent,
  moveEvent,
  openEvent,
  searchEvents,
  undoLastStep,
} from '../events/service.js';
import { possibleTransitions } from '../flows/service.js';
import { parseId } from './util.js';

// Events, transitions and undo: every logged-in user (Q12).
export const eventsRouter = Router();

eventsRouter.post('/search', async (req, res) => {
  res.json(await searchEvents(req.body?.filters ?? [], req.body?.limit));
});
eventsRouter.get('/by-customer/:id', async (req, res) => {
  res.json(await customerEvents(parseId(req.params.id)));
});
eventsRouter.get('/:id', async (req, res) => {
  const event = await getEvent(parseId(req.params.id));
  res.json({ ...event, next_states: await possibleTransitions(event.current_state_id) });
});
eventsRouter.get('/:id/history', async (req, res) => {
  res.json(await eventHistory(parseId(req.params.id)));
});
eventsRouter.post('/', async (req, res) => {
  res.status(201).json((await openEvent(req.body ?? {}, req.user!.id)).event);
});
eventsRouter.post('/:id/move', async (req, res) => {
  res.json(await moveEvent(parseId(req.params.id), req.body?.to_state_id, req.user!.id));
});
eventsRouter.post('/:id/undo', async (req, res) => {
  res.json(await undoLastStep(parseId(req.params.id), req.user!.id));
});
eventsRouter.patch('/:id/owner', async (req, res) => {
  res.json(await changeOwner(parseId(req.params.id), req.body?.owner_user_id ?? null));
});
