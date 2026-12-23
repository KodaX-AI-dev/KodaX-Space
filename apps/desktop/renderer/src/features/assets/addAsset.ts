import type { PartnerAssetT } from '@kodax-space/space-ipc-schema';
import { translateMessage } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { pushToast } from '../../store/toastStore.js';
import { prepareAsset } from './prepareAsset.js';

const REFUSED: Readonly<Record<'type' | 'size' | 'full', MessageKey>> = {
  type: 'assets.refused.type',
  size: 'assets.refused.size',
  full: 'assets.refused.full',
};

/** Adds one file to the library. Null when it could not be kept, which the user has been told. */
export async function addAsset(file: File): Promise<PartnerAssetT | null> {
  const bridge = window.kodaxSpace;
  if (!bridge) return null;
  let refused: MessageKey;
  try {
    const result = await bridge.invoke('partner.assets.add', await prepareAsset(file));
    if (!result.ok) throw new Error(result.error.message);
    if (result.data.ok) return result.data.asset;
    refused = REFUSED[result.data.reason];
  } catch (error) {
    console.warn('[assets] could not add a file', error);
    refused = 'assets.refused.unreadable';
  }
  pushToast(translateMessage(refused, { name: file.name }), 'error');
  return null;
}
