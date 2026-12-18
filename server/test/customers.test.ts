import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { pool } from '../src/db.js';
import { loginAs, makeUser, resetDb } from './helpers.js';
import { normalizePhone } from '../src/phone.js';

beforeEach(resetDb);
afterAll(() => pool.end());

async function user() {
  await makeUser('dana@gmail.com');
  return loginAs('dana@gmail.com');
}

const dani = {
  first_name: 'דני',
  last_name: 'כהן',
  id_number: '123456782',
  phone: '050-1234567',
  city: 'חיפה',
};

describe('stage 1: customers', () => {
  it('phone normalization (Q14)', () => {
    expect(normalizePhone('050-1234567')).toBe('972501234567');
    expect(normalizePhone('+972 50 123 4567')).toBe('972501234567');
    expect(normalizePhone('00972501234567')).toBe('972501234567');
    expect(normalizePhone('972501234567')).toBe('972501234567');
  });

  it('create customer: system id and created date, phone stored international', async () => {
    const a = await user();
    const r = await a.post('/api/customers').send(dani);
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ first_name: 'דני', phone: '972501234567', id_number: '123456782' });
    expect(r.body.id).toBeGreaterThan(0);
    expect(r.body.created_at).toBeTruthy();
  });

  it('create without id_number works; duplicate id_number is an error', async () => {
    const a = await user();
    expect((await a.post('/api/customers').send({ first_name: 'א', last_name: 'ב' })).status).toBe(201);
    expect((await a.post('/api/customers').send({ first_name: 'ג', last_name: 'ד' })).status).toBe(201);
    await a.post('/api/customers').send(dani);
    const dup = await a.post('/api/customers').send({ ...dani, first_name: 'אחר' });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('id_number_exists');
  });

  it('validation', async () => {
    const a = await user();
    expect((await a.post('/api/customers').send({ first_name: 'x' })).status).toBe(400);
    expect((await a.post('/api/customers').send({ ...dani, email: 'bad' })).status).toBe(400);
    expect((await a.post('/api/customers').send({ ...dani, birth_date: '2020-13-45' })).status).toBe(400);
    expect((await a.post('/api/customers').send({ ...dani, gender: 7 })).status).toBe(400);
  });

  it('update customer: changes fields and updated date; duplicate id_number = error and nothing changes', async () => {
    const a = await user();
    const c = (await a.post('/api/customers').send(dani)).body;
    const other = (await a.post('/api/customers').send({ first_name: 'רות', last_name: 'לוי', id_number: '999' })).body;
    await new Promise((r) => setTimeout(r, 10));
    const u = await a.patch(`/api/customers/${c.id}`).send({ phone: '052-7654321' });
    expect(u.status).toBe(200);
    expect(u.body.phone).toBe('972527654321');
    expect(new Date(u.body.updated_at).getTime()).toBeGreaterThan(new Date(c.updated_at).getTime());
    const bad = await a.patch(`/api/customers/${other.id}`).send({ id_number: '123456782', city: 'אילת' });
    expect(bad.status).toBe(409);
    const still = await a.get(`/api/customers/${other.id}`);
    expect(still.body.city).toBeNull();
    // keeping your own id_number is fine
    expect((await a.patch(`/api/customers/${c.id}`).send({ id_number: '123456782' })).status).toBe(200);
  });

  it('search: all filters must match', async () => {
    const a = await user();
    await a.post('/api/customers').send(dani);
    await a.post('/api/customers').send({ first_name: 'משה', last_name: 'כהן', city: 'תל אביב' });
    await a.post('/api/customers').send({ first_name: 'רות', last_name: 'לוי', city: 'חיפה' });
    const s = (filters: unknown) => a.post('/api/customers/search').send({ filters });
    expect((await s([{ field: 'last_name', value: 'כהן' }])).body).toHaveLength(2);
    const both = (await s([{ field: 'last_name', value: 'כהן' }, { field: 'city', value: 'חיפה' }])).body;
    expect(both).toHaveLength(1);
    expect(both[0].first_name).toBe('דני');
    expect((await s([{ field: 'id_number', value: '123456782' }])).body).toHaveLength(1);
    expect((await s([{ field: 'phone', value: '0501234567' }])).body).toHaveLength(1);
    expect((await s([])).body).toHaveLength(3);
    expect((await s([{ field: 'password', value: 'x' }])).status).toBe(400);
  });

  it('not found', async () => {
    const a = await user();
    expect((await a.get('/api/customers/999')).status).toBe(404);
    expect((await a.patch('/api/customers/999').send({ city: 'x' })).status).toBe(404);
  });
});
