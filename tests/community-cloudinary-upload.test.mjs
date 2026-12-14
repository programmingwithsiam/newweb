import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLOUDINARY_MAX_VIDEO_SIZE,
  validateCloudinaryVideo,
} from '../community-app/src/config/cloudinary.js';

test('accepts supported MP4 and WebM video files', () => {
  assert.doesNotThrow(() => validateCloudinaryVideo({
    name: 'clip.mp4',
    type: 'video/mp4',
    size: 1024,
  }));
  assert.doesNotThrow(() => validateCloudinaryVideo({
    name: 'clip.WEBM',
    type: 'video/webm',
    size: CLOUDINARY_MAX_VIDEO_SIZE,
  }));
});

test('rejects unsupported video formats and MIME mismatches', () => {
  assert.throws(
    () => validateCloudinaryVideo({ name: 'clip.mov', type: 'video/quicktime', size: 1024 }),
    { code: 'INVALID_VIDEO_TYPE' },
  );
  assert.throws(
    () => validateCloudinaryVideo({ name: 'clip.mp4', type: 'application/octet-stream', size: 1024 }),
    { code: 'INVALID_VIDEO_TYPE' },
  );
});

test('rejects videos larger than the upload limit', () => {
  assert.throws(
    () => validateCloudinaryVideo({
      name: 'clip.mp4',
      type: 'video/mp4',
      size: CLOUDINARY_MAX_VIDEO_SIZE + 1,
    }),
    { code: 'VIDEO_TOO_LARGE' },
  );
});
