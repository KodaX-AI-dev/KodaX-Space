// Cutting a picture: the frame is what will be seen, and the whole picture shows faintly around it.
// Drag the picture under the frame, or the frame's edges over the picture.

import { useRef, useState, type PointerEvent } from 'react';
import { SLIDE_WIDTH, type SlideElement } from '@kodax-space/space-ipc-schema';
import { useAssetPicture } from '../assets/useAssets.js';
import { HANDLES, type Box, type Handle } from './slideGeometry.js';
import { slideUnit } from './SlidePageView.js';

type ImageElement = Extract<SlideElement, { type: 'image' }>;
const SMALLEST = 24;

/** The frame and the picture, both measured from the middle of the frame as it was. */
export interface Cut {
  readonly frame: Box;
  readonly picture: Box;
}

/** What is seen now, whether it was cut by hand or fitted by itself. */
export function cutOf(element: ImageElement, width: number, height: number): Cut {
  const { w, h, crop, fit } = element;
  const frame = { x: -w / 2, y: -h / 2, w, h };
  if (crop) {
    const [pw, ph] = [w / crop.w, h / crop.h];
    return { frame, picture: { x: frame.x - crop.x * pw, y: frame.y - crop.y * ph, w: pw, h: ph } };
  }
  const scale = Math[fit === 'cover' ? 'max' : 'min'](w / width, h / height);
  const [pw, ph] = [width * scale, height * scale];
  const side = element.x + w / 2 > SLIDE_WIDTH / 2 ? w / 2 - pw : -w / 2;
  const picture = { x: fit === 'cover' ? -pw / 2 : side, y: -ph / 2, w: pw, h: ph };
  // Shown whole, the frame closes around the picture: there is nothing to see beside it.
  return { frame: fit === 'cover' ? frame : picture, picture };
}

const within = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), Math.max(low, high));

export function dragPicture({ frame, picture }: Cut, dx: number, dy: number): Cut {
  return {
    frame,
    picture: {
      ...picture,
      x: within(picture.x + dx, frame.x + frame.w - picture.w, frame.x),
      y: within(picture.y + dy, frame.y + frame.h - picture.h, frame.y),
    },
  };
}

export function dragFrame({ frame, picture }: Cut, handle: Handle, dx: number, dy: number): Cut {
  let [left, top, right, bottom] = [frame.x, frame.y, frame.x + frame.w, frame.y + frame.h];
  if (handle.includes('w')) left = within(left + dx, picture.x, right - SMALLEST);
  if (handle.includes('e')) right = within(right + dx, left + SMALLEST, picture.x + picture.w);
  if (handle.includes('n')) top = within(top + dy, picture.y, bottom - SMALLEST);
  if (handle.includes('s')) bottom = within(bottom + dy, top + SMALLEST, picture.y + picture.h);
  return { picture, frame: { x: left, y: top, w: right - left, h: bottom - top } };
}

/** The element's box and cut for it. The frame may have moved, along the picture's own directions. */
export function cutToElement(
  element: ImageElement,
  { frame, picture }: Cut,
): Pick<ImageElement, 'x' | 'y' | 'w' | 'h'> & { crop: NonNullable<ImageElement['crop']> } {
  const angle = ((element.rotate ?? 0) * Math.PI) / 180;
  const across = (frame.x + frame.w / 2) * (element.flipX ? -1 : 1);
  const down = (frame.y + frame.h / 2) * (element.flipY ? -1 : 1);
  const middle = {
    x: element.x + element.w / 2 + across * Math.cos(angle) - down * Math.sin(angle),
    y: element.y + element.h / 2 + across * Math.sin(angle) + down * Math.cos(angle),
  };
  const share = (value: number): number => within(value, 0, 1);
  return {
    x: Math.round(middle.x - frame.w / 2),
    y: Math.round(middle.y - frame.h / 2),
    w: Math.round(frame.w),
    h: Math.round(frame.h),
    crop: {
      x: share((frame.x - picture.x) / picture.w),
      y: share((frame.y - picture.y) / picture.h),
      w: share(frame.w / picture.w),
      h: share(frame.h / picture.h),
    },
  };
}

/** Lies over the element, in a layer as large as the page. */
export function SlideCrop({
  element,
  onCut,
}: {
  readonly element: ImageElement;
  readonly onCut: (cut: ReturnType<typeof cutToElement>) => void;
}): JSX.Element | null {
  const url = useAssetPicture(element.asset);
  const root = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<readonly [number, number] | null>(null);
  const [cut, setCut] = useState<Cut | null>(null);
  const now = cut ?? (size && cutOf(element, ...size));
  const track = (
    event: PointerEvent<HTMLElement>,
    at: (start: Cut, dx: number, dy: number) => Cut,
  ): void => {
    event.stopPropagation();
    const page = root.current?.offsetParent;
    if (!page || !now || event.button !== 0) return;
    const scale = SLIDE_WIDTH / page.clientWidth;
    const angle = ((element.rotate ?? 0) * Math.PI) / 180;
    const [startX, startY] = [event.clientX, event.clientY];
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    let latest = now;
    const move = (next: globalThis.PointerEvent): void => {
      const [x, y] = [(next.clientX - startX) * scale, (next.clientY - startY) * scale];
      const dx = (x * Math.cos(angle) + y * Math.sin(angle)) * (element.flipX ? -1 : 1);
      const dy = (y * Math.cos(angle) - x * Math.sin(angle)) * (element.flipY ? -1 : 1);
      latest = at(now, dx, dy);
      setCut(latest);
    };
    const end = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
      setCut(null);
      if (latest !== now) onCut(cutToElement(element, latest));
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };
  if (!url) return null;
  const box = (place: Box): object => ({
    left: slideUnit(place.x),
    top: slideUnit(place.y),
    width: slideUnit(place.w),
    height: slideUnit(place.h),
  });
  return (
    <div
      ref={root}
      className="absolute h-0 w-0"
      data-testid="slide-crop"
      style={{
        left: slideUnit(element.x + element.w / 2),
        top: slideUnit(element.y + element.h / 2),
        rotate: `${element.rotate ?? 0}deg`,
        scale: `${element.flipX ? -1 : 1} ${element.flipY ? -1 : 1}`,
      }}
    >
      <img
        src={url}
        alt=""
        draggable={false}
        onLoad={({ currentTarget }) =>
          setSize([currentTarget.naturalWidth, currentTarget.naturalHeight])
        }
        className="pointer-events-none absolute max-w-none opacity-40"
        style={now ? box(now.picture) : { visibility: 'hidden' }}
      />
      {now && (
        <div
          className="pointer-events-auto absolute cursor-move touch-none overflow-visible outline outline-2 outline-[#2f6fd6]"
          style={box(now.frame)}
          onPointerDown={(event) => track(event, dragPicture)}
        >
          <div className="absolute inset-0 overflow-hidden">
            <img
              src={url}
              alt=""
              draggable={false}
              className="absolute max-w-none"
              style={box({
                ...now.picture,
                x: now.picture.x - now.frame.x,
                y: now.picture.y - now.frame.y,
              })}
            />
          </div>
          {HANDLES.map((handle) => (
            <span
              key={handle}
              data-handle={`crop-${handle}`}
              onPointerDown={(event) =>
                track(event, (start, dx, dy) => dragFrame(start, handle, dx, dy))
              }
              className="slide-crop-handle"
              data-side={handle}
            />
          ))}
        </div>
      )}
    </div>
  );
}
