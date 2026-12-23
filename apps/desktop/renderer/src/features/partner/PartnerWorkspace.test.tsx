import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../../i18n/I18nProvider.js';
import { PartnerRemoteRecordsProvider } from '../extensions/usePartnerRemoteRecords.js';

import { resolve } from './PartnerComponentTestLoader.js';

registerHooks({ resolve });
const { PartnerWorkspace } = await import('./PartnerWorkspace.js');

test('Partner mounts only direct native document delivery, never the legacy create-proposal opener', async () => {
  const source = await readFile(new URL('./PartnerWorkspace.tsx', import.meta.url), 'utf8');
  assert.match(source, /PartnerNativeDocumentAutoOpener/u);
  assert.doesNotMatch(source, /PartnerDocumentAutoOpener/u);
  assert.match(source, /kind: 'materials'/u);
  assert.doesNotMatch(source, /kind: 'sources'/u);
});

function render(rightSidebarOpen: boolean): string {
  return renderToStaticMarkup(
    <I18nProvider>
      <PartnerRemoteRecordsProvider>
        <PartnerWorkspace
          leftSidebarOpen
          rightSidebarOpen={rightSidebarOpen}
          onToggleLeftSidebar={() => undefined}
          onToggleRightSidebar={() => undefined}
          onOpenDetail={() => undefined}
        />
      </PartnerRemoteRecordsProvider>
    </I18nProvider>,
  );
}

test('the home page offers the side panel only once something is open in it', () => {
  assert.doesNotMatch(render(false), /data-testid="partner-detail-toggle"/);
  assert.match(render(true), /data-testid="partner-detail-toggle"/);
});
