import { useRef, useState, type DragEvent, type ReactNode } from 'react';
import { FileText, ImagePlus, Pencil, Plus, Stamp, Trash2, type LucideIcon } from 'lucide-react';
import type { PartnerAssetT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { addAsset } from '../assets/addAsset.js';
import { useAssetPicture, useAssets } from '../assets/useAssets.js';
import { requestInsert } from '../../shell/inputBridge.js';
import { PartnerPage } from './PartnerPage.js';

const ACCEPT = 'image/*,.pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.md,.txt';
function formatSize(bytes: number): string {
  return bytes < 1_048_576
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1_048_576).toFixed(1)} MB`;
}

/** Adds files one by one, so one that is refused does not stop the rest. */
async function addAssets(files: readonly File[], asLogo: boolean): Promise<void> {
  for (const file of files) {
    const asset = await addAsset(file);
    if (asset && asLogo)
      await window.kodaxSpace?.invoke('partner.assets.update', { id: asset.id, logo: true });
  }
}

function IconAction({
  Icon,
  label,
  pressed,
  onClick,
}: {
  readonly Icon: LucideIcon;
  readonly label: string;
  readonly pressed?: boolean;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-fg-secondary hover:bg-hover-bg hover:text-fg-primary aria-pressed:text-accent-ink"
    >
      <Icon className="h-4 w-4" strokeWidth={1.7} aria-hidden />
    </button>
  );
}

function AssetName({ asset }: { readonly asset: PartnerAssetT }): JSX.Element {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const save = (name: string): void => {
    setEditing(false);
    if (name.trim() && name.trim() !== asset.name)
      void window.kodaxSpace?.invoke('partner.assets.update', { id: asset.id, name: name.trim() });
  };
  if (editing)
    return (
      <input
        autoFocus
        defaultValue={asset.name}
        maxLength={200}
        aria-label={t('assets.rename')}
        onBlur={(event) => save(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') save(event.currentTarget.value);
          if (event.key === 'Escape') setEditing(false);
        }}
        className="min-w-0 flex-1 rounded-md border border-accent-border bg-surface-4 px-1.5 py-0.5 text-[13px] text-fg-primary outline-none"
      />
    );
  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      title={t('assets.rename')}
      className="group/name flex min-w-0 flex-1 items-center gap-1.5 text-left text-[13px] font-medium text-fg-primary"
    >
      <span className="truncate">{asset.name}</span>
      <Pencil
        className="h-3 w-3 shrink-0 text-fg-muted opacity-0 group-hover/name:opacity-100 group-focus-visible/name:opacity-100"
        aria-hidden
      />
    </button>
  );
}

function removeAsset(
  asset: PartnerAssetT,
  t: (key: MessageKey, vars?: Record<string, string>) => string,
): void {
  void requestConfirm({
    title: t('assets.removeTitle', { name: asset.name }),
    message: t('assets.removeBody'),
    confirmLabel: t('common.delete'),
    danger: true,
  }).then((confirmed) => {
    if (confirmed) void window.kodaxSpace?.invoke('partner.assets.remove', { id: asset.id });
  });
}

function PictureCard({
  asset,
  onUse,
}: {
  readonly asset: PartnerAssetT;
  readonly onUse: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const url = useAssetPicture(asset.id);
  const setLogo = (): void =>
    void window.kodaxSpace?.invoke('partner.assets.update', { id: asset.id, logo: !asset.logo });
  return (
    <figure className="group mb-6 break-inside-avoid" data-testid="partner-asset">
      <button
        type="button"
        onClick={onUse}
        aria-label={t('assets.usePicture', { name: asset.name })}
        className="partner-asset-picture relative block w-full overflow-hidden rounded-2xl border border-border-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-border"
        style={{ aspectRatio: `${asset.width} / ${asset.height}`, minHeight: 72 }}
      >
        {url && <img src={url} alt="" className="absolute inset-0 h-full w-full object-contain" />}
        <span className="absolute inset-x-0 bottom-0 flex justify-center p-3 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
          <span className="btn-accent rounded-full px-3.5 py-1.5 text-xs">{t('assets.use')}</span>
        </span>
      </button>
      <figcaption className="mt-1.5 flex items-center gap-1">
        <AssetName asset={asset} />
        {asset.logo && (
          <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">
            Logo
          </span>
        )}
        <IconAction
          Icon={Stamp}
          label={t(asset.logo ? 'assets.unsetLogo' : 'assets.setLogo')}
          pressed={asset.logo === true}
          onClick={setLogo}
        />
        <IconAction
          Icon={Trash2}
          label={t('common.delete')}
          onClick={() => removeAsset(asset, t)}
        />
      </figcaption>
    </figure>
  );
}

function FileRow({
  asset,
  onUse,
}: {
  readonly asset: PartnerAssetT;
  readonly onUse: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <li
      className="flex items-center gap-3 border-b border-border-default py-2.5"
      data-testid="partner-asset"
    >
      <span className="flex h-10 w-9 shrink-0 flex-col items-center justify-center rounded-md border border-border-default bg-surface-4 text-[9px] font-semibold uppercase text-fg-muted">
        <FileText className="mb-0.5 h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
        {asset.extension}
      </span>
      <AssetName asset={asset} />
      <span className="shrink-0 text-xs tabular-nums text-fg-muted">
        {formatSize(asset.sizeBytes)}
      </span>
      <button
        type="button"
        onClick={onUse}
        className="shrink-0 rounded-full border border-border-default px-3 py-1 text-xs text-fg-secondary hover:border-accent-border hover:text-accent-ink"
      >
        {t('assets.use')}
      </button>
      <IconAction Icon={Trash2} label={t('common.delete')} onClick={() => removeAsset(asset, t)} />
    </li>
  );
}

/** With nothing kept yet, the page says what is worth keeping and takes it right there. */
function Starters({ onChoose }: { readonly onChoose: (asLogo: boolean) => void }): JSX.Element {
  const { t } = useI18n();
  const slots = [
    { Icon: Stamp, title: 'assets.start.logo', body: 'assets.start.logoBody', logo: true },
    {
      Icon: ImagePlus,
      title: 'assets.start.pictures',
      body: 'assets.start.picturesBody',
      logo: false,
    },
    { Icon: FileText, title: 'assets.start.files', body: 'assets.start.filesBody', logo: false },
  ] as const;
  return (
    <div className="mt-8 grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-4">
      {slots.map(({ Icon, title, body, logo }) => (
        <button
          key={title}
          type="button"
          onClick={() => onChoose(logo)}
          className="flex min-h-[200px] flex-col justify-between rounded-2xl border border-dashed border-border-strong p-5 text-left transition-colors hover:border-accent-ink hover:bg-surface-4"
        >
          <Icon className="h-6 w-6 text-accent-ink" strokeWidth={1.4} aria-hidden />
          <span>
            <span className="block text-base font-semibold text-fg-primary">{t(title)}</span>
            <span className="mt-1.5 block text-[13px] leading-5 text-fg-muted">{t(body)}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function PartnerAssetsPage({
  title,
  leftSidebarOpen,
  onToggleLeftSidebar,
  onUsed,
}: {
  readonly title: ReactNode;
  readonly leftSidebarOpen: boolean;
  readonly onToggleLeftSidebar: () => void;
  /** The asset is named in the composer; the page steps aside. */
  readonly onUsed: () => void;
}): JSX.Element {
  const { t } = useI18n();
  const { assets, error } = useAssets();
  const use = (asset: PartnerAssetT): void => {
    requestInsert(
      t(asset.kind === 'image' ? 'assets.insertPicture' : 'assets.insertFile', {
        name: asset.name,
      }),
    );
    onUsed();
  };
  const [adding, setAdding] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const asLogo = useRef(false);
  const add = async (files: readonly File[]): Promise<void> => {
    if (files.length === 0) return;
    setAdding(true);
    await addAssets(files, asLogo.current && files.length === 1);
    asLogo.current = false;
    setAdding(false);
  };
  const choose = (logo: boolean): void => {
    asLogo.current = logo;
    input.current?.click();
  };
  const drag = {
    onDragOver: (event: DragEvent): void => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setOver(true);
    },
    onDragLeave: (event: DragEvent<HTMLElement>): void => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (event: DragEvent): void => {
      event.preventDefault();
      setOver(false);
      asLogo.current = false;
      void add([...event.dataTransfer.files]);
    },
  };
  const pictures = assets?.filter((asset) => asset.kind === 'image') ?? [];
  const files = assets?.filter((asset) => asset.kind === 'file') ?? [];
  return (
    <div
      className="flex min-h-0 min-w-0 flex-1 data-[over=true]:ring-2 data-[over=true]:ring-inset data-[over=true]:ring-accent-ink"
      data-over={over}
      {...drag}
    >
      <PartnerPage
        title={title}
        description={t('assets.description')}
        testId="partner-assets"
        leftSidebarOpen={leftSidebarOpen}
        onToggleLeftSidebar={onToggleLeftSidebar}
        action={
          <button
            type="button"
            disabled={adding}
            onClick={() => choose(false)}
            className="btn-accent inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-[13px] disabled:opacity-60"
          >
            <Plus className="h-4 w-4" aria-hidden />
            {t(adding ? 'assets.adding' : 'assets.add')}
          </button>
        }
      >
        <input
          ref={input}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          tabIndex={-1}
          data-testid="partner-assets-input"
          onChange={(event) => {
            const chosen = [...(event.target.files ?? [])];
            event.target.value = '';
            void add(chosen);
          }}
        />
        {error && (
          <p role="alert" className="mt-6 text-xs text-danger">
            {error}
          </p>
        )}
        {assets?.length === 0 && <Starters onChoose={choose} />}
        {pictures.length > 0 && (
          <div className="mt-8 columns-[240px] gap-6">
            {pictures.map((asset) => (
              <PictureCard key={asset.id} asset={asset} onUse={() => use(asset)} />
            ))}
          </div>
        )}
        {files.length > 0 && (
          <section aria-labelledby="partner-asset-files">
            <h2
              id="partner-asset-files"
              className="mb-1 mt-6 text-base font-semibold text-fg-primary"
            >
              {t('assets.files')}
            </h2>
            <ul>
              {files.map((asset) => (
                <FileRow key={asset.id} asset={asset} onUse={() => use(asset)} />
              ))}
            </ul>
          </section>
        )}
      </PartnerPage>
    </div>
  );
}
