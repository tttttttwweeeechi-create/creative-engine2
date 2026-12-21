import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcryptjs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { createAuthEmailRouter } from './auth-email.mjs';

function createFakePool() {
  const user = {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'owner@example.test',
    password_hash: 'old-password-hash',
    token_version: 0,
    email_verified_at: null,
  };
  const tokens = new Map();
  const query = async (sql, values = []) => {
    if (sql.includes('SELECT id,email FROM ce_users WHERE email=$1')) {
      return user.email === values[0] ? { rowCount: 1, rows: [{ id: user.id, email: user.email }] } : { rowCount: 0, rows: [] };
    }
    if (sql.includes('DELETE FROM ce_auth_tokens WHERE user_id=$1')) {
      const [userId, purposeArg] = values;
      const purpose = purposeArg || (sql.includes("purpose='password_reset'") ? 'password_reset' : 'email_verification');
      for (const [hash, token] of tokens) if (token.user_id === userId && token.purpose === purpose) tokens.delete(hash);
      return { rowCount: 1, rows: [] };
    }
    if (sql.includes('INSERT INTO ce_auth_tokens')) {
      const [, userId, purpose, tokenHash, minutes] = values;
      tokens.set(tokenHash, { user_id: userId, purpose, expires_at: Date.now() + Number(minutes) * 60_000, consumed_at: null });
      return { rowCount: 1, rows: [] };
    }
    if (sql.includes('UPDATE ce_auth_tokens SET consumed_at=NOW()')) {
      const [tokenHash] = values;
      const token = tokens.get(tokenHash);
      const purpose = sql.includes("purpose='password_reset'") ? 'password_reset' : 'email_verification';
      if (!token || token.purpose !== purpose || token.consumed_at || token.expires_at <= Date.now()) return { rowCount: 0, rows: [] };
      token.consumed_at = Date.now();
      return { rowCount: 1, rows: [{ user_id: token.user_id }] };
    }
    if (sql.includes('UPDATE ce_users SET password_hash=$1,token_version=token_version+1')) {
      user.password_hash = values[0];
      user.token_version += 1;
      return { rowCount: 1, rows: [] };
    }
    if (sql.includes('UPDATE ce_users SET email_verified_at=NOW()')) {
      user.email_verified_at = new Date().toISOString();
      return { rowCount: 1, rows: [] };
    }
    if (['BEGIN', 'COMMIT', 'ROLLBACK'].some(command => sql.trim() === command)) return { rowCount: 0, rows: [] };
    throw new Error('Unexpected fake database query: ' + sql);
  };
  return {
    user,
    tokens,
    query,
    async connect() { return { query, release() {} }; },
  };
}

async function setup(t) {
  const originalKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.EMAIL_FROM;
  process.env.RESEND_API_KEY = 'test-resend-key';
  process.env.EMAIL_FROM = 'Creative Engine <test@example.test>';
  const pool = createFakePool();
  const sent = [];
  const deliverEmail = async message => { sent.push(message); return true; };
  const app = express();
  app.use(express.json());
  app.use('/api/auth', createAuthEmailRouter({
    pool,
    auth: (req, _res, next) => {
      req.user = { id: pool.user.id, email: pool.user.email, emailVerifiedAt: pool.user.email_verified_at };
      next();
    },
    deliverEmail,
  }));
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const base = 'http://127.0.0.1:' + address.port;
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    if (originalKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = originalKey;
    if (originalFrom === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = originalFrom;
  });
  const post = async (path, body = {}) => {
    const response = await fetch(base + '/api/auth' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { response, data: await response.json() };
  };
  return { pool, sent, post };
}

function tokenFromEmail(message, key) {
  const href = message.html.match(/href="([^"]+)"/)?.[1];
  assert.ok(href, 'Email should contain an action link.');
  return new URL(href, 'http://localhost').searchParams.get(key);
}

test('password reset request does not reveal whether an account exists', async t => {
  const { sent, post } = await setup(t);
  const existing = await post('/password-reset/request', { email: 'owner@example.test' });
  const missing = await post('/password-reset/request', { email: 'nobody@example.test' });
  assert.equal(existing.response.status, 200);
  assert.equal(existing.data.message, missing.data.message);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'owner@example.test');
});

test('password reset token is single-use and invalidates prior sessions', async t => {
  const { pool, sent, post } = await setup(t);
  await post('/password-reset/request', { email: 'owner@example.test' });
  const token = tokenFromEmail(sent[0], 'reset');
  const result = await post('/password-reset/confirm', { token, password: 'NewSecurePassword2026' });
  assert.equal(result.response.status, 200);
  assert.equal(pool.user.token_version, 1);
  assert.notEqual(pool.user.password_hash, 'old-password-hash');
  assert.equal(await bcrypt.compare('NewSecurePassword2026', pool.user.password_hash), true);
  const replay = await post('/password-reset/confirm', { token, password: 'AnotherSecurePassword2026' });
  assert.equal(replay.response.status, 400);
  assert.equal(pool.user.token_version, 1);
});

test('expired password reset tokens are rejected', async t => {
  const { pool, sent, post } = await setup(t);
  await post('/password-reset/request', { email: 'owner@example.test' });
  const token = tokenFromEmail(sent[0], 'reset');
  const hash = createHash('sha256').update(token).digest('hex');
  pool.tokens.get(hash).expires_at = Date.now() - 1;
  const result = await post('/password-reset/confirm', { token, password: 'NewSecurePassword2026' });
  assert.equal(result.response.status, 400);
  assert.equal(pool.user.token_version, 0);
});

test('email verification link verifies the account and cannot be replayed', async t => {
  const { pool, sent, post } = await setup(t);
  const requested = await post('/email-verification/request');
  assert.equal(requested.response.status, 200);
  const token = tokenFromEmail(sent[0], 'verify');
  const confirmed = await post('/email-verification/confirm', { token });
  assert.equal(confirmed.response.status, 200);
  assert.ok(pool.user.email_verified_at);
  const replay = await post('/email-verification/confirm', { token });
  assert.equal(replay.response.status, 400);
  const alreadyVerified = await post('/email-verification/request');
  assert.match(alreadyVerified.data.message, /already verified/i);
});

test('short reset passwords and missing tokens are rejected', async t => {
  const { post } = await setup(t);
  const shortPassword = await post('/password-reset/confirm', { token: 'anything', password: 'short' });
  const missingToken = await post('/email-verification/confirm', {});
  assert.equal(shortPassword.response.status, 400);
  assert.equal(missingToken.response.status, 400);
});
