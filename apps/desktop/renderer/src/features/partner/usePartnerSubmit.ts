// What happens when the line on the home page is sent: an empty one stands for the example shown in
// it, and a new deck, document, workbook or whiteboard stops to have its look chosen.

import { useCallback, useState } from 'react';
import type { PartnerTemplateKindT } from '@kodax-space/space-ipc-schema';
import { useBoardTemplate } from '../boards/boardTemplateChoice.js';
import { useDocTemplate } from '../docs/docTemplateChoice.js';
import { useSheetTemplate } from '../sheets/sheetTemplateChoice.js';
import { useSlideTemplate } from '../slides/slideTemplateChoice.js';
import { readOwn, useOwnTemplates, type OwnTemplate } from '../templates/ownTemplates.js';
import {
  templateNamed,
  useHomeStage,
  wantsBoard,
  wantsDeck,
  wantsDocument,
  wantsSheet,
  type HomeExample,
} from './homeTopic.js';
import { usePartnerRequest, type WorkStart } from './partnerRequest.js';

const send = (text: string): void => {
  window.dispatchEvent(
    new CustomEvent('kodax-space.compose-prefill', { detail: { text, submit: true } }),
  );
};

const WORKS = {
  ...{ slides: 'slides', doc: 'document', sheet: 'spreadsheet', board: 'whiteboard' },
} as const satisfies Record<PartnerTemplateKindT, WorkStart['work']>;

export interface PartnerSubmit {
  /** The work whose look is being chosen. */
  readonly picking: {
    readonly work: WorkStart['work'];
    readonly request: string;
    readonly example: HomeExample | null;
    /** The user's own template it was asked for by name. */
    readonly own: OwnTemplate | null;
  } | null;
  /** True when the page sends it itself, now or after a choice. */
  readonly submit: (typed: string) => boolean;
  readonly start: (chosen: WorkStart) => void;
  readonly cancel: () => void;
}

export function usePartnerSubmit(): PartnerSubmit {
  const [picking, setPicking] = useState<PartnerSubmit['picking']>(null);
  const owns = useOwnTemplates();
  const submit = useCallback(
    (typed: string): boolean => {
      const example = typed.trim() === '' ? useHomeStage.getState().example : null;
      const request = example?.text ?? typed.trim();
      if (request === '' || request.startsWith('/')) return false;
      const task = usePartnerRequest.getState().task ?? example?.kind ?? null;
      const deck = task === null ? wantsDeck(request) : task === 'slides';
      const board = task === null ? !deck && wantsBoard(request) : task === 'whiteboard';
      const table = task === null ? !board && wantsSheet(request) : task === 'spreadsheet';
      const paper = task === null ? !table && wantsDocument(request) : task === 'document';
      const asked = deck
        ? 'slides'
        : board
          ? 'whiteboard'
          : table
            ? 'spreadsheet'
            : paper
              ? 'document'
              : null;
      // "应聘登记表" sounds like a table, and may be a form in Word among the user's templates.
      const said = /Excel|表格|\b(?:spreadsheet|workbook)\b/i.test(request)
        ? 'spreadsheet'
        : /Word|文档|\bdocument\b/i.test(request)
          ? 'document'
          : null;
      const own = example
        ? null
        : templateNamed(
            request,
            owns.flatMap((one) => {
              const work = WORKS[one.kind];
              const fits =
                asked === work ||
                (task === null && (asked === null || (asked !== 'slides' && work !== 'slides')));
              const isOther = said !== null && said !== work;
              return fits && !isOther ? [{ name: one.name, template: one, work }] : [];
            }),
          );
      const work = own?.work ?? asked;
      const chosen = {
        slides: useSlideTemplate,
        spreadsheet: useSheetTemplate,
        whiteboard: useBoardTemplate,
        document: useDocTemplate,
      } as const;
      if (work && chosen[work].getState().chosen === null) {
        const pick = (template: OwnTemplate | null): void =>
          setPicking({ work, request, example, own: template });
        if (own) void readOwn(own.template).then(pick);
        else pick(null);
        return true;
      }
      if (!example) return false;
      usePartnerRequest.setState({ task });
      send(request);
      return true;
    },
    [owns],
  );
  const start = (chosen: WorkStart): void => {
    if (!picking) return;
    setPicking(null);
    usePartnerRequest.setState({ task: chosen.work });
    if (chosen.work === 'slides') useSlideTemplate.getState().choose(chosen.template);
    else if (chosen.work === 'spreadsheet') useSheetTemplate.getState().choose(chosen.template);
    else if (chosen.work === 'whiteboard') useBoardTemplate.getState().choose(chosen.template);
    else useDocTemplate.getState().choose(chosen.template);
    send(picking.request);
  };
  return { picking, submit, start, cancel: () => setPicking(null) };
}
