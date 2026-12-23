import assert from 'node:assert/strict';
import test from 'node:test';
import type { SessionMeta } from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../store/appStore.js';
import { nameSessionAfterWork, rememberAutomaticTitle } from './autoTitle.js';

const titles: string[] = [];
Object.defineProperty(globalThis, 'window', {
  configurable: true,
  value: {
    kodaxSpace: {
      invoke: async (_channel: string, input: { title: string }) => {
        titles.push(input.title);
        return { ok: true, data: { ok: true } };
      },
    },
  },
});

function withSession(sessionId: string, title: string): void {
  useAppStore.setState({ sessions: [{ sessionId, title, projectRoot: '/p' } as SessionMeta] });
}
const titleNow = (): string | undefined => useAppStore.getState().sessions[0]?.title;

test('the first work names the conversation, later ones do not', async () => {
  withSession('s1', '做一份关于三季度的 PPT...');
  rememberAutomaticTitle('s1', '做一份关于三季度的 PPT...');
  await nameSessionAfterWork('s1', '三季度经营复盘');
  assert.equal(titleNow(), '三季度经营复盘');
  await nameSessionAfterWork('s1', '附录');
  assert.equal(titleNow(), '三季度经营复盘');
  assert.deepEqual(titles, ['三季度经营复盘']);
});

test('a name the user gave is kept, and so is one from before this window', async () => {
  withSession('s2', '我自己起的名字');
  rememberAutomaticTitle('s2', '写一份通知');
  await nameSessionAfterWork('s2', '通知.docx');
  assert.equal(titleNow(), '我自己起的名字');
  withSession('s3', '以前的对话');
  await nameSessionAfterWork('s3', '通知.docx');
  assert.equal(titleNow(), '以前的对话');
});

test('a delivered file names it without its extension', async () => {
  withSession('s4', '写一份通知');
  rememberAutomaticTitle('s4', '写一份通知');
  await nameSessionAfterWork('s4', '放假通知.docx');
  assert.equal(titleNow(), '放假通知');
});
