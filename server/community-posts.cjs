const RTDB_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

async function getAccessibleCommunityPost(realtime, uid, postId) {
  if (!RTDB_KEY_PATTERN.test(postId)) {
    const error = new Error('Post ID is invalid.');
    error.status = 400;
    throw error;
  }
  const postRef = realtime.ref(`posts/${postId}`);
  const snapshot = await postRef.get();
  if (!snapshot.exists()) {
    const error = new Error('Post not found.');
    error.status = 404;
    throw error;
  }
  const post = snapshot.val() || {};
  if (post.privacy !== 'public' && post.uid !== uid) {
    const friendship = post.uid
      ? await realtime.ref(`friends/${uid}/${post.uid}`).get()
      : null;
    if (!friendship?.exists()) {
      const error = new Error('You cannot interact with this post.');
      error.status = 403;
      throw error;
    }
  }
  return { post, postRef };
}

async function adjustCommunityPostCount(postRef, field, change) {
  if (!Number.isInteger(change) || change === 0) return null;
  const result = await postRef.child(field).transaction((current) => {
    const count = Number.isSafeInteger(current) && current >= 0 ? current : 0;
    return Math.max(0, count + change);
  });
  if (!result.committed) throw new Error(`Community ${field} could not be updated.`);
  return Number(result.snapshot.val()) || 0;
}

module.exports = {
  RTDB_KEY_PATTERN,
  adjustCommunityPostCount,
  getAccessibleCommunityPost,
};
