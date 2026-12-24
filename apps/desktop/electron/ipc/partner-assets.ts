import {
  isSystemOpenableFilePath,
  type PartnerTemplateRefusalT,
} from '@kodax-space/space-ipc-schema';
import { artifactStore } from '../artifact/store.js';
import { assetStore } from '../assets/asset-store.js';
import { savedFiles } from '../slides/saved-files.js';
import { templateContent } from '../templates/template-content.js';
import { importTemplate } from '../templates/template-import.js';
import { templateStore } from '../templates/template-store.js';
import { pushToRenderer } from './push.js';
import { registerChannel } from './register.js';

export function registerPartnerAssetChannels(): void {
  registerPartnerTemplateChannels();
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

const refused = (reason: PartnerTemplateRefusalT) => ({ ok: false as const, reason });

/** Templates of the user's own; what they are made of is read here, and never leaves the computer. */
function registerPartnerTemplateChannels(): void {
  const changed = (): void => pushToRenderer('partner.templates.changed', {});

  registerChannel('partner.templates.list', async () => ({
    templates: [...(await templateStore.list())],
  }));

  registerChannel('partner.templates.import', async ({ name: file, base64 }) => {
    const read = await importTemplate(file, Buffer.from(base64, 'base64'), (name, bytes) =>
      assetStore.keep(name, bytes),
    );
    if (!read.ok) return read;
    const { kind, name, content, lost } = read;
    const template = await templateStore.add({ kind, name, file }, content);
    if (!template) return refused('full');
    changed();
    return { ok: true, template, lost: [...lost] };
  });

  registerChannel('partner.templates.save', async ({ artifactId }) => {
    const stored = await artifactStore.read(artifactId);
    const kept = stored && templateContent(stored.ref.kind, stored.content ?? '');
    if (!kept) return refused('type');
    const template = await templateStore.add(
      { kind: kept.kind, name: stored.ref.title.slice(0, 120) },
      kept.content,
    );
    if (!template) return refused('full');
    changed();
    return { ok: true, template };
  });

  registerChannel('partner.templates.rename', async ({ id, name }) => {
    const template = await templateStore.rename(id, name);
    if (template) changed();
    return { template };
  });

  registerChannel('partner.templates.remove', async ({ id }) => {
    const removed = await templateStore.remove(id);
    if (removed) changed();
    return { removed };
  });

  registerChannel('partner.templates.read', async ({ id }) => ({
    content: await templateStore.read(id),
  }));
}
