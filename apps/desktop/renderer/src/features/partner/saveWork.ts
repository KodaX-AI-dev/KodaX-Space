import { isSystemOpenableFilePath } from '@kodax-space/space-ipc-schema';
import { translateMessage } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { boardSaved } from '../boards/boardDrafts.js';
import { docSaved } from '../docs/docDrafts.js';
import { bookSaved } from '../sheets/sheetDrafts.js';
import { useSheetSelection } from '../sheets/sheetSelection.js';
import { deckSaved } from '../slides/deckDrafts.js';

/** Saves a work where the user chooses, and offers to open it there, such as in WPS. */
export async function saveWorkAs(
  id: string,
  version?: number,
  as?: 'pdf' | 'markdown' | 'csv',
): Promise<void> {
  try {
    const bridge = window.kodaxSpace;
    if (!bridge) throw new Error(translateMessage('artifact.runtimeUnavailable'));
    // What has just been typed belongs in the file.
    const [isStored] = await Promise.all([
      ...([bookSaved(id), deckSaved(id), docSaved(id), boardSaved(id)] as const),
    ]);
    if (!isStored) throw new Error(translateMessage('sheets.export.unsaved'));
    // CSV holds one table: the one that is in front.
    const table = useSheetSelection.getState().view?.tab.id;
    const result = await bridge.invoke('artifact.export', {
      id,
      ...(version !== undefined ? { version } : {}),
      ...(as === 'csv' ? { csv: table } : as ? { [as]: true } : {}),
    });
    if (!result.ok) throw new Error(result.error.message);
    if (result.data.canceled) return;
    const { ok, path, error } = result.data;
    if (!ok || !path) throw new Error(error ?? translateMessage('artifact.saveFailed'));
    const open = async (): Promise<void> => {
      const opened = await bridge.invoke('partner.openSaved', { path });
      if (!opened.ok || !opened.data.opened)
        pushToast(translateMessage('partner.openSavedFailed'), 'error');
    };
    pushToast(
      translateMessage('artifact.savedPath', { path }),
      'success',
      10_000,
      isSystemOpenableFilePath(path)
        ? { label: translateMessage('partner.openSaved'), run: () => void open() }
        : undefined,
    );
  } catch (error) {
    pushToast(
      error instanceof Error ? error.message : translateMessage('artifact.saveFailed'),
      'error',
    );
  }
}
