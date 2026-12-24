// Document templates: the cards on the templates page, and the window in which one is read, dressed
// in another look, and chosen.

import { useMemo, useState } from 'react';
import { DOC_STYLES, type DocStyleId } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { DOC_STYLE_LABELS } from '../docs/DocInspector.js';
import { DocBody, DocThumb } from '../docs/DocView.js';
import type { DocTemplateChoice } from '../docs/docTemplateChoice.js';
import {
  DOC_TEMPLATES,
  docOfTemplate,
  docTemplateText,
  type DocTemplateId,
} from '../docs/templates/index.js';
import { docChoice, type OwnDocChoice } from '../templates/ownTemplatePrompt.js';
import type { OwnTemplate } from '../templates/ownTemplates.js';
import { draftTopic } from './homeTopic.js';
import { PartnerTemplateDialog } from './PartnerTemplateDialog.js';

export function DocTemplateCard({
  id,
  style,
  onOpen,
}: {
  readonly id: DocTemplateId;
  readonly style: DocStyleId;
  readonly onOpen: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const { name, about } = docTemplateText(id, effectiveLocale);
  const doc = useMemo(
    () => docOfTemplate(id, style, effectiveLocale),
    [id, style, effectiveLocale],
  );
  return (
    <button
      type="button"
      onClick={onOpen}
      className="no-ix group min-w-0 text-left focus-visible:outline-none"
      data-testid="doc-template"
    >
      <span className="block overflow-hidden rounded-[10px] ring-1 ring-border-default transition-shadow group-hover:shadow-lg group-focus-visible:ring-2 group-focus-visible:ring-accent-border">
        <DocThumb doc={doc} />
      </span>
      <span className="mt-2.5 block px-0.5 text-[15px] font-semibold text-fg-primary">{name}</span>
      <span className="mt-0.5 block px-0.5 text-[13px] leading-5 text-fg-muted">{about}</span>
    </button>
  );
}

export function DocTemplateDialog({
  first = DOC_TEMPLATES[0].id,
  request,
  named = null,
  onUse,
  onClose,
}: {
  readonly first?: DocTemplateId;
  /** What was asked for, when this comes between asking and making. */
  readonly request?: string;
  /** A template of the user's own, picked to begin with. */
  readonly named?: OwnTemplate | null;
  /** Null leaves the form to the agent. */
  readonly onUse: (choice: DocTemplateChoice | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const [id, setId] = useState<DocTemplateId>(first);
  /** Another look than the template's own. */
  const [look, setLook] = useState<DocStyleId | null>(null);
  const own = DOC_TEMPLATES.find((template) => template.id === id)!.style;
  const style = look ?? own;
  const title = request === undefined ? null : draftTopic(request, true);
  const docs = useMemo(
    () =>
      DOC_TEMPLATES.map((template) => ({
        id: template.id,
        name: docTemplateText(template.id, effectiveLocale).name,
        doc: docOfTemplate(template.id, template.style, effectiveLocale, title),
      })),
    [effectiveLocale, title],
  );
  const shown = docs.find((item) => item.id === id)!.doc;
  const [mine, setMine] = useState<OwnDocChoice | null>(named && docChoice(named));
  return (
    <PartnerTemplateDialog
      kind="doc"
      className="h-[min(860px,88vh)] max-w-[1120px]"
      request={request}
      about={docTemplateText(id, effectiveLocale).about}
      hint={mine ? 'templates.own.docHint' : 'templates.docHint'}
      tiles={docs.map((item) => ({ ...item, thumb: <DocThumb doc={item.doc} /> }))}
      tilesClass="grid-cols-3"
      chosen={id}
      mine={mine?.own ?? null}
      looks={DOC_STYLES.map((item) => ({
        ...{ id: item.id, name: DOC_STYLE_LABELS[item.id], color: item.main },
      }))}
      look={style}
      onTile={(next) => {
        setMine(null);
        setId(next);
        setLook(null);
      }}
      onMine={(one) => setMine(docChoice(one))}
      onLook={setLook}
      onStart={() => onUse(mine ?? { id, style })}
      onWithout={() => onUse(null)}
      onClose={onClose}
    >
      <div className="min-w-0 flex-1 overflow-y-auto rounded-l-2xl bg-surface-3 px-7 py-7">
        <div
          className="doc-sheet mx-auto rounded-[3px] shadow-[0_2px_18px_rgb(20_28_40/0.14)]"
          style={{ ['--doc-u' as string]: '0.86px' }}
          data-testid="doc-template-page"
        >
          <DocBody doc={mine ? mine.work : { ...shown, style }} />
        </div>
      </div>
    </PartnerTemplateDialog>
  );
}
