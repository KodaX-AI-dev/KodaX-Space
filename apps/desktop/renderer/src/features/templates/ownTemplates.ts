// Templates of the user's own: the list of them, what each holds, and how files and works become one.

import { useEffect, useState } from 'react';
import {
  MAX_PARTNER_ASSET_BYTES,
  parseBoard,
  parseBook,
  parseDoc,
  parseSlideDeck,
  type Board,
  type Doc,
  type PartnerTemplateKindT,
  type PartnerTemplateLossT,
  type PartnerTemplateRefusalT,
  type PartnerTemplateT,
  type SheetBook,
  type SlideDeck,
} from '@kodax-space/space-ipc-schema';
import { translateMessage } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';

export type OwnWork =
  | { readonly kind: 'slides'; readonly deck: SlideDeck }
  | { readonly kind: 'doc'; readonly doc: Doc }
  | { readonly kind: 'sheet'; readonly book: SheetBook }
  | { readonly kind: 'board'; readonly board: Board };
export interface OwnTemplate {
  readonly template: PartnerTemplateT;
  /** Null when it cannot be shown any more. */
  readonly work: OwnWork | null;
}

function read(kind: PartnerTemplateKindT, content: string): OwnWork | null {
  if (kind === 'slides') {
    const deck = parseSlideDeck(content);
    return deck && { kind, deck };
  }
  if (kind === 'doc') {
    const doc = parseDoc(content);
    return doc && { kind, doc };
  }
  if (kind === 'board') {
    const board = parseBoard(content);
    return board && { kind, board };
  }
  const book = parseBook(content);
  return book && { kind, book };
}

// What a template holds never changes, so each is read once per window.
const works = new Map<string, Promise<OwnWork | null>>();
function workOf({ id, kind }: Pick<PartnerTemplateT, 'id' | 'kind'>): Promise<OwnWork | null> {
  const known =
    works.get(id) ??
    (window.kodaxSpace?.invoke('partner.templates.read', { id }) ?? Promise.resolve(null)).then(
      (result) => (result?.ok && result.data.content ? read(kind, result.data.content) : null),
    );
  works.set(id, known);
  return known;
}

/** One of them with what it holds. */
export const readOwn = async (template: PartnerTemplateT): Promise<OwnTemplate> => ({
  template,
  work: await workOf(template),
});

const NONE: readonly PartnerTemplateT[] = [];
/** The user's templates, newest first. There may be many: what one holds is read by itself. */
export function useOwnTemplates(): readonly PartnerTemplateT[] {
  const [all, setAll] = useState(NONE);
  useEffect(() => {
    const bridge = window.kodaxSpace;
    let turn = 0;
    const load = async (): Promise<void> => {
      const mine = (turn += 1);
      const result = await bridge?.invoke('partner.templates.list', undefined);
      if (mine === turn) setAll(result?.ok ? result.data.templates : NONE);
    };
    void load();
    const stop = bridge?.on('partner.templates.changed', () => void load());
    return () => {
      turn = -1;
      stop?.();
    };
  }, []);
  return all;
}

/** What a template holds; null while it is read, and when it cannot be shown any more. */
export function useOwnWork(id: string | undefined, kind: PartnerTemplateKindT): OwnWork | null {
  const [read, setRead] = useState<{ readonly id: string; readonly work: OwnWork | null }>();
  useEffect(() => {
    let isWanted = true;
    if (id)
      void workOf({ id, kind }).then((work) => {
        if (isWanted) setRead({ id, work });
      });
    return () => {
      isWanted = false;
    };
  }, [id, kind]);
  return read && read.id === id ? read.work : null;
}

/** The deck a template holds. */
export function useOwnDeck(id: string | undefined): SlideDeck | null {
  const work = useOwnWork(id, 'slides');
  return work?.kind === 'slides' ? work.deck : null;
}

/** Files a template can be made from; the older kinds are taken to say what to do with them. */
export const TEMPLATE_FILES =
  '.pptx,.potx,.docx,.dotx,.xlsx,.xltx,.xls,.csv,.ppt,.doc,.dpt,.dps,.wps,.wpt,.et,.ett';
const REFUSALS = {
  type: 'templates.own.refused.type',
  old: 'templates.own.refused.old',
  size: 'templates.own.refused.size',
  full: 'templates.own.refused.full',
  large: 'templates.own.refused.large',
  unreadable: 'templates.own.refused.unreadable',
} as const satisfies Readonly<Record<PartnerTemplateRefusalT, string>>;

const refuse = (reason: PartnerTemplateRefusalT, name: string): void =>
  void pushToast(translateMessage(REFUSALS[reason], { name }), 'error', 8000);

/** What could not be taken along from a file brought in since the window was opened. */
const losses = new Map<string, readonly PartnerTemplateLossT[]>();
export const lostIn = (id: string): readonly PartnerTemplateLossT[] => losses.get(id) ?? [];

const lossWords = ({ what, count }: PartnerTemplateLossT): string =>
  translateMessage(`templates.own.lost.${what}`, { count });
/** Says it in passing, where a file is brought in without being looked at first. */
export function sayLosses(brought: readonly OwnTemplate[]): void {
  for (const { template } of brought) {
    const lost = lostIn(template.id).map(lossWords);
    if (lost.length === 0) continue;
    const message = translateMessage('templates.own.lost.of', {
      ...{ name: template.name, what: lost.join(translateMessage('templates.own.lost.and')) },
    });
    pushToast(message, 'info', 12_000);
  }
}

async function toBase64(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('read failed'));
    reader.readAsDataURL(file);
  });
  return url.slice(url.indexOf(',') + 1);
}

/** Makes a template of each file, one after another; one that is refused does not stop the rest. */
export async function bringTemplates(files: readonly File[]): Promise<readonly OwnTemplate[]> {
  const brought: OwnTemplate[] = [];
  for (const file of files) {
    if (file.size === 0 || file.size > MAX_PARTNER_ASSET_BYTES) {
      refuse('size', file.name);
      continue;
    }
    const base64 = await toBase64(file);
    const result = await window.kodaxSpace?.invoke('partner.templates.import', {
      name: file.name.slice(-200),
      base64,
    });
    if (!result?.ok) refuse('unreadable', file.name);
    else if (!result.data.ok) refuse(result.data.reason, file.name);
    else {
      const { template, lost } = result.data;
      losses.set(template.id, lost);
      brought.push({ template, work: await workOf(template) });
    }
  }
  return brought;
}
