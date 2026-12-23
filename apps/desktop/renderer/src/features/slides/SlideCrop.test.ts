import assert from 'node:assert/strict';
import test from 'node:test';
import type { SlideElement } from '@kodax-space/space-ipc-schema';
import { cutOf, cutToElement, dragFrame, dragPicture } from './SlideCrop.js';

const picture: Extract<SlideElement, { type: 'image' }> = {
  type: 'image',
  id: 'i',
  asset: 'a',
  fit: 'contain',
  x: 100,
  y: 100,
  w: 400,
  h: 200,
};

test('a picture shown whole is cut by its frame, and the frame moves with the cut', () => {
  // Twice as wide as high, like its box: all of it is seen.
  const whole = cutOf(picture, 800, 400);
  assert.deepEqual(whole.frame, whole.picture);
  const cut = cutToElement(picture, dragFrame(whole, 'e', -100, 0));
  assert.deepEqual(cut, { x: 100, y: 100, w: 300, h: 200, crop: { x: 0, y: 0, w: 0.75, h: 1 } });
  // The frame stops at the edge of the picture.
  assert.deepEqual(dragFrame(whole, 'se', 500, 500).frame, whole.frame);
});

test('the picture slides under the frame, never showing what is not there', () => {
  const cropped = { ...picture, w: 200, crop: { x: 0.25, y: 0, w: 0.5, h: 1 } };
  const start = cutOf(cropped, 800, 400);
  assert.equal(start.picture.w, 400);
  assert.equal(cutToElement(cropped, dragPicture(start, 40, 0)).crop.x, 0.15);
  assert.equal(cutToElement(cropped, dragPicture(start, 900, 0)).crop.x, 0);
  assert.equal(cutToElement(cropped, dragPicture(start, -900, 0)).crop.x, 0.5);
});

test('on a turned picture the far side of the frame stays where it is', () => {
  const turned = { ...picture, rotate: 90 };
  const next = cutToElement(turned, dragFrame(cutOf(turned, 800, 400), 'e', -100, 0));
  // Its left side points up now, and is still at the same height.
  const top = (box: { y: number; h: number; w: number }): number => box.y + box.h / 2 - box.w / 2;
  assert.equal(top(next), top(turned));
});
