const {
  ServerValue,
  authenticate,
  assertAllowedKeys,
  consumeCommunityWriteRate,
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
    assertAllowedKeys(body, ['postId', 'text', 'parentCommentId']);
    const { uid, db, realtime, decoded } = await authenticate(request);
    const postId = typeof body.postId === 'string' ? body.postId : '';
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const parentCommentId = typeof body.parentCommentId === 'string' ? body.parentCommentId : '';
    if (!RTDB_KEY_PATTERN.test(postId) || !text || text.length > 500 ||
        (body.text !== undefined && typeof body.text !== 'string') ||
        (body.parentCommentId !== undefined && typeof body.parentCommentId !== 'string') ||
        (parentCommentId && !RTDB_KEY_PATTERN.test(parentCommentId))) {
      return json(response, 400, { error: 'Post ID or comment text is invalid.' });
    }

    const { postRef } = await getAccessibleCommunityPost(realtime, uid, postId);
    if (parentCommentId) {
      const parentSnapshot = await realtime.ref(`comments/${postId}/${parentCommentId}`).get();
      const parent = parentSnapshot.val();
      if (!parentSnapshot.exists() || parent?.parentId || parent?.parentCommentId) {
        return json(response, 404, { error: 'Reply target not found.' });
      }
    }
    await consumeCommunityWriteRate(
      db,
      uid,
      'commentRates',
      'lastCommentAt',
      2_000,
      'Please wait 2 seconds before commenting again.',
    );
    const profileSnapshot = await db.doc(`publicProfiles/${uid}`).get();
    const profile = profileSnapshot.data() || {};
    const commentRef = realtime.ref(`comments/${postId}`).push();
    if (!commentRef.key || !RTDB_KEY_PATTERN.test(commentRef.key)) {
      throw new Error('A valid Community comment ID could not be generated.');
    }
    const comment = {
      uid,
      authorName: String(
        profile.displayName || profile.name || profile.fullName ||
        decoded?.name || decoded?.email?.split('@')[0] || 'Community member',
      ).trim().slice(0, 120),
      authorPhoto: String(
        profile.profilePicture || profile.photoURL || profile.avatarUrl || '',
      ).slice(0, 2000),
      text,
      parentId: parentCommentId || null,
      createdAt: ServerValue.TIMESTAMP,
    };
    await commentRef.set(comment);
    let commentCount;
    try {
      commentCount = await adjustCommunityPostCount(postRef, 'commentCount', 1);
    } catch (error) {
      await commentRef.remove();
      throw error;
    }
    return json(response, 201, { commentId: commentRef.key, commentCount });
  } catch (error) {
    return fail(response, error);
  }
};
