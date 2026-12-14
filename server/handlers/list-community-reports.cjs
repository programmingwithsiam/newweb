const {
  authenticate,
  fail,
  isCommunityAdmin,
  json,
  parseJsonBody,
  setCors,
} = require('../community-media.cjs');
const { RTDB_KEY_PATTERN } = require('../community-posts.cjs');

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
    if (Object.keys(body).length) return json(response, 400, { error: 'Request body must be empty.' });
    const { uid, db, realtime } = await authenticate(request);
    if (!await isCommunityAdmin(db, uid)) {
      return json(response, 403, { error: 'Community admin access is required.' });
    }

    const snapshot = await db.collection('reports')
      .where('status', '==', 'open')
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();
    const communityReports = snapshot.docs
      .map((reportSnapshot) => ({ id: reportSnapshot.id, ...reportSnapshot.data() }))
      .filter((report) => ['post', 'comment'].includes(report.targetType))
      .sort((first, second) => {
        const firstAt = first.createdAt?.toMillis?.() || 0;
        const secondAt = second.createdAt?.toMillis?.() || 0;
        return secondAt - firstAt;
      });

    const reports = await Promise.all(communityReports.map(async (report) => {
      if (report.targetType === 'post') {
        if (!RTDB_KEY_PATTERN.test(report.targetId)) return null;
        const postSnapshot = await realtime.ref(`posts/${report.targetId}`).get();
        const post = postSnapshot.val() || {};
        return {
          id: report.id,
          targetType: report.targetType,
          targetId: report.targetId,
          reporterUid: report.reporterUid,
          reason: report.reason,
          createdAt: report.createdAt,
          targetAuthor: String(post.authorName || ''),
          targetText: String(post.text || ''),
          targetExists: postSnapshot.exists(),
        };
      }

      const [postId, commentId, ...extra] = String(report.targetId || '').split(':');
      if (extra.length || !RTDB_KEY_PATTERN.test(postId) || !RTDB_KEY_PATTERN.test(commentId)) {
        return null;
      }
      const [postSnapshot, commentSnapshot] = await Promise.all([
        realtime.ref(`posts/${postId}`).get(),
        realtime.ref(`comments/${postId}/${commentId}`).get(),
      ]);
      const post = postSnapshot.val() || {};
      const comment = commentSnapshot.val() || {};
      return {
        id: report.id,
        targetType: report.targetType,
        targetId: report.targetId,
        postId,
        commentId,
        reporterUid: report.reporterUid,
        reason: report.reason,
        createdAt: report.createdAt,
        targetAuthor: String(comment.authorName || ''),
        targetText: String(comment.text || ''),
        postText: String(post.text || ''),
        targetExists: postSnapshot.exists() && commentSnapshot.exists(),
      };
    }));
    return json(response, 200, { reports: reports.filter(Boolean) });
  } catch (error) {
    return fail(response, error);
  }
};
