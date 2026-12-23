import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { loadPartnerReviews, PartnerSessionBar } from './PartnerSessionBar.js';

const LISTS: Readonly<Record<string, unknown>> = {
  'partner.connectors.records': {
    sources: [{ id: 'remote-1', title: '飞书周报' }],
    proposals: [
      { id: 'create', operation: 'create', status: 'pending', title: '旧新建提案' },
      { id: 'append', operation: 'append', status: 'pending', title: '追加现有文档' },
      { id: 'done', operation: 'append', status: 'succeeded', title: '已写入' },
    ],
    receipts: [],
    baseTasks: [],
    documentTasks: [],
  },
  'partner.fileProposals.list': {
    proposals: [{ id: 'local', targetPath: 'report.md', status: 'pending' }],
  },
};

/** `null` in place of a list means it cannot be read. */
function bridgeWith(overrides: Readonly<Record<string, unknown>> = {}): KodaXSpaceBridge {
  const data = { ...LISTS, ...overrides };
  return {
    invoke: async (channel: string) =>
      data[channel]
        ? { ok: true, data: data[channel] }
        : { ok: false, error: { code: 'INTERNAL', message: 'unreadable' } },
  } as unknown as KodaXSpaceBridge;
}

const scope = { projectRoot: '/p', sessionId: 's' };

test('only undecided changes wait for the user', async () => {
  const reviews = await loadPartnerReviews(bridgeWith(), scope);
  assert.deepEqual(
    reviews.map((review) => [review.label, review.target.kind]),
    [
      ['report.md', 'fileReviews'],
      ['追加现有文档', 'remoteProposal'],
    ],
  );
});

test('one unreadable list keeps the other, and is reported', async (t) => {
  const warn = t.mock.method(console, 'warn', () => undefined);
  const reviews = await loadPartnerReviews(
    bridgeWith({ 'partner.connectors.records': null }),
    scope,
  );
  assert.deepEqual(
    reviews.map((review) => review.label),
    ['report.md'],
  );
  assert.equal(warn.mock.callCount(), 1);
});

test('nothing waiting means nothing in the header', () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <PartnerSessionBar onOpenDetail={() => undefined} />
    </I18nProvider>,
  );
  assert.equal(html, '');
});
