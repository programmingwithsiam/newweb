const {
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
    assertAllowedKeys(body, ['postId', 'commentId']);
    const { uid, realtime } = await authenticate(request);
    const postId = typeof body.postId === 'string' ? body.postId : '';
    const commentId = typeof body.commentId === 'string' ? body.commentId : '';
    if (!RTDB_KEY_PATTERN.test(postId) || !RTDB_KEY_PATTERN.test(commentId)) {
      return json(response, 400, { error: 'Post or comment ID is invalid.' });
    }

    const { postRef } = await getAccessibleCommunityPost(realtime, uid, postId);
    const commentsRef = realtime.ref(`comments/${postId}`);
    const commentsSnapshot = await commentsRef.get();
    const comments = commentsSnapshot.val() || {};
    const target = comments[commentId];
    if (!target) return json(response, 404, { error: 'Comment not found.' });
    if (target.uid !== uid) {
      return json(response, 403, { error: 'You can delete only your own comments.' });
    }

    const commentIds = [commentId];
    if (!target.parentId && !target.parentCommentId) {
      Object.entries(comments).forEach(([id, comment]) => {
        if (comment?.parentId === commentId || comment?.parentCommentId === commentId) {
          commentIds.push(id);
        }
      });
    }
    const updates = {};
    let deletedCount = 0;
    for (const id of commentIds) {
      const commentRef = commentsRef.child(id);
      const result = await commentRef.transaction((current) => {
        const isOwnedTarget = id !== commentId || current?.uid === uid;
        const isTargetOrReply = id === commentId ||
          current?.parentId === commentId || current?.parentCommentId === commentId;
        return current && isOwnedTarget && isTargetOrReply ? null : undefined;
      });
      if (result.committed) {
        deletedCount += 1;
        updates[`commentReactions/${id}`] = null;
      }
    }
    if (!deletedCount) return json(response, 404, { error: 'Comment not found.' });
    if (Object.keys(updates).length) await realtime.ref().update(updates);
    const commentCount = await adjustCommunityPostCount(postRef, 'commentCount', -deletedCount);
    return json(response, 200, { deleted: true, commentCount });
  } catch (error) {
    return fail(response, error);
  }
};
