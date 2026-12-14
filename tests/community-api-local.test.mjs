import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';
import app, { getAllowedOrigins } from '../server/src/index.js';

const require = createRequire(import.meta.url);

test('production CORS excludes loopback origins even when configured', () => {
  const origins = getAllowedOrigins(
    'production',
    'https://codewithsiam.vercel.app,http://localhost:5173,http://127.0.0.1:3000,http://[::1]:5173',
  );
  assert.deepEqual([...origins], ['https://codewithsiam.vercel.app']);
  assert.ok(getAllowedOrigins('development').has('http://localhost:5173'));
});

test('Firebase Admin accepts service-account JSON or separate server environment fields', () => {
  const media = require('../server/community-media.cjs');
  const serviceAccount = {
    project_id: 'test-project',
    client_email: 'firebase-admin@test-project.iam.gserviceaccount.com',
    private_key: 'private-key-line-1\\nprivate-key-line-2',
  };
  assert.deepEqual(media.firebaseServiceAccount({
    FIREBASE_SERVICE_ACCOUNT: JSON.stringify(serviceAccount),
  }), {
    ...serviceAccount,
    private_key: 'private-key-line-1\nprivate-key-line-2',
  });
  assert.deepEqual(media.firebaseServiceAccount({
    FIREBASE_PROJECT_ID: 'test-project',
    FIREBASE_CLIENT_EMAIL: serviceAccount.client_email,
    FIREBASE_PRIVATE_KEY: serviceAccount.private_key,
  }), {
    ...serviceAccount,
    private_key: 'private-key-line-1\nprivate-key-line-2',
  });
  assert.throws(() => media.firebaseServiceAccount({
    FIREBASE_PROJECT_ID: 'test-project',
  }), /Configure FIREBASE_SERVICE_ACCOUNT JSON/);
});

test('Cloudinary signatures use sorted upload parameters and the API secret', () => {
  const media = require('../server/community-media.cjs');
  assert.equal(media.cloudinarySignature({
    allowed_formats: 'jpg,png,webp',
    asset_folder: 'users/test-user/image',
    overwrite: 'false',
    public_id: 'users/test-user/image/upload-123',
    timestamp: '1700000000',
  }, 'test-secret'), '90e60be2f58c0e2d55402ad9b7fa125fcb34b13b');
});

test('local Community media API is routed and returns JSON auth errors', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));

  const { port } = server.address();
  const response = await fetch(`http://127.0.0.1:${port}/api/sign-upload`, {
    method: 'POST',
    headers: {
      Origin: 'http://localhost:5173',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  assert.equal(response.status, 401);
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  assert.deepEqual(await response.json(), { error: 'Sign-in is required.' });
});

test('local Community social APIs are routed and reject unauthenticated actions', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const { port } = server.address();
  const origin = 'http://localhost:8000';
  const preflight = await fetch(`http://127.0.0.1:${port}/api/toggle-reaction`, {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization,content-type',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
  assert.equal(preflight.headers.get('access-control-allow-headers'), 'Authorization,Content-Type');

  for (const path of [
    '/api/create-community-post',
    '/api/create-community-comment',
    '/api/delete-community-comment',
    '/api/toggle-community-reaction',
    '/api/toggle-reaction',
    '/api/delete-comment',
    '/api/toggle-follow',
    '/api/delete-post',
    '/api/delete-community-post',
    '/api/report-community-content',
    '/api/list-community-reports',
    '/api/resolve-community-report',
  ]) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 401, `${path} must require authentication`);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.deepEqual(await response.json(), { error: 'Sign-in is required.' });
  }
});

test('legacy OTP authentication endpoints are no longer mounted', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  const { port } = server.address();

  for (const path of [
    '/api/auth/send-otp',
    '/api/auth/verify-otp',
    '/api/auth/resend-otp',
    '/api/auth/register/start',
    '/auth/register/start',
  ]) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(response.status, 404, `${path} must not be available`);
  }
});

test('signed upload endpoint accepts 100 MB Community videos', async () => {
  const media = require('../server/community-media.cjs');
  const original = {
    authenticate: media.authenticate,
    cloudinaryConfig: media.cloudinaryConfig,
    cloudinarySignature: media.cloudinarySignature,
  };
  let signedParams;
  media.authenticate = async () => ({
    uid: 'local-smoke-test',
    db: {
      doc: () => ({}),
      runTransaction: async (callback) => callback({
        get: async () => ({ data: () => ({}) }),
        set: () => {},
      }),
    },
  });
  media.cloudinaryConfig = () => ({ cloud: 'test-cloud', key: 'test-key', secret: 'test-secret' });
  media.cloudinarySignature = (params, secret) => {
    signedParams = params;
    return original.cloudinarySignature(params, secret);
  };

  const handlerPath = require.resolve('../server/handlers/sign-upload.cjs');
  delete require.cache[handlerPath];
  const handler = require(handlerPath);
  const response = {
    statusCode: 0,
    headers: new Map(),
    body: '',
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers.set(name, value);
      return this;
    },
    end(body) {
      this.body = body;
    },
  };

  try {
    await handler({
      method: 'POST',
      headers: {
        origin: 'http://localhost:5173',
        'content-type': 'application/json',
      },
      body: { kind: 'image', mimeType: 'image/png', size: 1 },
    }, response);

    const body = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(body.assetFolder, 'users/local-smoke-test/image');
    assert.ok(body.publicId.startsWith(`${body.assetFolder}/`));
    assert.equal('publicIdPrefix' in body, false);
    assert.equal('public_id_prefix' in signedParams, false);
    assert.equal(body.signature, media.cloudinarySignature(signedParams, 'test-secret'));

    await handler({
      method: 'POST',
      headers: {
        origin: 'http://localhost:5173',
        'content-type': 'application/json',
      },
      body: { kind: 'video', mimeType: 'video/mp4', size: 100 * 1024 * 1024 },
    }, response);
    const videoBody = JSON.parse(response.body);
    assert.equal(response.statusCode, 200);
    assert.equal(videoBody.maxBytes, 100 * 1024 * 1024);
    assert.equal(videoBody.resourceType, 'video');
    assert.equal(videoBody.allowedFormats, 'mp4,webm');
    assert.equal(videoBody.signature, media.cloudinarySignature(signedParams, 'test-secret'));
  } finally {
    media.authenticate = original.authenticate;
    media.cloudinaryConfig = original.cloudinaryConfig;
    media.cloudinarySignature = original.cloudinarySignature;
    delete require.cache[handlerPath];
  }
});

test('verification allows ten-minute videos below 100 MB and deletes oversized media', async () => {
  const media = require('../server/community-media.cjs');
  const original = {
    authenticate: media.authenticate,
    cloudinaryResource: media.cloudinaryResource,
    destroyCloudinaryResource: media.destroyCloudinaryResource,
  };
  let destroyed;
  let resource = {
    asset_folder: 'users/local-smoke-test/video',
    bytes: 80 * 1024 * 1024,
    format: 'mp4',
    duration: 600,
    secure_url: 'https://res.cloudinary.com/test/video/upload/example.mp4',
  };
  media.authenticate = async () => ({
    uid: 'local-smoke-test',
    db: { doc: () => ({ set: async () => {} }) },
  });
  media.cloudinaryResource = async () => resource;
  media.destroyCloudinaryResource = async (...args) => {
    destroyed = args;
  };

  const handlerPath = require.resolve('../server/handlers/verify-media.cjs');
  delete require.cache[handlerPath];
  const handler = require(handlerPath);
  const createResponse = () => ({
    statusCode: 0,
    headers: new Map(),
    body: '',
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers.set(name, value);
      return this;
    },
    end(body) {
      this.body = body;
    },
  });

  try {
    const request = {
      method: 'POST',
      headers: {
        origin: 'http://localhost:5173',
        'content-type': 'application/json',
      },
      body: {
        publicId: 'users/local-smoke-test/video/example',
        resourceType: 'video',
        kind: 'video',
      },
    };
    const acceptedResponse = createResponse();
    await handler(request, acceptedResponse);
    assert.equal(acceptedResponse.statusCode, 200);

    resource = { ...resource, bytes: 100 * 1024 * 1024 + 1 };
    const rejectedResponse = createResponse();
    await handler(request, rejectedResponse);
    assert.equal(rejectedResponse.statusCode, 400);
    assert.deepEqual(destroyed, ['users/local-smoke-test/video/example', 'video']);
  } finally {
    media.authenticate = original.authenticate;
    media.cloudinaryResource = original.cloudinaryResource;
    media.destroyCloudinaryResource = original.destroyCloudinaryResource;
    delete require.cache[handlerPath];
  }
});
