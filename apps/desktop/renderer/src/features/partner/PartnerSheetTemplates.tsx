// Workbook templates: the cards on the templates page, and the window in which one is looked at,
// put into another look, and chosen.

import { useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import { SHEET_STYLES, type SheetStyleId } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { SheetThumb } from '../sheets/SheetPicture.js';
import { likelyTemplate, type SheetTemplateChoice } from '../sheets/sheetTemplateChoice.js';
import {
  bookOfTemplate,
  SHEET_TEMPLATES,
  sheetTemplateText,
  type SheetTemplateId,
} from '../sheets/templates/index.js';
import { bookChoice, type OwnBookChoice } from '../templates/ownTemplatePrompt.js';
import type { OwnTemplate } from '../templates/ownTemplates.js';
import { WhenNear } from '../templates/WhenNear.js';
import { PartnerTemplateDialog } from './PartnerTemplateDialog.js';

/** How much of a table is on a card and on a tile, in its own pixels. */
const CARD = { width: 780, height: 440 } as const;
const TILE = { width: 620, height: 350 } as const;

function TemplateThumb({
  id,
  style,
  size,
}: {
  readonly id: SheetTemplateId;
  readonly style: SheetStyleId;
  readonly size: { readonly width: number; readonly height: number };
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  return <SheetThumb book={bookOfTemplate(id, style, effectiveLocale)} {...size} />;
}

export function SheetTemplateCard({
  id,
  style,
  onOpen,
}: {
  readonly id: SheetTemplateId;
  readonly style: SheetStyleId;
  readonly onOpen: () => void;
}): JSX.Element {
  const { effectiveLocale } = useI18n();
  const { name, about } = sheetTemplateText(id, effectiveLocale);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="no-ix group min-w-0 text-left focus-visible:outline-none"
      data-testid="sheet-template"
    >
      <span className="block overflow-hidden rounded-[10px] ring-1 ring-border-default transition-shadow group-hover:shadow-lg group-focus-visible:ring-2 group-focus-visible:ring-accent-border">
        <WhenNear ratio={CARD.width / CARD.height}>
          <TemplateThumb id={id} style={style} size={CARD} />
        </WhenNear>
      </span>
      <span className="mt-2.5 block px-0.5 text-[15px] font-semibold text-fg-primary">{name}</span>
      <span className="mt-0.5 block px-0.5 text-[13px] leading-5 text-fg-muted">{about}</span>
    </button>
  );
}

export function SheetTemplateDialog({
  request,
  first = likelyTemplate(request ?? '') ?? SHEET_TEMPLATES[0].id,
  files = [],
  named = null,
  onUse,
  onClose,
}: {
  readonly first?: SheetTemplateId;
  /** What was asked for, when this comes between asking and making. */
  readonly request?: string;
  /** Tables the user has added to the request, to be worked from instead of a template. */
  readonly files?: readonly string[];
  /** A template of the user's own, picked to begin with. */
  readonly named?: OwnTemplate | null;
  /** Null leaves the form to the agent. */
  readonly onUse: (choice: SheetTemplateChoice | null) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const [id, setId] = useState<SheetTemplateId>(first);
  /** Another look than the template's own. */
  const [look, setLook] = useState<SheetStyleId | null>(null);
  const [tab, setTab] = useState(0);
  const own = SHEET_TEMPLATES.find((template) => template.id === id)!.style;
  const style = look ?? own;
  const text = sheetTemplateText(id, effectiveLocale);
  const [mine, setMine] = useState<OwnBookChoice | null>(named && bookChoice(named));
  const shown = mine ? mine.work : bookOfTemplate(id, style, effectiveLocale);
  return (
    <PartnerTemplateDialog
      kind="sheet"
      className="h-[min(780px,88vh)] max-w-[1180px]"
      request={request}
      about={text.about}
      hint={mine ? 'templates.own.sheetHint' : 'sheets.templateHint'}
      tiles={SHEET_TEMPLATES.map((template) => ({
        id: template.id,
        name: sheetTemplateText(template.id, effectiveLocale).name,
        thumb: <TemplateThumb id={template.id} style={template.style} size={TILE} />,
      }))}
      ratio={TILE.width / TILE.height}
      chosen={id}
      mine={mine?.own ?? null}
      looks={SHEET_STYLES.map((item) => ({
        ...{ id: item.id, name: `sheets.style.${item.id}` as const, color: item.head },
      }))}
      look={style}
      lead={
        files.length > 0 && (
          <button
            type="button"
            onClick={() => onUse(null)}
            data-testid="sheet-from-file"
            className="mt-4 flex items-center gap-3 rounded-xl border border-accent-border bg-accent-soft p-3 text-left hover:bg-hover-bg"
          >
            <FileSpreadsheet
              className="h-5 w-5 shrink-0 text-accent-ink"
              strokeWidth={1.75}
              aria-hidden
            />
            <span className="min-w-0">
              <span className="block text-[13px] font-medium text-fg-primary">
                {t('sheets.file.use')}
              </span>
              <span className="block truncate text-xs text-fg-muted">{files.join('、')}</span>
            </span>
          </button>
        )
      }
      onTile={(next) => {
        setMine(null);
        setId(next);
        setLook(null);
        setTab(0);
      }}
      onMine={(one) => {
        setMine(bookChoice(one));
        setTab(0);
      }}
      onLook={setLook}
      onStart={() => onUse(mine ?? { id, style, text })}
      {...(files.length === 0 ? { onWithout: () => onUse(null) } : {})}
      onClose={onClose}
    >
      <div className="flex min-w-0 flex-1 flex-col justify-center rounded-l-2xl bg-surface-3 px-7 py-7">
        <div
          className="overflow-hidden rounded-lg bg-white shadow-[0_2px_18px_rgb(20_28_40/0.14)]"
          data-testid="sheet-template-page"
        >
          <SheetThumb
            key={`${mine?.own ?? id} ${tab}`}
            book={shown}
            at={Math.min(tab, shown.tabs.length - 1)}
            width={1060}
            height={632}
          />
          <div className="flex h-9 items-center gap-1 border-t border-[#e7e9ec] px-2 text-xs text-[#4a4f57]">
            {shown.tabs.map((one, at) => (
              <button
                key={one.id}
                type="button"
                aria-pressed={at === Math.min(tab, shown.tabs.length - 1)}
                onClick={() => setTab(at)}
                className="h-7 rounded-md px-3 aria-pressed:bg-[#eef0f3] aria-pressed:font-medium"
              >
                {one.name}
              </button>
            ))}
          </div>
        </div>
      </div>
    </PartnerTemplateDialog>
  );
}
