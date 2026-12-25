// A board from what a template says is on it. Apart from the templates themselves, so that a place
// that has the text of one already does not bring in all of them.

import {
  boardOfParts,
  boardPartSchema,
  type Board,
  type BoardStyleId,
} from '@kodax-space/space-ipc-schema';
import type { BoardTemplateText } from './index.js';

export const boardOfText = (
  { title, subtitle, parts }: BoardTemplateText,
  style: BoardStyleId,
): Board =>
  boardOfParts({
    ...{ title, subtitle, style },
    parts: parts.map((part) => boardPartSchema.parse(part)),
  });
