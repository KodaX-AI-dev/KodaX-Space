// The looks a workbook can have. Cells name a color by what it is for, so that a workbook can be put
// into another look as a whole.

export const SHEET_STYLE_IDS = ['blue', 'plain', 'green', 'warm', 'slate', 'lined'] as const;

export interface SheetStyle {
  readonly id: (typeof SHEET_STYLE_IDS)[number];
  /** The row of names and the words on it. */
  readonly head: string;
  readonly onhead: string;
  /** A quiet ground, for totals and what is to be filled in. */
  readonly soft: string;
  readonly accent: string;
  readonly muted: string;
  readonly line: string;
  readonly charts: readonly string[];
  /** Every cell of a table has lines around it, as on a form. */
  readonly lined?: true;
}

export const SHEET_STYLES: readonly SheetStyle[] = [
  {
    ...{ id: 'blue', head: '#2F5583', onhead: '#FFFFFF', soft: '#EAF0F7', accent: '#2F5583' },
    ...{ muted: '#667085', line: '#C9D5E3' },
    charts: ['#3D6AA3', '#E08A3C', '#5BA58C', '#C9566B', '#8A78C2', '#B9A23E'],
  },
  {
    ...{ id: 'plain', head: '#F2F3F5', onhead: '#1F2328', soft: '#F7F8F9', accent: '#1F2328' },
    ...{ muted: '#6B7280', line: '#D6D9DE' },
    charts: ['#4B5563', '#E08A3C', '#5B8DB8', '#8FA876', '#B5798F', '#A8A29E'],
  },
  {
    ...{ id: 'green', head: '#2E6B52', onhead: '#FFFFFF', soft: '#E9F3EE', accent: '#2E6B52' },
    ...{ muted: '#64736C', line: '#C4DACF' },
    charts: ['#3C8A6A', '#E3A13F', '#4F86B0', '#C7604F', '#8D9F3C', '#7C74A8'],
  },
  {
    ...{ id: 'warm', head: '#F6E7D7', onhead: '#5C3A1E', soft: '#FBF4EC', accent: '#A8592A' },
    ...{ muted: '#85705E', line: '#E6D3BF' },
    charts: ['#C9713B', '#5E8C87', '#D9A441', '#8C6A9E', '#B24C52', '#7C8F4E'],
  },
  {
    ...{ id: 'slate', head: '#262B33', onhead: '#FFFFFF', soft: '#EEF0F3', accent: '#262B33' },
    ...{ muted: '#6A7280', line: '#CBD0D8' },
    charts: ['#3A4350', '#2C9BB3', '#E56B4E', '#E2B13C', '#7A8CA3', '#65A07A'],
  },
  {
    ...{ id: 'lined', head: '#FFFFFF', onhead: '#111111', soft: '#F5F5F5', accent: '#111111' },
    ...{ muted: '#666666', line: '#333333' },
    charts: ['#444444', '#8C8C8C', '#BF6F4A', '#5F87A8', '#A9A15A', '#7D6E92'],
    lined: true,
  },
];
export const sheetStyle = (id: SheetStyle['id']): SheetStyle =>
  SHEET_STYLES.find((style) => style.id === id)!;

/** The color itself of one that is named by what it is for. */
export const sheetColor = (color: string, style: SheetStyle): string =>
  color.startsWith('#')
    ? color
    : style[color as 'head' | 'onhead' | 'soft' | 'accent' | 'muted' | 'line'];

/** Colors for the words of a list, light enough for dark letters on them. */
export const OPTION_COLORS = [
  ...['#CFE0F5', '#D3EBDC', '#FBE3B8', '#F8D0CB', '#E2D8F3', '#CDEAEC'],
  ...['#F6D5E3', '#E3E6EA'],
] as const;
/** What a word in a list usually stands for, so that done is green and late is red. */
export function optionColor(text: string, at: number): string {
  const kinds: readonly (readonly [RegExp, string])[] = [
    [/未开始|待办|暂停|取消|无|not started|to ?do|paused|cancel/i, '#E3E6EA'],
    [
      /未完成|逾期|延期|风险|高|超支|缺货|拒绝|驳回|缺勤|旷工|late|overdue|risk|high|blocked/i,
      '#F8D0CB',
    ],
    [/待|审批|中$|注意|请假|waiting|pending|medium|review/i, '#FBE3B8'],
    [/进行|跟进|处理|in progress|doing|active/i, '#CFE0F5'],
    [/完成|正常|已|通过|成交|低|充足|出勤|done|complete|paid|won|low|ok\b/i, '#D3EBDC'],
  ];
  return (
    kinds.find(([words]) => words.test(text))?.[1] ?? OPTION_COLORS[at % OPTION_COLORS.length]!
  );
}
