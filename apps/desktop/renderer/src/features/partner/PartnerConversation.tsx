// PartnerConversation — the middle of the Partner page: the home before a conversation starts,
// the transcript after.
//
// ConversationStreamV2 and BottomBar are the same ones Coder uses (ADR-007: Partner is a profile
// on one runtime, not a second engine). BottomBar keeps its place in the tree in both states, so
// sending the first message never remounts the composer.

import { useAppStore } from '../../store/appStore.js';
import { ConversationStreamV2 } from '../../shell/ConversationStreamV2.js';
import { BottomBar } from '../../shell/BottomBar.js';
import { PartnerHomeNotes, PartnerHomeTop } from './PartnerHome.js';
import { showHomeDraft, useHomeStage } from './homeTopic.js';
import {
  BoardTemplateDialog,
  DocTemplateDialog,
  PartnerTemplatePicker,
  SheetTemplateDialog,
} from './partnerParts.js';
import { usePartnerStarter } from './usePartnerStarter.js';
import { usePartnerSubmit } from './usePartnerSubmit.js';

export function PartnerConversation(): JSX.Element {
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const starter = usePartnerStarter(currentSessionId);
  const home = currentSessionId === null;
  const hasExample = useHomeStage((state) => state.example !== null);
  const { picking, submit, start, cancel } = usePartnerSubmit();
  const example = picking?.example;
  const files = useHomeStage((state) => state.files);
  return (
    <div
      className={`relative min-h-0 min-w-0 flex-1 ${home ? 'partner-home' : 'flex flex-col overflow-hidden'}`}
      data-testid="partner-conversation"
    >
      <div className={home ? 'partner-home-grid' : 'contents'}>
        {home ? (
          <PartnerHomeTop starter={starter} />
        ) : (
          <ConversationStreamV2 key={currentSessionId} />
        )}
        <div className={home ? 'partner-home-composer' : 'mx-auto w-full max-w-[784px] shrink-0'}>
          <BottomBar
            onDraftChange={showHomeDraft}
            onSubmit={home ? submit : undefined}
            standIn={home && hasExample}
          />
        </div>
        {home && <PartnerHomeNotes starter={starter} />}
      </div>
      {home && picking?.work === 'slides' && (
        <PartnerTemplatePicker
          request={picking.request}
          first={example?.kind === 'slides' ? example.id : undefined}
          named={picking.own}
          onStart={(template) => start({ work: 'slides', template })}
          onClose={cancel}
        />
      )}
      {home && picking?.work === 'document' && (
        <DocTemplateDialog
          request={picking.request}
          first={example?.kind === 'document' ? example.id : undefined}
          named={picking.own}
          onUse={(template) => start({ work: 'document', template })}
          onClose={cancel}
        />
      )}
      {home && picking?.work === 'spreadsheet' && (
        <SheetTemplateDialog
          request={picking.request}
          first={example?.kind === 'spreadsheet' ? example.id : undefined}
          named={picking.own}
          files={files.filter((name) => /\.(?:xlsx|xlsm|xls|csv|tsv)$/i.test(name))}
          onUse={(template) => start({ work: 'spreadsheet', template })}
          onClose={cancel}
        />
      )}
      {home && picking?.work === 'whiteboard' && (
        <BoardTemplateDialog
          request={picking.request}
          first={example?.kind === 'whiteboard' ? example.id : undefined}
          named={picking.own}
          onUse={(template) => start({ work: 'whiteboard', template })}
          onClose={cancel}
        />
      )}
    </div>
  );
}
