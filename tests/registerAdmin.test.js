import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const users = [];
vi.mock('../db/store.js', () => ({
  store: {
    listUsers: async () => users,
    findUserByEmail: async (email) => users.find((u) => u.email === email) || null,
    findUserById: async (id) => users.find((u) => u.id === id) || null,
    addUser: async (row) => {
      const id = users.length + 1;
      users.push({ id, active: true, ...row });
      return id;
    },
    appendAuditLog: async () => {},
    createSession: async () => {},
  },
}));

const { authRouter } = await import('../routes/auth.js');

let server;
let url;
const register = (email) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'Test', email, password: 'secret123' }),
});

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', authRouter);
  await new Promise((resolve) => { server = app.listen(0, '127.0.0.1', resolve); });
  url = `http://127.0.0.1:${server.address().port}/api/auth/register-admin`;
});
afterAll(() => new Promise((resolve) => { server.close(resolve); }));
beforeEach(() => { users.length = 0; });

describe('register-admin', () => {
  it('creates the first admin on an empty database', async () => {
    const res = await register('first@example.com');
    expect(res.status).toBe(201);
    expect(users).toHaveLength(1);
    expect(users[0].role).toBe('admin');
  });

  it('refuses everyone once a user exists', async () => {
    users.push({ id: 1, email: 'staff@example.com', role: 'user', active: true });
    const res = await register('intruder@example.com');
    expect(res.status).toBe(403);
    expect(users).toHaveLength(1);
  });
});
