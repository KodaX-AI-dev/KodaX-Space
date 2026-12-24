import { translateMessage } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { boardSaved } from '../boards/boardDrafts.js';
import { docSaved } from '../docs/docDrafts.js';
import { bookSaved } from '../sheets/sheetDrafts.js';
import { deckSaved } from '../slides/deckDrafts.js';

/** Keeps a work made here as a template, with what has just been typed into it. */
export async function keepAsTemplate(artifactId: string): Promise<void> {
  await Promise.all(
    [deckSaved, docSaved, bookSaved, boardSaved].map((isSaved) => isSaved(artifactId)),
  );
  const result = await window.kodaxSpace?.invoke('partner.templates.save', { artifactId });
  if (result?.ok && result.data.ok) {
    const { name } = result.data.template;
    pushToast(translateMessage('templates.own.saved', { name }), 'success');
    return;
  }
  const isFull = result?.ok && !result.data.ok && result.data.reason === 'full';
  const key = isFull ? 'templates.own.refused.full' : 'templates.own.notSaved';
  pushToast(translateMessage(key), 'error');
}
