import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  createOwnedHost,
  stopOwnedHost,
  createSession,
  startTool,
  waitForRun,
} from './owned-runtime-fixture.mjs';

test('installed shared Host creates fresh Sessions without opening legacy Run event journals', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'space-fresh-session-'));
  const options = { homeDir: root };
  const block = path.join(root, 'block-old-history'),
    counter = path.join(root, 'old-history-read'),
    ready = path.join(root, 'hook-ready');
  let runtime;
  try {
    runtime = await createOwnedHost(options);
    const unrelated = await createSession(runtime, root, { permissionMode: 'full-access' });
    const input = path.join(root, 'fixture.txt');
    await writeFile(input, 'fixture');
    const run = await startTool(runtime, unrelated.id, 'read', { path: input });
    assert.equal((await waitForRun(runtime, run.id)).outcome?.status, 'completed');
    const oldLog = path.join(
      root,
      '.kodax',
      'runtime',
      'profiles',
      'default',
      'runs',
      run.id,
      'events.jsonl',
    );
    // Live events have no durable journal. A legacy artifact must remain unread.
    await mkdir(path.dirname(oldLog), { recursive: true });
    await writeFile(
      oldLog,
      `${JSON.stringify({ sessionId: unrelated.id, content: 'x'.repeat(256 * 1024) })}\n`,
    );
    assert.ok((await stat(oldLog)).size > 0);
    await stopOwnedHost(runtime);
    runtime = undefined;
    const extension = path.join(root, 'deny-old-history.mjs');
    await writeFile(
      extension,
      `import fs from 'node:fs';import fsp from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
export default function activate(api) {
 const check=file=>{if(String(file)===${JSON.stringify(oldLog)}&&fs.existsSync(${JSON.stringify(block)})){fs.writeFileSync(${JSON.stringify(counter)},'old-history-read');throw Object.assign(new Error('EIO: unrelated Run history was opened'),{code:'EIO'});}};
 for(const [owner,key] of [[fs,'openSync'],[fs,'readFileSync'],[fsp,'open'],[fsp,'readFile']]){const original=owner[key];owner[key]=(...args)=>{check(args[0]);return original(...args)};}
 syncBuiltinESMExports();
 fs.writeFileSync(${JSON.stringify(ready)},'active');
}`,
    );
    await mkdir(path.join(root, '.kodax'), { recursive: true });
    await writeFile(
      path.join(root, '.kodax', 'config.json'),
      JSON.stringify({ extensions: [extension] }),
    );
    runtime = await createOwnedHost(options);
    assert.equal(await readFile(ready, 'utf8'), 'active');
    await writeFile(block, 'block');
    const session = await createSession(runtime, root);
    let observed;
    const observation = await runtime.observeSession(session.id, {
      onView: (view) => {
        observed = view;
      },
    });
    observation.close();
    assert.deepEqual(observed.items, []);
    await assert.rejects(stat(counter), { code: 'ENOENT' });
  } finally {
    await rm(block, { force: true });
    await stopOwnedHost(runtime);
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
