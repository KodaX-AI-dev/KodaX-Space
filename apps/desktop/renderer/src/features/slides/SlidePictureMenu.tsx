import { useRef, useState, type ReactNode } from 'react';
import { ImagePlus } from 'lucide-react';
import { SLIDE_PICTURES, type PartnerAssetT } from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { addAsset } from '../assets/addAsset.js';
import { useAssetPicture, useAssets } from '../assets/useAssets.js';
import { SlidePopover } from './SlidePopover.js';

type Picture = Pick<PartnerAssetT, 'id' | 'width' | 'height'>;
const SPACE_PICTURES: readonly Picture[] = Object.entries(SLIDE_PICTURES).map(
  ([id, { width, height }]) => ({ id, width, height }),
);

function Choices<T extends Picture>({
  pictures,
  nameOf,
  fill = false,
  onChoose,
}: {
  readonly pictures: readonly T[];
  readonly nameOf: (picture: T, at: number) => string;
  /** Photographs fill their place; a logo is shown whole. */
  readonly fill?: boolean;
  readonly onChoose: (picture: T) => void;
}): JSX.Element {
  return (
    <div className="mt-2 grid grid-cols-3 gap-2">
      {pictures.map((picture, at) => (
        <button
          key={picture.id}
          type="button"
          aria-label={nameOf(picture, at)}
          title={nameOf(picture, at)}
          onClick={() => onChoose(picture)}
          className="partner-asset-picture h-[68px] overflow-hidden rounded-lg border border-border-default hover:border-accent-ink"
        >
          <Shown id={picture.id} className={fill ? 'object-cover' : 'object-contain'} />
        </button>
      ))}
    </div>
  );
}

function Shown({
  id,
  className,
}: {
  readonly id: string;
  readonly className: string;
}): JSX.Element | null {
  const url = useAssetPicture(id);
  return url ? <img src={url} alt="" className={`h-full w-full ${className}`} /> : null;
}

/** The user's own pictures, a new one from the computer, which is kept with them, or Space's. */
export function SlidePictureMenu({
  label,
  button,
  side,
  buttonClass,
  onChoose,
}: {
  readonly label: string;
  readonly button: ReactNode;
  readonly side?: 'above' | 'below';
  readonly buttonClass?: string;
  readonly onChoose: (picture: Picture) => void;
}): JSX.Element {
  const { t } = useI18n();
  const { assets } = useAssets();
  const [adding, setAdding] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const pictures = assets?.filter((asset) => asset.kind === 'image') ?? [];
  return (
    <SlidePopover
      label={label}
      button={button}
      side={side}
      buttonClass={buttonClass}
      testId="slide-picture-menu"
      className="w-[300px]"
    >
      {(close) => (
        <>
          <button
            type="button"
            disabled={adding}
            onClick={() => input.current?.click()}
            className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border-strong text-xs text-fg-secondary hover:border-accent-ink hover:text-fg-primary disabled:opacity-60"
          >
            <ImagePlus className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            {t(adding ? 'assets.adding' : 'slides.edit.fromComputer')}
          </button>
          <input
            ref={input}
            type="file"
            accept="image/*"
            className="hidden"
            tabIndex={-1}
            data-testid="slide-picture-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              setAdding(true);
              void addAsset(file).then((asset) => {
                setAdding(false);
                if (!asset) return;
                close();
                onChoose(asset);
              });
            }}
          />
          <div className="mt-1 max-h-[300px] overflow-y-auto">
            {pictures.length > 0 && (
              <Choices
                pictures={pictures}
                nameOf={(asset) => asset.name}
                onChoose={(picture) => {
                  close();
                  onChoose(picture);
                }}
              />
            )}
            <p className="mt-3 text-xs text-fg-muted">{t('slides.edit.spacePictures')}</p>
            <Choices
              fill
              pictures={SPACE_PICTURES}
              nameOf={(_, at) => t('slides.edit.spacePicture', { number: at + 1 })}
              onChoose={(picture) => {
                close();
                onChoose(picture);
              }}
            />
          </div>
        </>
      )}
    </SlidePopover>
  );
}
