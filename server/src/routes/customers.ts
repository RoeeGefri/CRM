import { Router } from 'express';
import { createCustomer, getCustomer, searchCustomers, updateCustomer } from '../customers/service.js';
import { parseId } from './util.js';

// Customers: every logged-in user (Q12).
export const customersRouter = Router();

customersRouter.post('/search', async (req, res) => {
  res.json(await searchCustomers(req.body?.filters ?? [], req.body?.limit));
});

customersRouter.get('/:id', async (req, res) => {
  res.json(await getCustomer(parseId(req.params.id)));
});

customersRouter.post('/', async (req, res) => {
  res.status(201).json(await createCustomer(req.body ?? {}));
});

customersRouter.patch('/:id', async (req, res) => {
  res.json((await updateCustomer(parseId(req.params.id), req.body ?? {})).customer);
});
