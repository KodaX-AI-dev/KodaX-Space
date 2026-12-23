import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AssetStore, readImageInfo } from './asset-store.js';

// 1x1 PNG.
export const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
/** The start of a JPEG: APP0, a Huffman table, then a frame of 640x480. */
const JPEG = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000ffc40004abcdffc0001108' +
    '01e00280' +
    '03012200021101031101',
  'hex',
);

async function setup(t: test.TestContext) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'space-assets-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, store: new AssetStore(dir) };
}

test('what a file is comes from its bytes, not from its name', async (t) => {
  assert.deepEqual(readImageInfo(PIXEL), { extension: 'png', width: 1, height: 1 });
  assert.deepEqual(readImageInfo(JPEG), { extension: 'jpg', width: 640, height: 480 });
  assert.equal(readImageInfo(Buffer.from('not an image at all, only text')), null);
  const { store } = await setup(t);
  assert.deepEqual(await store.add('假图片.png', Buffer.from('<script>')), {
    ok: false,
    reason: 'type',
  });
  assert.deepEqual(await store.add('run.exe', Buffer.from('MZ')), { ok: false, reason: 'type' });
  assert.deepEqual(await store.add('空.pdf', Buffer.alloc(0)), { ok: false, reason: 'size' });
  const added = await store.add('公司 Logo.jpeg', PIXEL);
  assert.ok(added.ok && added.asset.extension === 'png' && added.asset.name === '公司 Logo');
});

test('the library survives a restart, newest first, and there is at most one logo', async (t) => {
  const { dir, store } = await setup(t);
  const first = await store.add('旧标志.png', PIXEL);
  const second = await store.add('新标志.png', PIXEL);
  const profile = await store.add('公司介绍.pdf', Buffer.from('%PDF-1.7'));
  assert.ok(first.ok && second.ok && profile.ok);
  await store.update(first.asset.id, { logo: true });
  await store.update(second.asset.id, { logo: true, name: '主标志' });
  assert.equal(await store.update(profile.asset.id, { logo: true }), null);
  const reopened = new AssetStore(dir);
  assert.deepEqual(
    (await reopened.list()).map((asset) => [asset.name, asset.kind, asset.logo ?? false]),
    [
      ['公司介绍', 'file', false],
      ['主标志', 'image', true],
      ['旧标志', 'image', false],
    ],
  );
  assert.equal((await reopened.logo())?.id, second.asset.id);
  await reopened.update(second.asset.id, { logo: false });
  assert.equal(await reopened.logo(), null);
});

test('a removed picture leaves the library but not the decks that use it', async (t) => {
  const { store } = await setup(t);
  const added = await store.add('产品图.png', PIXEL);
  assert.ok(added.ok);
  await store.update(added.asset.id, { logo: true });
  assert.equal(await store.remove(added.asset.id), true);
  assert.equal(await store.remove(added.asset.id), false);
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.logo(), null);
  assert.deepEqual((await store.readBytes(added.asset.id))?.bytes, PIXEL);
});

test('changes made at the same time are all kept; a damaged index is never written over', async (t) => {
  const { dir, store } = await setup(t);
  await Promise.all(['一', '二', '三'].map((name) => store.add(`${name}.png`, PIXEL)));
  assert.equal((await new AssetStore(dir).list()).length, 3);
  const index = path.join(dir, 'assets', 'index.json');
  await writeFile(index, '{broken');
  const damaged = new AssetStore(dir);
  await assert.rejects(damaged.list());
  await assert.rejects(damaged.add('四.png', PIXEL));
  assert.equal(await readFile(index, 'utf8'), '{broken');
});
