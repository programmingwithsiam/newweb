const crypto = require('node:crypto');
const {
  FieldValue,
  authenticate,
  assertAllowedKeys,
  fail,
  json,
  parseJsonBody,
  setCors,
} = require('../community-media.cjs');
const {
  RTDB_KEY_PATTERN,
  getAccessibleCommunityPost,
} = require('../community-posts.cjs');

const REPORT_REASONS = new Set(['spam', 'abuse', 'personal_info', 'other']);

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
    assertAllowedKeys(body, ['targetType', 'postId', 'commentId', 'reason']);
    const { uid, db, realtime } = await authenticate(request);
    const targetType = typeof body.targetType === 'string' ? body.targetType : '';
    const postId = typeof body.postId === 'string' ? body.postId : '';
    const commentId = typeof body.commentId === 'string' ? body.commentId : '';
    const reason = typeof body.reason === 'string' ? body.reason : '';
    if (!['post', 'comment'].includes(targetType) ||
        !RTDB_KEY_PATTERN.test(postId) ||
        targetType === 'comment' && !RTDB_KEY_PATTERN.test(commentId) ||
        targetType === 'post' && commentId ||
        !REPORT_REASONS.has(reason)) {
      return json(response, 400, { error: 'Report details are invalid.' });
    }

    const { post } = await getAccessibleCommunityPost(realtime, uid, postId);
    if (post.uid === uid) {
      return json(response, 400, { error: 'You cannot report your own content.' });
    }
    let targetId = postId;
    if (targetType === 'comment') {
      const commentSnapshot = await realtime.ref(`comments/${postId}/${commentId}`).get();
      const comment = commentSnapshot.val();
      if (!commentSnapshot.exists() || !comment) {
        return json(response, 404, { error: 'Comment not found.' });
      }
      if (comment.uid === uid) {
        return json(response, 400, { error: 'You cannot report your own content.' });
      }
      targetId = `${postId}:${commentId}`;
    }

    const reportId = crypto.createHash('sha256')
      .update(`${uid}:${targetType}:${targetId}`)
      .digest('hex');
    const reportRef = db.doc(`reports/${reportId}`);
    await db.runTransaction(async (transaction) => {
      const existing = await transaction.get(reportRef);
      if (existing.exists) {
        const error = new Error('You have already reported this content.');
        error.status = 409;
        throw error;
      }
      transaction.create(reportRef, {
        reporterUid: uid,
        targetType,
        targetId,
        reason,
        createdAt: FieldValue.serverTimestamp(),
        status: 'open',
      });
    });
    return json(response, 201, { reportId, status: 'open' });
  } catch (error) {
    return fail(response, error);
  }
};
