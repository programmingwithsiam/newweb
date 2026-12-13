import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterEach, test } from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const chatHandler = require('../server/handlers/chat.cjs');
const originalFetch = globalThis.fetch;
const originalApiKey = process.env.GEMINI_API_KEY;
const originalAllowedOrigins = process.env.ALLOWED_ORIGINS;
const originalNodeEnv = process.env.NODE_ENV;

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value;
      return this;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    },
  };
}

function makeRequest(overrides = {}) {
  return {
    method: 'POST',
    headers: { origin: 'https://portfolio.example' },
    body: { message: 'Hello' },
    ip: '192.0.2.10',
    socket: { remoteAddress: '192.0.2.10' },
    ...overrides,
  };
}

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = originalApiKey;
  if (originalAllowedOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
  else process.env.ALLOWED_ORIGINS = originalAllowedOrigins;
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
});

test('validates message size and maps assistant history to Gemini roles', () => {
  assert.equal(chatHandler.readMessages({ message: 'x'.repeat(500) })[0].parts[0].text.length, 500);
  assert.equal(chatHandler.readMessages({ message: 'x'.repeat(501) }), null);
  assert.deepEqual(chatHandler.readMessages({
    messages: [
      { role: 'user', content: 'Hello' },
      { role: 'assistant', content: 'Hi' },
      { role: 'user', content: 'How are you?' },
    ],
  }), [
    { role: 'user', parts: [{ text: 'Hello' }] },
    { role: 'model', parts: [{ text: 'Hi' }] },
    { role: 'user', parts: [{ text: 'How are you?' }] },
  ]);
});

test('forwards a valid chat request to Gemini without exposing the key to the client', async () => {
  process.env.NODE_ENV = 'production';
  process.env.ALLOWED_ORIGINS = 'https://portfolio.example';
  process.env.GEMINI_API_KEY = 'test-key-not-a-real-secret';
  globalThis.fetch = async (url, options) => {
    assert.match(url, /models\/gemini-3\.8-flash:generateContent$/);
    assert.equal(options.headers['x-goog-api-key'], 'test-key-not-a-real-secret');
    const body = JSON.parse(options.body);
    assert.equal(body.generationConfig.maxOutputTokens, 300);
    const profileContext = body.systemInstruction.parts[0].text;
    assert.match(profileContext, /Data Science Specialist/);
    assert.match(profileContext, /Narsingdi Government College/);
    assert.match(profileContext, /learns complex concepts quickly/);
    assert.equal(body.contents[0].parts[0].text, 'Hello');
    return {
      ok: true,
      json: async () => ({ candidates: [{ content: { parts: [{ text: 'Hello there!' }] } }] }),
    };
  };

  const response = makeResponse();
  await chatHandler(makeRequest(), response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body, { reply: 'Hello there!' });
  assert.equal(response.headers['Cache-Control'], 'no-store');
});

test('rejects disallowed origins before making an upstream request', async () => {
  process.env.NODE_ENV = 'production';
  process.env.ALLOWED_ORIGINS = 'https://portfolio.example';
  globalThis.fetch = async () => assert.fail('Gemini should not be called');

  const response = makeResponse();
  await chatHandler(makeRequest({ headers: { origin: 'https://other.example' } }), response);

  assert.equal(response.statusCode, 403);
  assert.deepEqual(response.body, { error: 'This origin is not allowed.' });
});

test('does not allow configured localhost origins in production', () => {
  process.env.NODE_ENV = 'production';
  process.env.ALLOWED_ORIGINS = 'https://portfolio.example,http://localhost:3000';
  assert.equal(chatHandler.isAllowedOrigin('http://localhost:3000'), false);
  assert.equal(chatHandler.isAllowedOrigin('https://portfolio.example'), true);
});

test('limits each IP to ten requests per minute', () => {
  const ip = `test-${randomUUID()}`;
  const now = Date.now();
  for (let count = 0; count < 10; count += 1) {
    assert.equal(chatHandler.consumeRateLimit(ip, now).allowed, true);
  }
  const limited = chatHandler.consumeRateLimit(ip, now);
  assert.equal(limited.allowed, false);
  assert.ok(limited.retryAfter > 0);
  assert.equal(chatHandler.consumeRateLimit(ip, now + 60_000).allowed, true);
});
