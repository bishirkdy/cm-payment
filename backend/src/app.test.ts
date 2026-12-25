import {beforeAll, describe, expect, it} from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import {app} from './app.js';

beforeAll(() => { process.env.MONGODB_URI = 'mongodb://localhost:27017/cm-test'; process.env.WEB_ORIGIN = 'http://localhost:5173'; });

describe('unauthenticated boundary', () => {
  it('does not return profiles without a session', async () => {
    const response = await request(app).get('/api/v1/profiles');
    expect(response.status).toBe(401);
    expect(response.body.code).toBe('UNAUTHORIZED');
  });
  it('rejects cross-origin writes before attempting authentication', async () => {
    const response = await request(app).post('/api/v1/profiles').set('Origin', 'https://other.example').send({name: 'Test', mobile: '123'});
    expect(response.status).toBe(403);
    expect(response.body.code).toBe('ORIGIN_DENIED');
  });
  it('permits login requests but blocks persistent writes against the legacy source', async () => {
    const before = mongoose.connection.name;
    mongoose.connection.name = 'test';
    try {
      const login = await request(app).post('/api/v1/auth/login').set('Origin', 'http://localhost:5173').send({});
      expect(login.status).toBe(400);
      expect(login.body.code).toBe('INVALID_INPUT');
      const session = await request(app).get('/api/v1/auth/me');
      expect(session.status).toBe(401);
      const create = await request(app).post('/api/v1/profiles').set('Origin', 'http://localhost:5173').send({name: 'Test', mobile: '123'});
      expect(create.status).toBe(409);
      expect(create.body.code).toBe('LEGACY_READ_ONLY');
    } finally {mongoose.connection.name = before;}
  });
});
