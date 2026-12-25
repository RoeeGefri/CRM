import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { config } from '../src/config.js';
import { app, resetDb } from './helpers.js';
import { toAppUrl } from '../src/vercel-url.js';

describe('worker tick (Vercel: replaces the server timers)', () => {
  beforeAll(async () => {
    await resetDb();
  });
  afterAll(() => {
    config.cronSecret = '';
  });

  it('does not exist without CRON_SECRET', async () => {
    config.cronSecret = '';
    expect((await request(app).post('/api/worker/tick')).status).toBe(404);
  });

  it('needs the secret, then runs one round', async () => {
    config.cronSecret = 's3cret-value';
    expect((await request(app).post('/api/worker/tick')).status).toBe(401);
    expect((await request(app).post('/api/worker/tick').set('Authorization', 'Bearer wrong-value')).status).toBe(401);
    const res = await request(app).post('/api/worker/tick').set('Authorization', 'Bearer s3cret-value');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ reminders: 0, timeTriggers: 0, pending: 0, steps: 0 });
  });
});

describe('Vercel url mapping', () => {
  it('maps the site path and the rewritten path to the app routes', () => {
    expect(toAppUrl('/admin/crm/api/customers?search=a')).toBe('/api/customers?search=a');
    expect(toAppUrl('/api/crm?p=customers%2F5&x=1')).toBe('/api/customers/5?x=1');
    expect(toAppUrl('/api/crm?p=whatsapp/webhook&hub.mode=subscribe')).toBe('/api/whatsapp/webhook?hub.mode=subscribe');
    expect(toAppUrl('/api/auth/me')).toBe('/api/auth/me');
  });
});
