// What the right mouse button offers in the editor, for what is picked or for the empty page.

import {
  copiedLooks,
  type SlideChange,
  type SlideElement,
  type SlidePage,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { editsFor } from './slideEdits.js';
import { SlideMenu, type MenuAction } from './SlideMenu.js';
import { useSlidePart } from './slidePart.js';
import { tableActions } from './tableActions.js';

/** Whose looks were copied; like the clipboard, it lives as long as the window. */
let model: SlideElement | null = null;
export const copyLooks = (element: SlideElement): void => {
  model = element;
};
export const pasteLooks = (
  page: SlidePage,
  picked: readonly SlideElement[],
  onChange: (changes: readonly SlideChange[]) => void,
): void => {
  const from = model;
  if (from)
    onChange(
      picked.map((element) => ({
        ...{ op: 'format', page: page.id, element: element.id },
        ...copiedLooks(from, element),
      })),
    );
};

const command = (key: string): string =>
  /mac/i.test(navigator.platform) ? `⌘${key}` : `Ctrl+${key}`;

export interface EditorCommands {
  readonly cut: () => void;
  readonly copy: () => void;
  readonly paste: () => void;
  readonly canPaste: boolean;
  readonly pickAll: () => void;
  readonly askAgent: () => void;
  readonly comment: () => void;
  readonly pageSettings: () => void;
}

export function SlideEditorMenu({
  at,
  page,
  picked,
  commands,
  onChange,
  onClose,
}: {
  readonly at: { readonly x: number; readonly y: number };
  readonly page: SlidePage;
  readonly picked: readonly SlideElement[];
  readonly commands: EditorCommands;
  readonly onChange: (changes: readonly SlideChange[]) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { t } = useI18n();
  // Another cell under the pointer makes it another menu.
  useSlidePart((state) => state.part);
  const edits = editsFor({ page, picked, onChange });
  const paste: MenuAction = {
    label: t('slides.menu.paste'),
    keys: command('V'),
    disabled: !commands.canPaste,
    run: commands.paste,
  };
  const comment: MenuAction = { label: t('slides.comment.add'), run: commands.comment };
  const [table] = picked.length === 1 ? picked : [];
  const act = table?.type === 'table' ? tableActions(table, page.id, onChange) : null;
  const lines: readonly (readonly MenuAction[])[] = act
    ? [
        [
          { label: t('slides.table.merge'), ...act.merge },
          { label: t('slides.table.split'), ...act.split },
        ].filter(({ disabled }) => !disabled),
        [
          { label: t('slides.table.rowAbove'), ...act.rowAbove },
          { label: t('slides.table.rowBelow'), ...act.rowBelow },
          { label: t('slides.table.columnLeft'), ...act.columnLeft },
          { label: t('slides.table.columnRight'), ...act.columnRight },
          { label: t('slides.table.dropRow'), ...act.dropRow },
          { label: t('slides.table.dropColumn'), ...act.dropColumn },
        ],
        [
          { label: t('slides.table.evenRows'), ...act.evenRows },
          { label: t('slides.table.evenColumns'), ...act.evenColumns },
        ],
      ]
    : [];
  /** What is about the element as a whole, and out of place inside one of its cells. */
  const ofElement: readonly (readonly MenuAction[])[] = [
    [
      { label: t('slides.menu.cut'), keys: command('X'), run: commands.cut },
      { label: t('slides.menu.copy'), keys: command('C'), run: commands.copy },
      paste,
    ],
    [
      { label: t('slides.menu.copyLooks'), run: () => copyLooks(picked[0]!) },
      {
        label: t('slides.menu.pasteLooks'),
        disabled: model === null,
        run: () => pasteLooks(page, picked, onChange),
      },
    ],
    [
      {
        label: t('slides.edit.forward'),
        keys: command(']'),
        run: () => edits.order('forward'),
      },
      {
        label: t('slides.edit.backward'),
        keys: command('['),
        run: () => edits.order('backward'),
      },
      { label: t('slides.edit.front'), run: () => edits.order('front') },
      { label: t('slides.edit.back'), run: () => edits.order('back') },
    ],
    [
      ...(picked.length > 1 && !edits.grouped
        ? [{ label: t('slides.edit.group'), keys: command('G'), run: edits.group }]
        : []),
      ...(edits.grouped ? [{ label: t('slides.edit.ungroup'), run: edits.ungroup }] : []),
      {
        label: t(edits.locked ? 'slides.edit.unlock' : 'slides.edit.lock'),
        run: () => edits.lock(!edits.locked),
      },
    ],
  ];
  const groups: readonly (readonly MenuAction[])[] =
    picked.length === 0
      ? [
          [comment],
          [
            paste,
            { label: t('slides.menu.pickAll'), keys: command('A'), run: commands.pickAll },
            { label: t('slides.menu.page'), run: commands.pageSettings },
          ],
        ]
      : [
          [{ label: t('slides.edit.askAgent'), run: commands.askAgent }, comment],
          ...lines,
          ...(act?.inCell ? [] : ofElement),
          [
            {
              label: t(act?.inCell ? 'slides.table.remove' : 'common.delete'),
              disabled: edits.locked,
              run: edits.remove,
            },
          ],
        ];
  return <SlideMenu x={at.x} y={at.y} groups={groups} onClose={onClose} />;
}
