import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const media = require('../server/community-media.cjs');

function createMemoryFirestore(initial = {}) {
  const documents = new Map(Object.entries(initial));
  return {
    documents,
    doc(path) {
      return {
        path,
        async get() {
          const value = documents.get(path);
          return { exists: value !== undefined, data: () => value && structuredClone(value) };
        },
        async delete() {
          documents.delete(path);
        },
      };
    },
    async runTransaction(work) {
      return work({
        async get(reference) {
          const value = documents.get(reference.path);
          return { exists: value !== undefined, data: () => value && structuredClone(value) };
        },
        set(reference, value, options = {}) {
          documents.set(reference.path, options.merge
            ? { ...documents.get(reference.path), ...value }
            : value);
        },
        create(reference, value) {
          if (documents.has(reference.path)) throw new Error('Document already exists.');
          documents.set(reference.path, value);
        },
      });
    },
  };
}

function createMemoryRealtime(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    ref(path = '') {
      return {
        key: null,
        push() {
          return { key: 'new-post' };
        },
        async get() {
          const value = values.get(path);
          return { exists: () => value !== undefined, val: () => value && structuredClone(value) };
        },
        async update(updates) {
          Object.entries(updates).forEach(([key, value]) => {
            if (value === null) values.delete(key);
            else values.set(key, structuredClone(value));
          });
        },
      };
    },
  };
}

async function invoke(handler, body) {
  const response = {
    statusCode: 0,
    body: '',
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader() {},
    end(value = '') {
      this.body = value;
    },
  };
  await handler({
    method: 'POST',
    headers: {
      origin: 'http://localhost:5173',
      'content-type': 'application/json',
    },
    body,
  }, response);
  return { status: response.statusCode, body: JSON.parse(response.body || '{}') };
}

test('create community post writes an authenticated text post and trusted profile data', async (t) => {
  const originalAuthenticate = media.authenticate;
  const originalNow = Date.now;
  let now = Date.now();
  Date.now = () => now;
  const db = createMemoryFirestore({
    'publicProfiles/alice': { name: 'Alice Profile', photoURL: 'https://example.com/alice.jpg' },
  });
  const realtime = createMemoryRealtime();
  media.authenticate = async () => ({
    uid: 'alice',
    db,
    realtime,
    decoded: { name: 'Token Name', email: 'alice@example.com' },
  });
  const handlerPath = require.resolve('../server/handlers/create-community-post.cjs');
  delete require.cache[handlerPath];
  const handler = require(handlerPath);
  t.after(() => {
    media.authenticate = originalAuthenticate;
    Date.now = originalNow;
    delete require.cache[handlerPath];
  });

  const result = await invoke(handler, { text: 'A safe post #Launch' });
  assert.equal(result.status, 201);
  assert.equal(result.body.postId, 'new-post');
  assert.equal(realtime.values.get('posts/new-post').uid, 'alice');
  assert.equal(realtime.values.get('posts/new-post').authorName, 'Alice Profile');
  assert.equal(realtime.values.get('posts/new-post').authorPhoto, 'https://example.com/alice.jpg');
  assert.deepEqual(realtime.values.get('posts/new-post').hashtags, { launch: true });
  assert.equal(realtime.values.get('publicPostsIndex/new-post').uid, 'alice');
  assert.equal(realtime.values.get('userPosts/alice/new-post'), true);

  assert.equal((await invoke(handler, { text: 'Too soon' })).status, 429);
  const invalidBackground = await invoke(handler, {
    text: 'Post with invalid background',
    background: 'linear-gradient(90deg, red, blue)',
  });
  assert.equal(invalidBackground.status, 400);
  db.documents.set('writeRates/alice', { lastPostAt: new Date(now - 10_000) });
  const styledPost = await invoke(handler, { text: 'Post with background', background: '2' });
  assert.equal(styledPost.status, 201);
  assert.equal(realtime.values.get('posts/new-post').background, '10b981,#0ea5e9');

  const spoofed = await invoke(handler, { text: 'Post', authorName: 'Impersonator' });
  assert.equal(spoofed.status, 400);
});

test('create community post accepts only verified, owned media references', async (t) => {
  const originalAuthenticate = media.authenticate;
  const publicId = 'users/alice/image/upload-1';
  const assetId = media.mediaAssetId(publicId);
  const db = createMemoryFirestore({
    [`mediaAssets/${assetId}`]: {
      ownerUid: 'bob',
      publicId,
      resourceType: 'image',
      kind: 'image',
      secureUrl: 'https://res.cloudinary.com/test/image/upload/upload-1.jpg',
      bytes: 1024,
      format: 'jpg',
    },
  });
  const realtime = createMemoryRealtime();
  media.authenticate = async () => ({ uid: 'alice', db, realtime, decoded: {} });
  const handlerPath = require.resolve('../server/handlers/create-community-post.cjs');
  delete require.cache[handlerPath];
  const handler = require(handlerPath);
  t.after(() => {
    media.authenticate = originalAuthenticate;
    delete require.cache[handlerPath];
  });

  const result = await invoke(handler, { text: 'Post with photo', mediaAssetId: assetId });
  assert.equal(result.status, 403);
  assert.equal(realtime.values.has('posts/new-post'), false);
});

test('post owner deletion removes media, likes, comments, and feed indexes', async (t) => {
  const original = {
    authenticate: media.authenticate,
    destroyCloudinaryResource: media.destroyCloudinaryResource,
  };
  const publicId = 'users/alice/image/upload-1';
  const assetId = media.mediaAssetId(publicId);
  const db = createMemoryFirestore({
    [`mediaAssets/${assetId}`]: {
      ownerUid: 'alice',
      publicId,
      resourceType: 'image',
    },
  });
  const realtime = createMemoryRealtime({
    'posts/post-1': {
      uid: 'alice',
      mediaAssetId: assetId,
      mediaPublicId: publicId,
      mediaType: 'image',
      hashtags: { launch: true },
    },
    'comments/post-1': { 'comment-1': { uid: 'bob' } },
    'reactions/post-1': { alice: { type: 'like' }, bob: { type: 'like' } },
    'publicPostsIndex/post-1': { uid: 'alice' },
    'userPosts/alice/post-1': true,
    'hashtags/launch/post-1': true,
    'commentReactions/comment-1': { bob: { type: 'like' } },
  });
  let destroyed;
  media.authenticate = async () => ({ uid: 'alice', db, realtime });
  media.destroyCloudinaryResource = async (...args) => {
    destroyed = args;
  };
  const handlerPath = require.resolve('../server/handlers/delete-community-post.cjs');
  delete require.cache[handlerPath];
  const handler = require(handlerPath);
  t.after(() => {
    media.authenticate = original.authenticate;
    media.destroyCloudinaryResource = original.destroyCloudinaryResource;
    delete require.cache[handlerPath];
  });

  const result = await invoke(handler, { postId: 'post-1' });
  assert.deepEqual(result, { status: 200, body: { deleted: true } });
  assert.deepEqual(destroyed, [publicId, 'image']);
  assert.equal(db.documents.has(`mediaAssets/${assetId}`), false);
  for (const path of [
    'posts/post-1',
    'comments/post-1',
    'reactions/post-1',
    'publicPostsIndex/post-1',
    'userPosts/alice/post-1',
    'hashtags/launch/post-1',
    'commentReactions/comment-1',
  ]) {
    assert.equal(realtime.values.has(path), false, `${path} should be removed`);
  }
});

test('Community admins can remove posts without taking ownership of their media', async (t) => {
  const original = {
    authenticate: media.authenticate,
    destroyCloudinaryResource: media.destroyCloudinaryResource,
  };
  const publicId = 'users/author/image/upload-1';
  const assetId = media.mediaAssetId(publicId);
  const db = createMemoryFirestore({
    'admins/moderator': { enabled: true },
    [`mediaAssets/${assetId}`]: { ownerUid: 'author', publicId, resourceType: 'image' },
  });
  const realtime = createMemoryRealtime({
    'posts/post-1': {
      uid: 'author',
      mediaAssetId: assetId,
      mediaPublicId: publicId,
      mediaType: 'image',
    },
    'userPosts/author/post-1': true,
    'publicPostsIndex/post-1': { uid: 'author' },
  });
  let destroyed;
  media.authenticate = async () => ({ uid: 'moderator', db, realtime });
  media.destroyCloudinaryResource = async (...args) => { destroyed = args; };
  const handlerPath = require.resolve('../server/handlers/delete-community-post.cjs');
  delete require.cache[handlerPath];
  const handler = require(handlerPath);
  t.after(() => {
    media.authenticate = original.authenticate;
    media.destroyCloudinaryResource = original.destroyCloudinaryResource;
    delete require.cache[handlerPath];
  });

  assert.equal((await invoke(handler, { postId: 'post-1' })).status, 200);
  assert.deepEqual(destroyed, [publicId, 'image']);
  assert.equal(realtime.values.has('userPosts/author/post-1'), false);
  assert.equal(realtime.values.has('posts/post-1'), false);
});

test('non-owners cannot delete another user’s community post', async (t) => {
  const originalAuthenticate = media.authenticate;
  const db = createMemoryFirestore();
  const realtime = createMemoryRealtime({
    'posts/post-1': { uid: 'alice' },
  });
  media.authenticate = async () => ({ uid: 'bob', db, realtime });
  const handlerPath = require.resolve('../server/handlers/delete-community-post.cjs');
  delete require.cache[handlerPath];
  const handler = require(handlerPath);
  t.after(() => {
    media.authenticate = originalAuthenticate;
    delete require.cache[handlerPath];
  });

  const result = await invoke(handler, { postId: 'post-1' });
  assert.equal(result.status, 403);
  assert.equal(realtime.values.has('posts/post-1'), true);
});
