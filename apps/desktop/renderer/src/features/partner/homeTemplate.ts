// The template that waits in the line on the home page. Each kind of work keeps its own; at most
// one of them is chosen.

import { useBoardTemplate } from '../boards/boardTemplateChoice.js';
import { useDocTemplate } from '../docs/docTemplateChoice.js';
import { useSheetTemplate } from '../sheets/sheetTemplateChoice.js';
import { useSlideTemplate } from '../slides/slideTemplateChoice.js';

/** The id of the ready-made one, `own` for one of the user's own. */
export function useHomeTemplate(): string | null {
  const deck = useSlideTemplate((state) => state.chosen);
  const doc = useDocTemplate((state) => state.chosen);
  const book = useSheetTemplate((state) => state.chosen);
  const board = useBoardTemplate((state) => state.chosen);
  const chosen = deck ?? doc ?? book ?? board;
  return chosen && ('own' in chosen ? 'own' : chosen.id);
}

export function dropHomeTemplate(): void {
  useSlideTemplate.getState().choose(null);
  useDocTemplate.getState().choose(null);
  useSheetTemplate.getState().choose(null);
  useBoardTemplate.getState().choose(null);
}
