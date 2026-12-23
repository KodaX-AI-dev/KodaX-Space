import type { MessageKey } from '../../i18n/messages.js';

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

/** Names people see for the shared slide styles, in the order they are offered. */
export const SLIDE_STYLE_LABELS: Readonly<Record<string, MessageKey>> = {
  mist: 'partner.slides.style.mist',
  silk: 'partner.slides.style.silk',
  ridge: 'partner.slides.style.ridge',
  gallery: 'partner.slides.style.gallery',
  studio: 'partner.slides.style.studio',
  vermilion: 'partner.slides.style.vermilion',
  noir: 'partner.slides.style.noir',
  dune: 'partner.slides.style.dune',
};

const NAMED: Readonly<Record<string, MessageKey>> = {
  title: 'slides.element.title',
  subtitle: 'slides.element.subtitle',
  body: 'slides.element.body',
  chart: 'slides.element.chart',
  table: 'slides.element.table',
  source: 'slides.element.source',
  picture: 'slides.element.picture',
  logo: 'slides.element.logo',
  'left-heading': 'slides.element.leftHeading',
  'left-body': 'slides.element.leftBody',
  'right-heading': 'slides.element.rightHeading',
  'right-body': 'slides.element.rightBody',
  line: 'slides.element.line',
  eyebrow: 'slides.element.eyebrow',
  figure: 'slides.element.figure',
  'figure-label': 'slides.element.figureLabel',
  mark: 'slides.element.quoteMark',
  badge: 'slides.element.badge',
  by: 'slides.element.by',
  role: 'slides.element.role',
  meta: 'slides.element.meta',
  strip: 'slides.element.strip',
  'strip-label': 'slides.element.stripLabel',
  'strip-text': 'slides.element.stripText',
  'left-card': 'slides.element.leftCard',
  'left-line': 'slides.element.leftLine',
  'right-card': 'slides.element.rightCard',
  'right-line': 'slides.element.rightLine',
};
const NUMBERED: Readonly<Record<string, MessageKey>> = {
  item: 'slides.element.item',
  number: 'slides.element.number',
  label: 'slides.element.label',
  text: 'slides.element.text',
  image: 'slides.element.image',
  card: 'slides.element.card',
  line: 'slides.element.lineNumbered',
  dot: 'slides.element.dot',
  heading: 'slides.element.heading',
  body: 'slides.element.bodyNumbered',
  note: 'slides.element.note',
  when: 'slides.element.when',
  mark: 'slides.element.mark',
  shape: 'slides.element.shape',
  chart: 'slides.element.chartNumbered',
  table: 'slides.element.tableNumbered',
  tag: 'slides.element.tag',
  chip: 'slides.element.chip',
  list: 'slides.element.list',
  action: 'slides.element.action',
  who: 'slides.element.who',
  aside: 'slides.element.aside',
};

/** The name a person would use for an element, from the id the layout gave it. */
export function slideElementLabel(t: Translate, id: string): string {
  const named = Object.hasOwn(NAMED, id) ? NAMED[id] : undefined;
  if (named) return t(named);
  const [, kind = '', index = ''] = /^([a-z]+)-(\d+)$/.exec(id) ?? [];
  const numbered = Object.hasOwn(NUMBERED, kind) ? NUMBERED[kind] : undefined;
  return numbered ? t(numbered, { index }) : t('slides.element.other');
}

export function slideElementsLabel(t: Translate, ids: readonly string[]): string {
  const first = slideElementLabel(t, ids[0] ?? '');
  return ids.length > 1 ? t('slides.element.andMore', { first, count: ids.length }) : first;
}
