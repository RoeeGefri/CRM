import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { pool } from '../src/db.js';
import { app, loginAs, makeUser, resetDb } from './helpers.js';
import { createFirstAdmin, googleLogin } from '../src/users/service.js';

beforeEach(resetDb);
afterAll(() => pool.end());

describe('stage 0: users', () => {
  it('create first admin works once', async () => {
    const admin = await createFirstAdmin('Roee', 'Roee@Gmail.com');
    expect(admin.email).toBe('roee@gmail.com');
    expect(admin.role).toBe(1);
    await expect(createFirstAdmin('Other', 'x@gmail.com')).rejects.toMatchObject({ code: 'admin_exists' });
  });

  it('google login: by email first time, stores google_sub, then by sub', async () => {
    await makeUser('dana@gmail.com');
    const u1 = await googleLogin('Dana@gmail.com', 'sub-1');
    expect(u1.google_sub).toBe('sub-1');
    expect(u1.last_login_at).not.toBeNull();
    // email changed at Google: still found by sub
    const u2 = await googleLogin('dana.new@gmail.com', 'sub-1');
    expect(u2.id).toBe(u1.id);
  });

  it('google login refused for unknown or inactive users', async () => {
    await expect(googleLogin('nobody@gmail.com', 's')).rejects.toMatchObject({ code: 'login_not_allowed' });
    await makeUser('off@gmail.com');
    await pool.query('UPDATE crm_user SET is_active = false');
    await expect(googleLogin('off@gmail.com', 's2')).rejects.toMatchObject({ code: 'login_not_allowed' });
  });

  it('google login refused when email is linked to another google account', async () => {
    await makeUser('dana@gmail.com');
    await googleLogin('dana@gmail.com', 'sub-1');
    await expect(googleLogin('dana@gmail.com', 'sub-2')).rejects.toMatchObject({ code: 'login_not_allowed' });
  });

  it('current user and logout', async () => {
    await makeUser('dana@gmail.com');
    const agent = await loginAs('dana@gmail.com');
    const me = await agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.email).toBe('dana@gmail.com');
    await agent.post('/api/auth/logout');
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('not logged in = 401', async () => {
    expect((await request(app).get('/api/users')).status).toBe(401);
  });

  it('deactivated user is kicked out on the next request', async () => {
    await makeUser('admin@test.com', 1);
    const dana = await makeUser('dana@gmail.com');
    const admin = await loginAs('admin@test.com');
    const agent = await loginAs('dana@gmail.com');
    expect((await agent.get('/api/auth/me')).status).toBe(200);
    const r = await admin.patch(`/api/users/${dana.id}`).send({ is_active: false });
    expect(r.status).toBe(200);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  });

  it('admin adds, updates and lists users; email lowercased and unique', async () => {
    await makeUser('admin@test.com', 1);
    const admin = await loginAs('admin@test.com');
    const add = await admin.post('/api/users').send({ full_name: 'דנה כהן', email: 'Dana@Gmail.com', role: 2 });
    expect(add.status).toBe(201);
    expect(add.body).toMatchObject({ email: 'dana@gmail.com', is_active: true, role: 2 });
    const dup = await admin.post('/api/users').send({ full_name: 'x', email: 'dana@gmail.com', role: 2 });
    expect(dup.status).toBe(409);
    const upd = await admin.patch(`/api/users/${add.body.id}`).send({ full_name: 'דנה לוי', role: 1 });
    expect(upd.body).toMatchObject({ full_name: 'דנה לוי', role: 1 });
    const list = await admin.get('/api/users');
    expect(list.body).toHaveLength(2);
  });

  it('bad input is rejected', async () => {
    await makeUser('admin@test.com', 1);
    const admin = await loginAs('admin@test.com');
    expect((await admin.post('/api/users').send({ full_name: 'x', email: 'bad', role: 2 })).status).toBe(400);
    expect((await admin.post('/api/users').send({ full_name: 'x', email: 'a@b.co', role: 3 })).status).toBe(400);
    expect((await admin.post('/api/users').send({ full_name: ' ', email: 'a@b.co', role: 2 })).status).toBe(400);
  });

  it('non-admin cannot manage users', async () => {
    await makeUser('dana@gmail.com');
    const agent = await loginAs('dana@gmail.com');
    expect((await agent.get('/api/users')).status).toBe(403);
    expect((await agent.post('/api/users').send({ full_name: 'x', email: 'x@x.com', role: 2 })).status).toBe(403);
  });

  it('admin cannot deactivate or demote themselves', async () => {
    const me = await makeUser('admin@test.com', 1);
    const admin = await loginAs('admin@test.com');
    expect((await admin.patch(`/api/users/${me.id}`).send({ is_active: false })).status).toBe(400);
    expect((await admin.patch(`/api/users/${me.id}`).send({ role: 2 })).status).toBe(400);
    expect((await admin.patch(`/api/users/${me.id}`).send({ full_name: 'New' })).status).toBe(200);
  });
  it('dev login only from localhost: refused through a tunnel or another host', async () => {
    await makeUser('dev@example.com', 1);
    const ok = await request(app).post('/api/auth/dev-login').send({ email: 'dev@example.com' });
    expect(ok.status).toBe(200);
    const tunnel = await request(app).post('/api/auth/dev-login').set('X-Forwarded-For', '203.0.113.9').send({ email: 'dev@example.com' });
    expect(tunnel.status).toBe(404);
    const cf = await request(app).post('/api/auth/dev-login').set('Cf-Connecting-Ip', '203.0.113.9').send({ email: 'dev@example.com' });
    expect(cf.status).toBe(404);
    const host = await request(app).post('/api/auth/dev-login').set('Host', 'abc.trycloudflare.com').send({ email: 'dev@example.com' });
    expect(host.status).toBe(404);
    expect((await request(app).get('/api/auth/config').set('Host', 'abc.trycloudflare.com')).body.devLogin).toBe(false);
    expect((await request(app).get('/api/auth/config')).body.devLogin).toBe(true);
  });
});
