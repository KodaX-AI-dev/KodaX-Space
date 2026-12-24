// The settings on the right: of the lines the caret is in, of a table, a chart or a picture, and
// of the document as a whole; and the looks to choose from.

import { useEffect, useState, type ReactNode } from 'react';
import { useLexicalComposerContext } from '@lexical/react/LexicalComposerContext';
import { ImageUp, Table2, X } from 'lucide-react';
import {
  DOC_STYLES,
  isOwnStyle,
  docStyle,
  type Doc,
  type DocBlock,
  type DocStyleId,
  type SharedDocStyleId,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import {
  CHARTS,
  Choice,
  FaceMenu,
  Opacity,
  Select,
  TextSize,
  Tool,
} from '../slides/slideControls.js';
import { keepsTyping } from '../slides/slidePart.js';
import { SlidePictureMenu } from '../slides/SlidePictureMenu.js';
import type { DocTab } from './DocBars.js';
import { WordTools } from './DocBars.js';
import {
  $changeBlock,
  $evenColumns,
  $setAlign,
  $setHeader,
  $setKind,
  $setLeading,
  $setTone,
  $setWidths,
  $setWords,
  $toggleList,
  type DocNow,
} from './docCommands.js';
import { ALIGNMENTS, KindMenu, LeadingMenu, LISTS } from './DocControls.js';
import { DocThumb } from './DocView.js';

export const DOC_STYLE_LABELS: Readonly<Record<SharedDocStyleId, MessageKey>> = {
  plain: 'docs.style.plain',
  report: 'docs.style.report',
  serif: 'docs.style.serif',
  official: 'docs.style.official',
  contract: 'docs.style.contract',
  fresh: 'docs.style.fresh',
};

const Row = ({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): JSX.Element => (
  <div className="flex min-h-8 items-center gap-2 text-xs">
    <span className="w-[52px] shrink-0 text-fg-muted">{label}</span>
    <div className="flex min-w-0 flex-1 items-center">{children}</div>
  </div>
);
const Part = ({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): JSX.Element => (
  <section className="space-y-2 border-b border-border-default px-4 py-3.5 last:border-b-0">
    <h3 className="text-[13px] font-medium text-fg-primary">{title}</h3>
    {children}
  </section>
);

/** Written when it is finished, so that every letter is not a change of its own. */
function LineField({
  label,
  value,
  placeholder,
  onChange,
}: {
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly onChange: (value: string) => void;
}): JSX.Element {
  const [typed, setTyped] = useState(value);
  useEffect(() => setTyped(value), [value]);
  const keep = (): void => {
    if (typed.trim() !== value) onChange(typed.trim());
  };
  return (
    <input
      value={typed}
      maxLength={80}
      placeholder={placeholder}
      aria-label={label}
      onChange={(event) => setTyped(event.target.value)}
      onBlur={keep}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) keep();
      }}
      className="slide-field w-full outline-none"
    />
  );
}

type Chart = Extract<DocBlock, { type: 'chart' }>;
type Picture = Extract<DocBlock, { type: 'image' }>;

function Lines({ now, doc }: { readonly now: DocNow; readonly doc: Doc }): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const { line, looks, table } = now;
  const style = docStyle(doc.style);
  const usual = line?.type === 'heading' ? style.sizes[line.level]! : style.size;
  const list = line?.type === 'item' ? line.list : null;
  return (
    <>
      <Part title={t('docs.words.title')}>
        {!table && (
          <Row label={t('docs.kind.title')}>
            <KindMenu wide line={line} onChange={(kind) => editor.update(() => $setKind(kind))} />
          </Row>
        )}
        <Row label={t('slides.edit.typeface')}>
          <FaceMenu
            wide
            face={looks.face}
            onChange={(face) => editor.update(() => $setWords.face(face))}
          />
        </Row>
        <Row label={t('slides.edit.size')}>
          {/* The control counts in the pixels of a slide. */}
          <TextSize
            size={(looks.size ?? usual) / 0.75}
            onChange={(size) => editor.update(() => $setWords.size(Math.round(size * 1.5) / 2))}
          />
        </Row>
        <Row label={t('slides.edit.textStyle')}>
          <WordTools now={now} styleId={doc.style} />
        </Row>
      </Part>
      <Part title={t('docs.paragraph')}>
        <Row label={t('slides.edit.align')}>
          <Choice
            label={t('slides.edit.align')}
            options={ALIGNMENTS}
            value={line?.align ?? null}
            onChange={(align) => editor.update(() => $setAlign(align))}
          />
        </Row>
        {!table && (
          <>
            <Row label={t('slides.edit.leading')}>
              <LeadingMenu
                leading={line?.leading}
                buttonClass="slide-field slide-field--button"
                button={line?.leading ?? t('slides.typeface.style')}
                onChange={(leading) => editor.update(() => $setLeading(leading))}
              />
            </Row>
            <Row label={t('docs.list.title')}>
              <span className="slide-choice" role="group" aria-label={t('docs.list.title')}>
                {LISTS.map(([kind, Icon, label]) => (
                  <Tool
                    key={kind}
                    label={t(label)}
                    Icon={Icon}
                    pressed={list === kind}
                    onClick={() => editor.update(() => $toggleList(kind))}
                  />
                ))}
              </span>
            </Row>
          </>
        )}
        {line?.type === 'note' && (
          <Row label={t('docs.kind.note')}>
            <Select
              label={t('docs.kind.note')}
              value={line.tone}
              options={(['info', 'good', 'warn'] as const).map((tone) => [
                tone,
                t(`docs.tone.${tone}`),
              ])}
              onChange={(tone) => editor.update(() => $setTone(tone))}
            />
          </Row>
        )}
      </Part>
      {table && (
        <Part title={t('slides.kind.table')}>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              aria-pressed={table.header}
              onClick={() => editor.update(() => $setHeader(!table.header))}
              className="slide-field slide-field--button"
            >
              {t(table.header ? 'slides.table.noHeader' : 'slides.table.withHeader')}
            </button>
            <button
              type="button"
              onClick={() => editor.update($evenColumns)}
              className="slide-field slide-field--button"
            >
              {t('slides.table.evenColumns')}
            </button>
            {table.widths && (
              <button
                type="button"
                onClick={() => editor.update(() => $setWidths(undefined))}
                className="slide-field slide-field--button"
              >
                {t('docs.table.byWords')}
              </button>
            )}
          </div>
          <p className="text-xs leading-5 text-fg-muted">{t('docs.table.hint')}</p>
        </Part>
      )}
    </>
  );
}

function Thing({
  block,
  onData,
}: {
  readonly block: Chart | Picture;
  readonly onData: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const [editor] = useLexicalComposerContext();
  const change = (next: DocBlock): void => editor.update(() => $changeBlock(block.id, () => next));
  const caption = (
    <Row label={t('docs.caption')}>
      <LineField
        label={t('docs.caption')}
        value={block.caption ?? ''}
        placeholder={t('docs.caption.hint')}
        onChange={(words) => {
          const { caption: _before, ...rest } = block;
          change(words === '' ? rest : { ...rest, caption: words });
        }}
      />
    </Row>
  );
  if (block.type === 'chart')
    return (
      <Part title={t('slides.kind.chart')}>
        <button
          type="button"
          onClick={onData}
          className="slide-field slide-field--button w-full justify-center"
        >
          <Table2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          <span>{t('slides.edit.numbers')}</span>
        </button>
        <Row label={t('slides.edit.chartKind')}>
          <Choice
            label={t('slides.edit.chartKind')}
            options={CHARTS}
            value={block.chart}
            onChange={(chart) => change({ ...block, chart })}
          />
        </Row>
        <Row label={t('slides.edit.standOut')}>
          <Select
            label={t('slides.edit.standOut')}
            value={block.mark ?? ''}
            options={[
              ['', t('slides.color.none')],
              ...block.categories.map((name) => [name, name] as const),
            ]}
            onChange={(mark) => {
              const { mark: _before, ...rest } = block;
              change(mark === '' ? rest : { ...rest, mark });
            }}
          />
        </Row>
        {caption}
      </Part>
    );
  return (
    <Part title={t('slides.kind.image')}>
      <Row label={t('docs.width')}>
        <Opacity
          label={t('docs.width')}
          value={block.width}
          onChange={(width) => change({ ...block, width: Math.max(0.1, width) })}
        />
      </Row>
      <Row label={t('slides.edit.align')}>
        <Choice
          label={t('slides.edit.align')}
          options={ALIGNMENTS.slice(0, 3)}
          value={block.align ?? 'center'}
          onChange={(align) => align !== 'justify' && change({ ...block, align })}
        />
      </Row>
      <Row label={t('slides.kind.image')}>
        <SlidePictureMenu
          label={t('slides.edit.swapPicture')}
          buttonClass="slide-field slide-field--button"
          button={
            <>
              <ImageUp className="h-4 w-4" strokeWidth={1.75} aria-hidden />
              <span>{t('slides.edit.swapPicture')}</span>
            </>
          }
          onChoose={(asset) => change({ ...block, asset: asset.id })}
        />
      </Row>
      {caption}
    </Part>
  );
}

export function DocInspector({
  doc,
  now,
  tab,
  onTab,
  onStyle,
  onHeader,
  onData,
}: {
  readonly doc: Doc;
  readonly now: DocNow | null;
  readonly tab: DocTab;
  readonly onTab: (tab: DocTab | null) => void;
  readonly onStyle: (style: DocStyleId) => void;
  readonly onHeader: (header: string) => void;
  readonly onData: (block: string) => void;
}): JSX.Element {
  const { t } = useI18n();
  // The look a template came with stays on offer after another one has been tried.
  const [own, setOwn] = useState(isOwnStyle(doc.style) ? doc.style : null);
  if (isOwnStyle(doc.style) && doc.style !== own) setOwn(doc.style);
  const thing = now?.thing ? doc.blocks.find((block) => block.id === now.thing) : undefined;
  const drawn = thing?.type === 'chart' || thing?.type === 'image' ? thing : null;
  return (
    <aside className="slides-inspector" data-testid="doc-inspector" {...keepsTyping}>
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border-default px-3">
        {(
          [
            ['properties', 'slides.edit.properties'],
            ['style', 'slides.edit.look'],
          ] as const
        ).map(([name, label]) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={tab === name}
            onClick={() => onTab(name)}
            className="slide-tab"
          >
            {t(label)}
          </button>
        ))}
        <span className="ml-auto">
          <Tool label={t('common.close')} Icon={X} onClick={() => onTab(null)} />
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'style' ? (
          <div className="grid grid-cols-2 gap-3 p-4">
            {own && (
              <button
                type="button"
                aria-pressed={doc.style === own}
                onClick={() => onStyle(own)}
                className="no-ix doc-look"
              >
                <DocThumb doc={{ ...doc, style: own }} />
                <span>{t('templates.own.look')}</span>
              </button>
            )}
            {DOC_STYLES.map(({ id }) => (
              <button
                key={id}
                type="button"
                aria-pressed={doc.style === id}
                onClick={() => onStyle(id)}
                className="no-ix doc-look"
              >
                <DocThumb doc={{ ...doc, style: id }} />
                <span>{t(DOC_STYLE_LABELS[id])}</span>
              </button>
            ))}
          </div>
        ) : (
          <>
            {drawn && <Thing block={drawn} onData={() => onData(drawn.id)} />}
            {!drawn && now?.line && <Lines now={now} doc={doc} />}
            <Part title={t('docs.whole')}>
              <Row label={t('docs.header')}>
                <LineField
                  label={t('docs.header')}
                  value={doc.header ?? ''}
                  placeholder={t('docs.header.hint')}
                  onChange={onHeader}
                />
              </Row>
              <p className="text-xs leading-5 text-fg-muted">{t('docs.whole.hint')}</p>
            </Part>
          </>
        )}
      </div>
    </aside>
  );
}
