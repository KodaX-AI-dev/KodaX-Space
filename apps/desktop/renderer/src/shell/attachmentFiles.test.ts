import assert from 'node:assert/strict';
import test from 'node:test';
import {
  inlineImageMediaType,
  inlineVideoMediaType,
  isSupportedInlineVideo,
} from './attachmentFiles.js';

test('inlineVideoMediaType recognizes KodaX FEATURE_338 video extensions and MIME types', () => {
  assert.equal(inlineVideoMediaType({ name: 'demo.mp4', type: 'video/mp4' }), 'video/mp4');
  assert.equal(inlineVideoMediaType({ name: 'clip.mov', type: '' }), 'video/quicktime');
  assert.equal(
    inlineVideoMediaType({ name: 'screen.webm', type: 'application/octet-stream' }),
    'video/webm',
  );
  assert.equal(inlineVideoMediaType({ name: 'legacy.mpg', type: '' }), 'video/mpeg');
  assert.equal(inlineVideoMediaType({ name: 'sample.3gp', type: '' }), 'video/3gpp');
  assert.equal(isSupportedInlineVideo({ name: 'clip.avi', type: '' }), true);
});

test('TypeScript files (.ts/.mts/.cts) are never misclassified as video even with video/mp2t MIME', () => {
  assert.equal(inlineVideoMediaType({ name: 'index.ts', type: 'video/mp2t' }), null);
  assert.equal(inlineVideoMediaType({ name: 'module.mts', type: 'video/mp2t' }), null);
  assert.equal(inlineVideoMediaType({ name: 'common.cts', type: '' }), null);
  assert.equal(isSupportedInlineVideo({ name: 'app.ts', type: 'video/mp4' }), false);
});

test('images stay distinct from videos', () => {
  assert.equal(inlineImageMediaType({ name: 'pic.png', type: 'image/png' }), 'image/png');
  assert.equal(inlineVideoMediaType({ name: 'pic.png', type: 'image/png' }), null);
});
