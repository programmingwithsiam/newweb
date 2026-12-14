const {
  IMAGE_LIMIT,
  VIDEO_LIMIT,
  ServerValue,
  authenticate,
  assertAllowedKeys,
  consumeCommunityWriteRate,
  fail,
  json,
  mediaAssetId: createMediaAssetId,
  parseJsonBody,
  setCors,
} = require('../community-media.cjs');

const IMAGE_FORMATS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const VIDEO_FORMATS = new Set(['mp4', 'webm']);
const RTDB_KEY_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const EXTERNAL_VIDEO_HOSTS = new Set([
  'youtube.com',
  'youtu.be',
  'facebook.com',
  'fb.watch',
  'instagram.com',
]);
const POST_BACKGROUNDS = [
  '0ea5e9,#6366f1',
  'f97316,#ec4899',
  '10b981,#0ea5e9',
  '8b5cf6,#ec4899',
  'facc15,#f97316',
];

function isAllowedExternalVideo(value) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace(/^(www\.|m\.)/, '');
    return url.protocol === 'https:' && EXTERNAL_VIDEO_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

function isCloudinarySecureURL(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === 'res.cloudinary.com';
  } catch {
    return false;
  }
}

function getHashtags(text) {
  const tags = [...text.matchAll(/#([\p{L}\p{N}_]+)/gu)]
    .map((match) => match[1].toLowerCase())
    .filter((tag) => tag.length <= 64);
  return tags.length ? Object.fromEntries([...new Set(tags)].map((tag) => [tag, true])) : null;
}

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
    assertAllowedKeys(body, ['text', 'mediaAssetId', 'externalMediaURL', 'feel', 'background']);
    const { uid, db, realtime, decoded } = await authenticate(request);
    if (!RTDB_KEY_PATTERN.test(uid)) {
      return json(response, 403, { error: 'This account cannot create Community posts.' });
    }
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    const mediaId = typeof body.mediaAssetId === 'string' ? body.mediaAssetId : '';
    const externalMediaURL = typeof body.externalMediaURL === 'string'
      ? body.externalMediaURL.trim()
      : '';
    const feel = typeof body.feel === 'string' ? body.feel.trim() : '';
    const background = typeof body.background === 'string' ? body.background.trim() : '';
    const backgroundIndex = background === '' ? -1 : Number(background);

    if (text.length > 5000 || feel.length > 80 || background.length > 100 ||
        externalMediaURL.length > 2048 ||
        (body.text !== undefined && typeof body.text !== 'string') ||
        (body.mediaAssetId !== undefined && typeof body.mediaAssetId !== 'string') ||
        (body.externalMediaURL !== undefined && typeof body.externalMediaURL !== 'string') ||
        (body.feel !== undefined && typeof body.feel !== 'string') ||
        (body.background !== undefined && typeof body.background !== 'string') ||
        (background !== '' && (!Number.isInteger(backgroundIndex) ||
          backgroundIndex < 0 || backgroundIndex >= POST_BACKGROUNDS.length))) {
      return json(response, 400, { error: 'Post content exceeds the supported limits.' });
    }
    if (mediaId && !/^[a-f0-9]{64}$/.test(mediaId)) {
      return json(response, 400, { error: 'Uploaded media reference is invalid.' });
    }
    if (externalMediaURL && (!isAllowedExternalVideo(externalMediaURL) || mediaId)) {
      return json(response, 400, { error: 'Video link is not supported.' });
    }
    if (!text && !mediaId && !externalMediaURL) {
      return json(response, 400, { error: 'Write something or add media before posting.' });
    }

    let media = null;
    if (mediaId) {
      const assetSnapshot = await db.doc(`mediaAssets/${mediaId}`).get();
      if (!assetSnapshot.exists) {
        return json(response, 400, { error: 'Uploaded media could not be verified.' });
      }
      const asset = assetSnapshot.data();
      const validImage = asset.kind === 'image' &&
        asset.resourceType === 'image' &&
        IMAGE_FORMATS.has(asset.format) &&
        Number.isSafeInteger(asset.bytes) &&
        asset.bytes > 0 &&
        asset.bytes <= IMAGE_LIMIT;
      const validVideo = asset.kind === 'video' &&
        asset.resourceType === 'video' &&
        VIDEO_FORMATS.has(asset.format) &&
        Number.isSafeInteger(asset.bytes) &&
        asset.bytes > 0 &&
        asset.bytes <= VIDEO_LIMIT;
      if (asset.ownerUid !== uid || !validImage && !validVideo ||
          typeof asset.publicId !== 'string' ||
          !asset.publicId.startsWith(`users/${uid}/${asset.kind}/`) ||
          createMediaAssetId(asset.publicId) !== mediaId ||
          !isCloudinarySecureURL(asset.secureUrl)) {
        return json(response, 403, { error: 'Uploaded media is not available to this account.' });
      }
      media = {
        mediaAssetId: mediaId,
        mediaURL: asset.secureUrl,
        mediaPublicId: asset.publicId,
        mediaType: asset.resourceType,
      };
    }

    const profileSnapshot = await db.doc(`publicProfiles/${uid}`).get();
    const profile = profileSnapshot.data() || {};
    const authorName = String(
      profile.displayName || profile.name || profile.fullName ||
      decoded?.name || decoded?.email?.split('@')[0] || 'Community member',
    ).trim().slice(0, 120);
    const authorPhoto = String(
      profile.profilePicture || profile.photoURL || profile.avatarUrl || decoded?.picture || '',
    ).slice(0, 2000);
    const postRef = realtime.ref('posts').push();
    const postId = postRef.key;
    if (!postId || !RTDB_KEY_PATTERN.test(postId)) {
      throw new Error('A valid Community post ID could not be generated.');
    }

    const post = {
      uid,
      authorName,
      authorPhoto,
      text,
      privacy: 'public',
      reactionsCount: 0,
      commentCount: 0,
      createdAt: ServerValue.TIMESTAMP,
      hashtags: getHashtags(text),
    };
    if (media) {
      Object.assign(post, media);
      if (media.mediaType === 'image') post.images = { 0: media.mediaURL };
      else post.videoUrl = media.mediaURL;
    }
    if (externalMediaURL) post.videoUrl = externalMediaURL;
    if (feel) post.feel = feel;
    if (backgroundIndex >= 0 && !media && !externalMediaURL) {
      post.background = POST_BACKGROUNDS[backgroundIndex];
    }

    await consumeCommunityWriteRate(
      db,
      uid,
      'writeRates',
      'lastPostAt',
      10_000,
      'Please wait 10 seconds before creating another post.',
    );
    const updates = {
      [`posts/${postId}`]: post,
      [`publicPostsIndex/${postId}`]: { uid, createdAt: ServerValue.TIMESTAMP },
      [`userPosts/${uid}/${postId}`]: true,
    };
    Object.keys(post.hashtags || {}).forEach((tag) => {
      updates[`hashtags/${tag}/${postId}`] = true;
    });
    await realtime.ref().update(updates);
    return json(response, 201, { postId });
  } catch (error) {
    return fail(response, error);
  }
};
