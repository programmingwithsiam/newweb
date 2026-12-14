const {
  ServerValue,
  authenticate,
  assertAllowedKeys,
  fail,
  json,
  parseJsonBody,
  setCors,
} = require('../community-media.cjs');
const {
  RTDB_KEY_PATTERN,
  adjustCommunityPostCount,
  getAccessibleCommunityPost,
} = require('../community-posts.cjs');

const REACTION_TYPES = new Set(['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry']);

module.exports = async function handler(request, response) {
  if (request.method === 'OPTIONS') {
    if (!setCors(request, response)) return json(response, 403, { error: 'Origin not allowed.' });
    response.status(204).end();
    return;
  }
  if (!setCors(request, response)) return json(response, 403, { error: 'Origin not allowed.' });
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST, OPTIONS');
    return json(response, 405, { error: 'Method not allowed.' });
  }
  try {
    const body = parseJsonBody(request);
    assertAllowedKeys(body, ['postId', 'type']);
    const { uid, realtime } = await authenticate(request);
    const postId = typeof body.postId === 'string' ? body.postId : '';
    const type = body.type === null ? null : typeof body.type === 'string' ? body.type : '';
    if (!RTDB_KEY_PATTERN.test(postId) || !Object.hasOwn(body, 'type') ||
        (type !== null && !REACTION_TYPES.has(type))) {
      return json(response, 400, { error: 'Post ID or reaction type is invalid.' });
    }

    const { postRef } = await getAccessibleCommunityPost(realtime, uid, postId);
    const reactionRef = realtime.ref(`reactions/${postId}/${uid}`);
    let countChange = 0;
    const result = await reactionRef.transaction((current) => {
      const currentType = REACTION_TYPES.has(current?.type) ? current.type : null;
      if (currentType === type) {
        countChange = 0;
        return current;
      }
      if (type === null) {
        countChange = current ? -1 : 0;
        return current ? null : undefined;
      }
      countChange = current ? 0 : 1;
      return {
        type,
        createdAt: current?.createdAt || ServerValue.TIMESTAMP,
      };
    });
    if (countChange) {
      const likeCount = await adjustCommunityPostCount(postRef, 'reactionsCount', countChange);
      return json(response, 200, { type: result.snapshot.val()?.type || null, likeCount });
    }
    const countSnapshot = await postRef.child('reactionsCount').get();
    return json(response, 200, {
      type: result.snapshot.val()?.type || null,
      likeCount: Number(countSnapshot.val()) || 0,
    });
  } catch (error) {
    return fail(response, error);
  }
};
