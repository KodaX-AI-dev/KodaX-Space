// The pages of a slide template the way the user would have them.

import { layoutSlidePage, pageInStyle, type SlidePage } from '@kodax-space/space-ipc-schema';
import type { SharedSlideTemplate } from '../slides/slideTemplateChoice.js';
import { slideTemplateDeck } from '../slides/templates/index.js';

/** In the style that was chosen, and with the user's own title on the cover once there is one. */
export function styledPages(
  { id, style }: Pick<SharedSlideTemplate, 'id' | 'style'>,
  topic: string | null,
  locale: string,
): readonly SlidePage[] {
  return slideTemplateDeck(id, locale).pages.map((page, at) =>
    at === 0 && topic !== null
      ? layoutSlidePage('own', { layout: 'cover', title: topic }, style)
      : pageInStyle(page, style),
  );
}
