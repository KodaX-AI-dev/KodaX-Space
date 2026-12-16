import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

function unlinkedPath(base, ...parts) {
  let file = base;
  for (const part of parts) {
    file = join(file, part);
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error(`Refusing linked path: ${file}`);
  }
  return file;
}

const root = join(import.meta.dirname, '..');
const { packages } = JSON.parse(readFileSync(unlinkedPath(root, 'package-lock.json'), 'utf8'));
const { resolved, integrity, version } = packages['node_modules/@kodax-ai/kodax'] ?? {};
const snapshot =
  /^file:artifacts\/kodax-sdk\/([a-f0-9]{64})\/kodax-ai-kodax-(\d+\.\d+\.\d+(?:-[\w.-]+)?)\.tgz$/;
const match = snapshot.exec(resolved);
if (!match || match[2] !== version)
  throw new Error('Invalid local KodaX snapshot path or version in package-lock.json.');

const hash = match[1];
const filename = `kodax-ai-kodax-${version}.tgz`;
const cache = unlinkedPath(root, 'artifacts', 'kodax-sdk', hash, filename);
const input = existsSync(cache) ? cache : unlinkedPath(dirname(root), 'KodaX', filename);
const bytes = readFileSync(input);
if (createHash('sha256').update(bytes).digest('hex') !== hash)
  throw new Error(`SHA-256 mismatch for ${input}. Restore the snapshot ${hash}.`);
if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== integrity)
  throw new Error(`SHA-512 mismatch for ${input}. Check package-lock.json integrity.`);
if (input !== cache) {
  mkdirSync(dirname(cache), { recursive: true });
  writeFileSync(cache, bytes, { flag: 'wx' });
}
