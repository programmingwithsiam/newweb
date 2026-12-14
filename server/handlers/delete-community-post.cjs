const {
  authenticate,
  assertAllowedKeys,
  destroyCloudinaryResource,
  fail,
  isCommunityAdmin,
  json,
  mediaAssetId: createMediaAssetId,
  parseJsonBody,
  setCors,
} = require('../community-media.cjs');

const RTDB_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const TAG_PATTERN = /^[\p{L}\p{N}_-]{1,64}$/u;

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
    assertAllowedKeys(body, ['postId']);
    const { uid, db, realtime } = await authenticate(request);
    const isAdmin = await isCommunityAdmin(db, uid);
    const postId = typeof body.postId === 'string' ? body.postId : '';
    if (!RTDB_KEY_PATTERN.test(postId)) {
      return json(response, 400, { error: 'Post ID is invalid.' });
    }

    const postRef = realtime.ref(`posts/${postId}`);
    const postSnapshot = await postRef.get();
    if (!postSnapshot.exists()) return json(response, 404, { error: 'Post not found.' });
    const post = postSnapshot.val() || {};
    if (post.uid !== uid && !isAdmin) {
      return json(response, 403, { error: 'You can delete only your own posts.' });
    }
    const ownerUid = typeof post.uid === 'string' ? post.uid : '';
    if (!ownerUid) return json(response, 409, { error: 'Post ownership could not be verified.' });

    const commentsSnapshot = await realtime.ref(`comments/${postId}`).get();
    const commentIds = Object.keys(commentsSnapshot.val() || {});
    const publicId = typeof post.mediaPublicId === 'string' ? post.mediaPublicId : '';
    const assetId = typeof post.mediaAssetId === 'string'
      ? post.mediaAssetId
      : publicId ? createMediaAssetId(publicId) : '';
    if (assetId && !/^[a-f0-9]{64}$/.test(assetId)) {
      return json(response, 409, { error: 'Uploaded media reference is invalid; the post was not deleted.' });
    }
    let assetRef;
    let assetSnapshot;
    let resourceType = post.mediaType;

    if (assetId) {
      assetRef = db.doc(`mediaAssets/${assetId}`);
      assetSnapshot = await assetRef.get();
      if (assetSnapshot.exists) {
        const asset = assetSnapshot.data();
        if (asset.ownerUid !== ownerUid ||
            publicId && asset.publicId !== publicId ||
            typeof asset.publicId !== 'string' ||
            !['image', 'video'].includes(asset.resourceType)) {
          return json(response, 403, { error: 'Uploaded media ownership could not be verified.' });
        }
        resourceType = asset.resourceType;
      } else if (!publicId) {
        return json(response, 409, { error: 'Uploaded media could not be located; the post was not deleted.' });
      }
    }

    if (publicId || assetSnapshot?.exists) {
      const verifiedPublicId = publicId || assetSnapshot.data().publicId;
      if (!verifiedPublicId.startsWith(`users/${ownerUid}/`) ||
          !['image', 'video'].includes(resourceType) ||
          assetId && createMediaAssetId(verifiedPublicId) !== assetId) {
        return json(response, 403, { error: 'Uploaded media ownership could not be verified.' });
      }
      await destroyCloudinaryResource(verifiedPublicId, resourceType);
    }

    const updates = {
      [`posts/${postId}`]: null,
      [`publicPostsIndex/${postId}`]: null,
      [`userPosts/${ownerUid}/${postId}`]: null,
      [`reactions/${postId}`]: null,
      [`comments/${postId}`]: null,
    };
    commentIds.forEach((commentId) => {
      if (RTDB_KEY_PATTERN.test(commentId)) {
        updates[`commentReactions/${commentId}`] = null;
      }
    });
    Object.keys(post.hashtags || {}).forEach((tag) => {
      if (TAG_PATTERN.test(tag)) updates[`hashtags/${tag}/${postId}`] = null;
    });
    await realtime.ref().update(updates);
    if (assetSnapshot?.exists) await assetRef.delete();
    return json(response, 200, { deleted: true });
  } catch (error) {
    return fail(response, error);
  }
};
