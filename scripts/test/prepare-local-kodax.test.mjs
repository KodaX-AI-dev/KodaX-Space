import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

const version = '0.8.0-alpha.1';
const filename = `kodax-ai-kodax-${version}.tgz`;
const hash = '16a0eeb0791b6c92451fd284dd9f599e0a7dbe7f6ebea6e2d2d06c7f74aec112';
const integrity =
  'sha512-GLulGm83HKv7mejEm7nduMBL47lz5fX3KhKCk0LyWnQLmYGttIvtT5i5ZRquWkGLCsmJUF+r3iyZtCWmELP16Q==';
const relative = `artifacts/kodax-sdk/${hash}/${filename}`;

function fixture(t, overrides = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'space-sdk-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const space = join(dir, 'Space');
  const source = join(dir, 'KodaX', filename);
  const script = join(space, 'scripts', 'prepare-local-kodax.mjs');
  mkdirSync(join(space, 'scripts'), { recursive: true });
  mkdirSync(join(dir, 'KodaX'));
  writeFileSync(source, 'snapshot');
  copyFileSync(new URL('../prepare-local-kodax.mjs', import.meta.url), script);
  const sdk = { version, resolved: `file:${relative}`, integrity, ...overrides };
  const packages = { 'node_modules/@kodax-ai/kodax': sdk };
  writeFileSync(join(space, 'package-lock.json'), JSON.stringify({ packages }));
  const run = () => spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 5000 });
  return { source, cache: join(space, relative), run, space };
}

test('clean checkout prepares the locked snapshot and reuses it after upstream changes', (t) => {
  const { source, cache, run } = fixture(t);
  const first = run();
  assert.equal(first.status, 0, first.stderr);
  writeFileSync(source, 'new upstream build');
  const next = run();
  assert.equal(next.status, 0, next.stderr);
  assert.equal(readFileSync(cache, 'utf8'), 'snapshot');
});

test('changed upstream bytes cannot create a snapshot at the locked address', (t) => {
  const { source, cache, run } = fixture(t);
  writeFileSync(source, 'changed');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SHA-256 mismatch/);
  assert.equal(existsSync(cache), false);
});

test('a conflicting cache is rejected without overwriting it from upstream', (t) => {
  const { cache, run } = fixture(t);
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, 'conflict');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SHA-256 mismatch/);
  assert.equal(readFileSync(cache, 'utf8'), 'conflict');
});

test('lock integrity is checked even when the cached SHA-256 matches', (t) => {
  const { cache, run } = fixture(t, { integrity: integrity.replace('GLul', 'dead') });
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, 'snapshot');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SHA-512 mismatch/);
});

test('rejects paths outside the local cache and names inconsistent with the SDK version', (t) => {
  for (const overrides of [{ resolved: `file:../${relative}` }, { version: '0.7.97' }]) {
    const { run, cache } = fixture(t, overrides);
    const result = run();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid local KodaX snapshot/);
    assert.equal(existsSync(cache), false);
  }
});

test('a linked artifacts directory cannot redirect writes into the sibling repo', (t) => {
  const { source, space, run } = fixture(t);
  symlinkSync(dirname(source), join(space, 'artifacts'), 'junction');
  const result = run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /linked path/);
  assert.equal(existsSync(join(dirname(source), 'kodax-sdk')), false);
});
