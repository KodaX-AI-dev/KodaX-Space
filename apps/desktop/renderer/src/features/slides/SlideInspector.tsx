// What is picked, with its settings by name; the looks; and everything on the page as a list. The
// quick bar beside what is picked has the few of these people need most.

import type { ReactNode } from 'react';
import {
  Bold,
  ChartColumn,
  Copy,
  Crop,
  Group,
  ImageUp,
  Italic,
  Lock,
  LockOpen,
  type LucideIcon,
  Scan,
  Shapes,
  Strikethrough,
  Table2,
  Trash2,
  Type,
  Underline,
  Ungroup,
  X,
  Image as ImageIcon,
} from 'lucide-react';
import {
  pageInStyle,
  slidePageStyle,
  slideStyle,
  slideTone,
  slideToneSchema,
  isOwnStyle,
  SLIDE_STYLES,
  type SlideChange,
  type SlideDeck,
  type SlideElement,
  type SlidePage,
  type SlideShape,
  type SlideStyleId,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import {
  ALIGNS,
  CHARTS,
  Choice,
  ColorMenu,
  FaceMenu,
  fromCm,
  NumberField,
  Opacity,
  ORDERS,
  PlaceTools,
  Select,
  ShapeGrid,
  SHAPES,
  TextSize,
  toCm,
  Tool,
  toPt,
  VALIGNS,
} from './slideControls.js';
import { editsFor } from './slideEdits.js';
import { looksNow, keepsTyping, useSlidePart } from './slidePart.js';
import { SLIDE_STYLE_LABELS, slideElementLabel, slideElementsLabel } from './slideLabels.js';
import { SlidePageView } from './SlidePageView.js';
import { SlidePictureMenu } from './SlidePictureMenu.js';
import { SlidePopover } from './SlidePopover.js';
import type { InspectorTab } from './SlideToolbar.js';

const FITS = [
  ['cover', Crop, 'slides.edit.fill'],
  ['contain', Scan, 'slides.edit.whole'],
] as const;
const KINDS: Readonly<Record<SlideElement['type'], LucideIcon>> = {
  text: Type,
  image: ImageIcon,
  rect: Shapes,
  chart: ChartColumn,
  table: Table2,
};

export interface PickedProps {
  readonly page: SlidePage;
  readonly styleId: string;
  readonly picked: readonly SlideElement[];
  readonly onChange: (changes: readonly SlideChange[]) => void;
  readonly onOpenData: () => void;
  readonly onDuplicate: () => void;
  readonly onComment: () => void;
}

function Section({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <section className="space-y-2.5 border-b border-border-default px-4 py-3.5 last:border-0">
      <h3 className="text-xs font-semibold text-fg-primary">{title}</h3>
      {children}
    </section>
  );
}

function Row({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <div className="flex min-h-[30px] items-center gap-2">
      <span className="w-[46px] shrink-0 text-xs text-fg-muted">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

const TONES = slideToneSchema.options;

function PageProperties({
  page,
  styleId,
  brand,
  onChange,
}: PickedProps & { readonly brand: string | undefined }): JSX.Element {
  const { t } = useI18n();
  const shown = slideTone(slideStyle(styleId), page);
  return (
    <>
      <Section title={t('slides.edit.thisPage')}>
        <div className="grid grid-cols-4 gap-1.5" role="group" aria-label={t('slides.edit.tone')}>
          {TONES.map((tone) => {
            const style = slidePageStyle(styleId, { ...page, tone });
            return (
              <button
                key={tone}
                type="button"
                aria-pressed={tone === shown}
                onClick={() => onChange([{ op: 'tone', page: page.id, tone }])}
                className="no-ix group min-w-0 text-center focus-visible:outline-none"
              >
                <span
                  className="flex aspect-video items-center justify-center rounded-md text-[13px] font-semibold outline outline-1 outline-border-default group-hover:outline-border-strong group-focus-visible:outline-2 group-focus-visible:outline-[#2f6fd6] group-aria-pressed:outline-2 group-aria-pressed:outline-offset-1 group-aria-pressed:outline-[#2f6fd6]"
                  style={{ background: style.background, color: style.ink }}
                  aria-hidden
                >
                  Aa
                </span>
                <span className="mt-1 block truncate text-[11px] text-fg-muted">
                  {t(`slides.tone.${tone}`)}
                </span>
              </button>
            );
          })}
        </div>
        <Row label={t('slides.color.background')}>
          <ColorMenu
            label={t('slides.color.background')}
            color={page.background ?? 'background'}
            page={page}
            styleId={styleId}
            wide
            onChoose={(color) => onChange([{ op: 'background', page: page.id, color }])}
            {...(page.background === undefined
              ? {}
              : { onReset: () => onChange([{ op: 'background', page: page.id }]) })}
          />
        </Row>
        <Row label={t('slides.edit.brand')}>
          <span className="slide-field w-full">
            <input
              key={brand}
              defaultValue={brand ?? ''}
              maxLength={60}
              aria-label={t('slides.edit.brand')}
              placeholder={t('slides.edit.brandHint')}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
              onBlur={(event) => {
                const next = event.target.value.trim();
                if (next !== (brand ?? '')) onChange([{ op: 'brand', brand: next }]);
              }}
            />
          </span>
        </Row>
      </Section>
      <Section title={t('slides.edit.notesLabel')}>
        <textarea
          key={`${page.id}:${page.notes ?? ''}`}
          defaultValue={page.notes ?? ''}
          maxLength={4000}
          rows={7}
          placeholder={t('slides.edit.notes')}
          aria-label={t('slides.edit.notesLabel')}
          onBlur={(event) => {
            const notes = event.target.value;
            if (notes !== (page.notes ?? '')) onChange([{ op: 'notes', page: page.id, notes }]);
          }}
          className="w-full resize-y rounded-lg bg-surface-2 px-2.5 py-2 text-xs leading-5 text-fg-primary outline-none placeholder:text-fg-muted focus:ring-1 focus:ring-accent-border"
        />
      </Section>
      <p className="px-4 py-3.5 text-xs leading-5 text-fg-muted">{t('slides.edit.hint')}</p>
    </>
  );
}

function ShapeButton({
  value,
  onChoose,
}: {
  readonly value: SlideShape;
  readonly onChoose: (shape: SlideShape) => void;
}): JSX.Element {
  const { t } = useI18n();
  const [, Icon, name] = SHAPES.find(([shape]) => shape === value)!;
  return (
    <SlidePopover
      label={t('slides.edit.shape')}
      className="!p-1.5"
      buttonClass="slide-field slide-field--button"
      button={
        <>
          <Icon className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          <span>{t(name)}</span>
        </>
      }
    >
      {(close) => (
        <ShapeGrid
          value={value}
          onChoose={(shape) => {
            close();
            onChoose(shape);
          }}
        />
      )}
    </SlidePopover>
  );
}

function PickedProperties(props: PickedProps): JSX.Element {
  const { t } = useI18n();
  const { page, styleId, picked, onChange } = props;
  const edits = editsFor(props);
  const [element] = picked.length === 1 ? picked : [];
  // Several of a kind take the same settings; what is shown is the first one's.
  const [first] = picked.every(({ type }) => type === picked[0]!.type) ? picked : [];
  const part = useSlidePart((state) => state.part);
  const words = first?.type === 'text' ? first : undefined;
  // What is marked in the text, when something is.
  const looks = first ? looksNow(first, part, slidePageStyle(styleId, page)) : {};
  const shape = first?.type === 'rect' ? first : undefined;
  const frame = first?.type === 'image' ? first : (words ?? shape);
  const at = { page: page.id, element: element?.id ?? '' };
  const paint = { page, styleId, wide: true } as const;
  const side = (name: 'x' | 'y' | 'w' | 'h', label: MessageKey, mark: MessageKey): JSX.Element => (
    <NumberField
      label={t(label)}
      mark={t(mark)}
      value={toCm(element![name])}
      step={0.1}
      {...(name === 'w' || name === 'h' ? { min: 0.1 } : {})}
      className="min-w-0 flex-1 basis-0"
      onChange={(cm) => onChange([{ op: 'box', ...at, [name]: fromCm(cm) }])}
    />
  );
  return (
    <>
      <Section
        title={slideElementsLabel(
          t,
          picked.map((item) => item.id),
        )}
      >
        {(words || first?.type === 'table') && (
          <>
            <Row label={t('slides.edit.typeface')}>
              <FaceMenu
                wide
                face={looks.typeface}
                onChange={(typeface) => edits.format({ typeface })}
              />
            </Row>
            <Row label={t('slides.edit.size')}>
              <TextSize size={looks.size ?? 24} onChange={(size) => edits.format({ size })} />
            </Row>
            <Row label={t('slides.edit.textStyle')}>
              <span className="slide-choice">
                {(
                  [
                    ['bold', Bold],
                    ['italic', Italic],
                    ['underline', Underline],
                    ['strike', Strikethrough],
                  ] as const
                ).map(([look, Icon]) => (
                  <Tool
                    key={look}
                    label={t(`slides.edit.${look}`)}
                    Icon={Icon}
                    pressed={looks[look] === true}
                    onClick={() => edits.format({ [look]: !looks[look] })}
                  />
                ))}
              </span>
            </Row>
            <Row label={t('slides.edit.align')}>
              <Choice
                label={t('slides.edit.align')}
                options={ALIGNS}
                value={looks.align ?? 'left'}
                onChange={(align) => edits.format({ align })}
              />
              <Choice
                label={t('slides.edit.valign')}
                options={VALIGNS}
                value={looks.valign ?? 'top'}
                onChange={(valign) => edits.format({ valign })}
              />
            </Row>
            <Row label={t('slides.edit.color')}>
              <ColorMenu
                label={t('slides.edit.color')}
                color={looks.color}
                {...paint}
                onChoose={(color) => edits.format({ color })}
              />
            </Row>
          </>
        )}
        {words && (
          <>
            <Row label={t('slides.edit.gaps')}>
              <NumberField
                label={t('slides.edit.spacing')}
                mark={t('slides.edit.markSpacing')}
                value={toPt(words.spacing ?? 0)}
                step={0.5}
                min={0}
                max={15}
                className="min-w-0 flex-1 basis-0"
                onChange={(pt) => edits.format({ spacing: pt / 0.75 })}
              />
              <NumberField
                label={t('slides.edit.leading')}
                mark={t('slides.edit.markLeading')}
                value={words.leading ?? 1.3}
                step={0.1}
                min={0.8}
                max={3}
                className="min-w-0 flex-1 basis-0"
                onChange={(leading) => edits.format({ leading })}
              />
            </Row>
            <Row label={t('slides.edit.ground')}>
              <ColorMenu
                label={t('slides.edit.ground')}
                color={words.fill}
                {...paint}
                onChoose={(fill) => edits.format({ fill })}
                resetLabel={t('slides.edit.without')}
                {...(words.fill ? { onReset: () => edits.format({ fill: null }) } : {})}
              />
            </Row>
          </>
        )}
        {shape && (
          <>
            <Row label={t('slides.edit.shape')}>
              <ShapeButton
                value={shape.shape ?? 'rect'}
                onChoose={(to) => edits.format({ shape: to })}
              />
            </Row>
            <Row label={t('slides.edit.color')}>
              <ColorMenu
                label={t('slides.edit.color')}
                color={shape.fill}
                {...paint}
                onChoose={(color) => edits.format({ color })}
              />
            </Row>
          </>
        )}
        {element?.type === 'image' && (
          <>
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
                onChoose={(asset) => onChange([{ op: 'image', ...at, image: asset.id }])}
              />
            </Row>
            <Row label={t('slides.edit.show')}>
              <Choice
                label={t('slides.edit.show')}
                options={FITS}
                value={element.fit}
                onChange={(fit) => onChange([{ op: 'image', ...at, fit }])}
              />
            </Row>
          </>
        )}
        {(element?.type === 'chart' || element?.type === 'table') && (
          <>
            {element.type === 'chart' ? (
              <button
                type="button"
                onClick={props.onOpenData}
                className="slide-field slide-field--button w-full justify-center"
              >
                <Table2 className="h-4 w-4" strokeWidth={1.75} aria-hidden />
                <span>{t('slides.edit.numbers')}</span>
              </button>
            ) : (
              <p className="text-xs leading-5 text-fg-muted">{t('slides.table.hint')}</p>
            )}
            {element.type === 'chart' ? (
              <Row label={t('slides.edit.chartKind')}>
                <Choice
                  label={t('slides.edit.chartKind')}
                  options={CHARTS}
                  value={element.chart}
                  onChange={(chart) => onChange([{ op: 'chart', ...at, chart }])}
                />
              </Row>
            ) : (
              <Row label={t('slides.table.fill')}>
                <ColorMenu
                  label={t('slides.table.fill')}
                  color={looks.fill}
                  {...paint}
                  onChoose={(fill) => edits.format({ fill })}
                  resetLabel={t('slides.edit.without')}
                  {...(looks.fill ? { onReset: () => edits.format({ fill: null }) } : {})}
                />
              </Row>
            )}
            <Row label={t('slides.edit.standOut')}>
              {element.type === 'chart' ? (
                <Select
                  label={t('slides.edit.standOut')}
                  value={element.mark ?? ''}
                  options={[
                    ['', t('slides.color.none')],
                    ...element.categories.map((name) => [name, name] as const),
                  ]}
                  onChange={(mark) => onChange([{ op: 'chart', ...at, mark: mark || null }])}
                />
              ) : (
                <Select
                  label={t('slides.edit.standOut')}
                  value={String(element.mark ?? '')}
                  options={[
                    ['', t('slides.color.none')],
                    ...element.rows
                      .map(([name], row) => [String(row), name || String(row)] as const)
                      .slice(1),
                  ]}
                  onChange={(mark) =>
                    onChange([
                      { op: 'table', ...at, rows: element.rows, mark: Number(mark) || null },
                    ])
                  }
                />
              )}
            </Row>
          </>
        )}
        {frame && (
          <>
            <Row label={t('slides.edit.border')}>
              <ColorMenu
                label={t('slides.edit.border')}
                color={frame.border?.color}
                {...paint}
                onChoose={(color) =>
                  edits.format({ border: { color, width: frame.border?.width ?? 3 } })
                }
                resetLabel={t('slides.edit.without')}
                {...(frame.border ? { onReset: () => edits.format({ border: null }) } : {})}
              />
              {frame.border && (
                <NumberField
                  label={t('slides.edit.borderWidth')}
                  value={toPt(frame.border.width)}
                  unit="pt"
                  min={1}
                  max={18}
                  className="w-[60px]"
                  onChange={(pt) =>
                    edits.format({ border: { ...frame.border!, width: Math.max(1, pt / 0.75) } })
                  }
                />
              )}
            </Row>
            <Row label={t('slides.edit.opacity')}>
              <Opacity
                value={frame.opacity ?? 1}
                onChange={(opacity) => edits.format({ opacity })}
              />
            </Row>
          </>
        )}
        {!element && (
          <p className="text-xs leading-5 text-fg-muted">{t('slides.edit.severalHint')}</p>
        )}
      </Section>
      <Section title={t('slides.edit.placeAndSize')}>
        <div className="flex flex-wrap gap-1.5">
          <PlaceTools edits={edits} count={picked.length} />
        </div>
        {element && (
          <>
            <Row label={t('slides.edit.where')}>
              {side('x', 'slides.edit.fromLeft', 'slides.edit.markLeft')}
              {side('y', 'slides.edit.fromTop', 'slides.edit.markTop')}
            </Row>
            <Row label={t('slides.edit.howLarge')}>
              {side('w', 'slides.edit.width', 'slides.edit.markWidth')}
              {side('h', 'slides.edit.height', 'slides.edit.markHeight')}
            </Row>
          </>
        )}
        {element && frame && (
          <Row label={t('slides.edit.turn')}>
            <NumberField
              label={t('slides.edit.turn')}
              value={frame.rotate ?? 0}
              unit="°"
              min={-180}
              max={180}
              className="min-w-0 flex-1 basis-0"
              onChange={(rotate) => edits.format({ rotate })}
            />
          </Row>
        )}
        <Row label={t('slides.edit.layer')}>
          <span className="slide-choice">
            {ORDERS.map(([to, Icon, label]) => (
              <Tool key={to} label={t(label)} Icon={Icon} onClick={() => edits.order(to)} />
            ))}
          </span>
        </Row>
      </Section>
      <div className="grid grid-cols-2 gap-1.5 px-4 py-3.5">
        <button
          type="button"
          onClick={() => edits.lock(!edits.locked)}
          className="slide-field slide-field--button justify-center"
        >
          {edits.locked ? (
            <LockOpen className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          ) : (
            <Lock className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          )}
          <span>{t(edits.locked ? 'slides.edit.unlock' : 'slides.edit.lock')}</span>
        </button>
        <button
          type="button"
          disabled={picked.length < 2}
          onClick={edits.grouped ? edits.ungroup : edits.group}
          className="slide-field slide-field--button justify-center disabled:opacity-40"
        >
          {edits.grouped ? (
            <Ungroup className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          ) : (
            <Group className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          )}
          <span>{t(edits.grouped ? 'slides.edit.ungroup' : 'slides.edit.group')}</span>
        </button>
        <button
          type="button"
          onClick={props.onDuplicate}
          className="slide-field slide-field--button justify-center"
        >
          <Copy className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          <span>{t('slides.edit.duplicate')}</span>
        </button>
        <button
          type="button"
          onClick={edits.remove}
          disabled={edits.locked}
          className="slide-field slide-field--button justify-center disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden />
          <span>{t('common.delete')}</span>
        </button>
      </div>
    </>
  );
}

function Styles({
  deck,
  onChoose,
}: {
  readonly deck: SlideDeck;
  readonly onChoose: (style: SlideStyleId) => void;
}): JSX.Element {
  const { t } = useI18n();
  // Its pages were drawn elsewhere, in colors of their own that no other style would change.
  if (isOwnStyle(deck.style))
    return (
      <div className="p-4" data-testid="slide-style-menu">
        <SlidePageView page={deck.pages[0]!} styleId={deck.style} />
        <p className="mt-3 text-xs leading-5 text-fg-secondary">{t('templates.own.style')}</p>
      </div>
    );
  return (
    <div className="grid grid-cols-2 gap-3 p-4" data-testid="slide-style-menu">
      {SLIDE_STYLES.map((style) => (
        <button
          key={style.id}
          type="button"
          aria-pressed={deck.style === style.id}
          onClick={() => onChoose(style.id)}
          className="no-ix group min-w-0 text-left focus-visible:outline-none"
        >
          <span
            className="block overflow-hidden rounded-md outline outline-1 outline-border-default group-hover:outline-border-strong group-focus-visible:outline-2 group-focus-visible:outline-[#2f6fd6] group-aria-pressed:outline-2 group-aria-pressed:outline-offset-1 group-aria-pressed:outline-[#2f6fd6]"
            aria-hidden
          >
            <SlidePageView page={pageInStyle(deck.pages[0]!, style.id)} styleId={style.id} />
          </span>
          <span className="mt-1.5 block truncate text-[11px] text-fg-secondary">
            {t(SLIDE_STYLE_LABELS[style.id]!)}
          </span>
        </button>
      ))}
    </div>
  );
}

function Layers({
  page,
  picked,
  onPick,
}: {
  readonly page: SlidePage;
  readonly picked: readonly SlideElement[];
  readonly onPick: (elements: readonly SlideElement[]) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <ul className="p-2" data-testid="slide-layers">
      {[...page.elements].reverse().map((element) => {
        const Icon = KINDS[element.type];
        const among = picked.includes(element);
        return (
          <li key={element.id}>
            <button
              type="button"
              aria-pressed={among}
              onClick={(event) =>
                onPick(
                  event.shiftKey || event.metaKey
                    ? among
                      ? picked.filter((item) => item !== element)
                      : [...picked, element]
                    : [element],
                )
              }
              className="no-ix flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-fg-secondary hover:bg-hover-bg aria-pressed:bg-accent-soft aria-pressed:text-fg-primary"
            >
              <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
              <span className="shrink-0">{slideElementLabel(t, element.id)}</span>
              {element.type === 'text' && (
                <span className="min-w-0 truncate text-fg-muted">{element.text}</span>
              )}
              {element.locked && (
                <Lock className="ml-auto h-3 w-3 shrink-0 text-fg-muted" aria-hidden />
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const TABS = [
  ['properties', 'slides.edit.properties'],
  ['style', 'slides.edit.look'],
  ['layers', 'slides.edit.layers'],
] as const;

export function SlideInspector({
  tab,
  deck,
  onTab,
  onPick,
  ...props
}: PickedProps & {
  readonly tab: InspectorTab;
  readonly deck: SlideDeck;
  readonly onTab: (tab: InspectorTab | null) => void;
  readonly onPick: (elements: readonly SlideElement[]) => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <aside className="slides-inspector" data-testid="slide-inspector" {...keepsTyping}>
      <div className="flex h-11 shrink-0 items-center gap-1 border-b border-border-default pl-3 pr-1.5">
        <div className="slide-choice flex-1" role="tablist">
          {TABS.map(([name, label]) => (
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
        </div>
        <Tool label={t('common.close')} Icon={X} onClick={() => onTab(null)} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'style' && (
          <Styles deck={deck} onChoose={(style) => props.onChange([{ op: 'style', style }])} />
        )}
        {tab === 'layers' && <Layers page={props.page} picked={props.picked} onPick={onPick} />}
        {tab === 'properties' &&
          (props.picked.length > 0 ? (
            <PickedProperties {...props} />
          ) : (
            <PageProperties {...props} brand={deck.brand} />
          ))}
      </div>
    </aside>
  );
}
