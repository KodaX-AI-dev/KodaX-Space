// What happens when the line on the home page is sent: an empty one stands for the example shown in
// it, and a new deck, document or workbook stops to have its look chosen.

import { useCallback, useState } from 'react';
import { useDocTemplate } from '../docs/docTemplateChoice.js';
import { useSheetTemplate } from '../sheets/sheetTemplateChoice.js';
import { useSlideTemplate } from '../slides/slideTemplateChoice.js';
import {
  useHomeStage,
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

export interface PartnerSubmit {
  /** The work whose look is being chosen. */
  readonly picking: {
    readonly work: WorkStart['work'];
    readonly request: string;
    readonly example: HomeExample | null;
  } | null;
  /** True when the page sends it itself, now or after a choice. */
  readonly submit: (typed: string) => boolean;
  readonly start: (chosen: WorkStart) => void;
  readonly cancel: () => void;
}

export function usePartnerSubmit(): PartnerSubmit {
  const [picking, setPicking] = useState<PartnerSubmit['picking']>(null);
  const submit = useCallback((typed: string): boolean => {
    const example = typed.trim() === '' ? useHomeStage.getState().example : null;
    const request = example?.text ?? typed.trim();
    if (request === '' || request.startsWith('/')) return false;
    const task = usePartnerRequest.getState().task ?? example?.kind ?? null;
    const deck = task === null ? wantsDeck(request) : task === 'slides';
    const table = task === null ? !deck && wantsSheet(request) : task === 'spreadsheet';
    const paper = task === null ? !table && wantsDocument(request) : task === 'document';
    if (deck && useSlideTemplate.getState().chosen === null) {
      setPicking({ work: 'slides', request, example });
      return true;
    }
    if (table && useSheetTemplate.getState().chosen === null) {
      setPicking({ work: 'spreadsheet', request, example });
      return true;
    }
    if (paper && useDocTemplate.getState().chosen === null) {
      setPicking({ work: 'document', request, example });
      return true;
    }
    if (!example) return false;
    usePartnerRequest.setState({ task });
    send(request);
    return true;
  }, []);
  const start = (chosen: WorkStart): void => {
    if (!picking) return;
    setPicking(null);
    usePartnerRequest.setState({ task: chosen.work });
    if (chosen.work === 'slides') useSlideTemplate.getState().choose(chosen.template);
    else if (chosen.work === 'spreadsheet') useSheetTemplate.getState().choose(chosen.template);
    else useDocTemplate.getState().choose(chosen.template);
    send(picking.request);
  };
  return { picking, submit, start, cancel: () => setPicking(null) };
}
