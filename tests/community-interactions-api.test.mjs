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
        async update(value) {
          documents.set(path, { ...documents.get(path), ...value });
        },
      };
    },
    collection(name) {
      const filters = [];
      const query = {
        where(field, operator, value) {
          filters.push([field, operator, value]);
          return query;
        },
        orderBy() {
          return query;
        },
        limit() {
          return query;
        },
        async get() {
          const docs = [...documents.entries()]
            .filter(([path, value]) => path.startsWith(`${name}/`) &&
              filters.every(([field, operator, expected]) =>
                operator !== '==' || value[field] === expected
              ))
            .map(([path, value]) => ({
              id: path.slice(name.length + 1),
              data: () => value,
            }));
          return { docs };
        },
      };
      return query;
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
  const root = structuredClone(initial);
  let nextId = 0;
  const read = (path) => path ? path.split('/').reduce(
    (value, key) => value?.[key],
    root,
  ) : root;
  const write = (path, value) => {
    const parts = path ? path.split('/') : [];
    if (!parts.length) throw new Error('Memory RTDB root replacement is not supported.');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      node[part] ??= {};
      node = node[part];
    }
    if (value === null) delete node[parts.at(-1)];
    else node[parts.at(-1)] = structuredClone(value);
  };
  const reference = (path = '') => {
    const key = path.split('/').at(-1) || null;
    return {
      key,
      child(childPath) {
        return reference(path ? `${path}/${childPath}` : childPath);
      },
      push() {
        return reference(`${path}/comment-${++nextId}`);
      },
      async get() {
        const value = read(path);
        return {
          exists: () => value !== undefined && value !== null,
          val: () => value === undefined ? null : structuredClone(value),
        };
      },
      async set(value) {
        write(path, value);
      },
      async remove() {
        write(path, null);
      },
      async transaction(update) {
        const current = read(path);
        const next = update(current === undefined ? null : structuredClone(current));
        if (next === undefined) {
          return {
            committed: false,
            snapshot: { val: () => current === undefined ? null : structuredClone(current) },
          };
        }
        write(path, next);
        return { committed: true, snapshot: { val: () => structuredClone(next) } };
      },
      async update(updates) {
        Object.entries(updates).forEach(([childPath, value]) => {
          write(childPath, value);
        });
      },
    };
  };
  return { root, ref: reference };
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

function loadHandler(path, t, { uid = 'alice', db, realtime }) {
  const originalAuthenticate = media.authenticate;
  media.authenticate = async () => ({ uid, db, realtime, decoded: {} });
  const resolvedPath = require.resolve(path);
  delete require.cache[resolvedPath];
  t.after(() => {
    media.authenticate = originalAuthenticate;
    delete require.cache[resolvedPath];
  });
  return require(resolvedPath);
}

test('create community comment trusts server profile and rejects invalid input', async (t) => {
  const db = createMemoryFirestore({
    'publicProfiles/alice': { displayName: 'Alice Profile', profilePicture: 'https://example.com/alice.jpg' },
  });
  const realtime = createMemoryRealtime({
    posts: { 'post-1': { uid: 'author', privacy: 'public', commentCount: 0 } },
  });
  const handler = loadHandler('../server/handlers/create-community-comment.cjs', t, { db, realtime });

  const result = await invoke(handler, { postId: 'post-1', text: 'A new comment' });
  assert.equal(result.status, 201);
  assert.equal(result.body.commentCount, 1);
  assert.deepEqual(realtime.root.comments['post-1']['comment-1'], {
    uid: 'alice',
    authorName: 'Alice Profile',
    authorPhoto: 'https://example.com/alice.jpg',
    text: 'A new comment',
    parentId: null,
    createdAt: { '.sv': 'timestamp' },
  });
  assert.equal(realtime.root.posts['post-1'].commentCount, 1);
  assert.equal((await invoke(handler, { postId: 'post-1', text: 'Too soon' })).status, 429);

  assert.equal((await invoke(handler, { postId: 'post-1', text: 'x'.repeat(501) })).status, 400);
  assert.equal((await invoke(handler, {
    postId: 'private-post',
    text: 'Not allowed',
  })).status, 404);
});

test('community post reactions are idempotent and maintain a single count', async (t) => {
  const db = createMemoryFirestore();
  const realtime = createMemoryRealtime({
    posts: { 'post-1': { uid: 'author', privacy: 'public', reactionsCount: 0 } },
  });
  const handler = loadHandler('../server/handlers/toggle-community-reaction.cjs', t, { db, realtime });

  assert.deepEqual((await invoke(handler, { postId: 'post-1', type: 'like' })).body, {
    type: 'like',
    likeCount: 1,
  });
  assert.deepEqual((await invoke(handler, { postId: 'post-1', type: 'love' })).body, {
    type: 'love',
    likeCount: 1,
  });
  assert.deepEqual((await invoke(handler, { postId: 'post-1', type: null })).body, {
    type: null,
    likeCount: 0,
  });
  assert.equal(realtime.root.posts['post-1'].reactionsCount, 0);
  assert.equal(realtime.root.reactions?.['post-1']?.alice, undefined);
  assert.equal((await invoke(handler, { postId: 'post-1', type: 'not-a-reaction' })).status, 400);
});

test('deleting an owned root comment also removes replies and their reactions', async (t) => {
  const db = createMemoryFirestore();
  const realtime = createMemoryRealtime({
    posts: { 'post-1': { uid: 'author', privacy: 'public', commentCount: 2 } },
    comments: {
      'post-1': {
        parent: { uid: 'alice', text: 'Parent', parentId: null },
        reply: { uid: 'bob', text: 'Reply', parentCommentId: 'parent' },
      },
    },
    commentReactions: {
      parent: { bob: { type: 'like' } },
      reply: { alice: { type: 'love' } },
    },
  });
  const handler = loadHandler('../server/handlers/delete-community-comment.cjs', t, { db, realtime });

  assert.deepEqual((await invoke(handler, { postId: 'post-1', commentId: 'parent' })).body, {
    deleted: true,
    commentCount: 0,
  });
  assert.equal(realtime.root.comments['post-1'].parent, undefined);
  assert.equal(realtime.root.comments['post-1'].reply, undefined);
  assert.equal(realtime.root.commentReactions.parent, undefined);
  assert.equal(realtime.root.commentReactions.reply, undefined);
  assert.equal(realtime.root.posts['post-1'].commentCount, 0);
});

test('users cannot delete another user’s comment', async (t) => {
  const db = createMemoryFirestore();
  const realtime = createMemoryRealtime({
    posts: { 'post-1': { uid: 'author', privacy: 'public', commentCount: 1 } },
    comments: { 'post-1': { 'comment-1': { uid: 'bob', text: 'Owned by Bob' } } },
  });
  const handler = loadHandler('../server/handlers/delete-community-comment.cjs', t, { db, realtime });

  assert.equal((await invoke(handler, { postId: 'post-1', commentId: 'comment-1' })).status, 403);
  assert.equal(realtime.root.comments['post-1']['comment-1'].uid, 'bob');
});

test('Community admins can delete comments on otherwise inaccessible posts', async (t) => {
  const db = createMemoryFirestore({ 'admins/moderator': { enabled: true } });
  const realtime = createMemoryRealtime({
    posts: { 'private-post': { uid: 'author', privacy: 'friends', commentCount: 1 } },
    comments: { 'private-post': { 'comment-1': { uid: 'bob', text: 'Reported' } } },
  });
  const handler = loadHandler('../server/handlers/delete-community-comment.cjs', t, {
    uid: 'moderator',
    db,
    realtime,
  });

  assert.deepEqual((await invoke(handler, {
    postId: 'private-post',
    commentId: 'comment-1',
  })).body, { deleted: true, commentCount: 0 });
  assert.equal(realtime.root.comments['private-post']['comment-1'], undefined);
});

test('Community content reports are deduplicated and admins can review and resolve them', async (t) => {
  const db = createMemoryFirestore();
  const realtime = createMemoryRealtime({
    posts: { 'post-1': { uid: 'bob', authorName: 'Bob', text: 'Reported post', privacy: 'public' } },
  });
  const reportHandler = loadHandler('../server/handlers/report-community-content.cjs', t, { db, realtime });
  const report = await invoke(reportHandler, {
    targetType: 'post',
    postId: 'post-1',
    reason: 'spam',
  });
  assert.equal(report.status, 201);
  assert.equal((await invoke(reportHandler, {
    targetType: 'post',
    postId: 'post-1',
    reason: 'spam',
  })).status, 409);

  db.documents.set('admins/alice', { enabled: true });
  const listHandler = loadHandler('../server/handlers/list-community-reports.cjs', t, { db, realtime });
  const reports = await invoke(listHandler, {});
  assert.equal(reports.status, 200);
  assert.equal(reports.body.reports.length, 1);
  assert.equal(reports.body.reports[0].targetText, 'Reported post');

  const resolveHandler = loadHandler('../server/handlers/resolve-community-report.cjs', t, { db, realtime });
  assert.deepEqual((await invoke(resolveHandler, {
    reportId: report.body.reportId,
    status: 'resolved',
  })).body, { resolved: true, status: 'resolved' });
  assert.equal(db.documents.get(`reports/${report.body.reportId}`).status, 'resolved');
});
