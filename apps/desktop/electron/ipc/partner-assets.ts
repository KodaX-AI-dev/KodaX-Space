import { isSystemOpenableFilePath } from '@kodax-space/space-ipc-schema';
import { assetStore } from '../assets/asset-store.js';
import { savedFiles } from '../slides/saved-files.js';
import { pushToRenderer } from './push.js';
import { registerChannel } from './register.js';

export function registerPartnerAssetChannels(): void {
  registerChannel('partner.assets.list', async () => ({ assets: await assetStore.list() }));

  registerChannel('partner.assets.add', async ({ name, base64 }) => {
    const result = await assetStore.add(name, Buffer.from(base64, 'base64'));
    if (result.ok) pushToRenderer('partner.assets.changed', {});
    return result;
  });

  registerChannel('partner.assets.update', async ({ id, ...change }) => {
    const asset = await assetStore.update(id, change);
    if (asset) pushToRenderer('partner.assets.changed', {});
    return { asset };
  });

  registerChannel('partner.assets.remove', async ({ id }) => {
    const removed = await assetStore.remove(id);
    if (removed) pushToRenderer('partner.assets.changed', {});
    return { removed };
  });

  registerChannel('partner.assets.read', async ({ id }) => {
    const found = await assetStore.readBytes(id);
    if (!found) throw new Error('asset not found');
    if (found.asset.kind !== 'image') return { dataUrl: null };
    const mime = found.asset.extension === 'png' ? 'image/png' : 'image/jpeg';
    return { dataUrl: `data:${mime};base64,${found.bytes.toString('base64')}` };
  });

  registerChannel('partner.openSaved', async ({ path }) => {
    if (!savedFiles.has(path) || !isSystemOpenableFilePath(path)) return { opened: false };
    const { shell } = await import('electron');
    return { opened: (await shell.openPath(path)) === '' };
  });
}
