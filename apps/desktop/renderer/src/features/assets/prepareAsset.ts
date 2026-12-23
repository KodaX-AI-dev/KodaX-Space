// Gets a dropped, chosen or pasted file ready for the asset library. PowerPoint and WPS read PNG
// and JPEG everywhere, so other pictures are redrawn as PNG here, where the browser can decode
// them. Very large photos are scaled down: a slide never shows more than this many pixels.

const MAX_SIDE = 2560;
const SVG_SIDE = 1024;
const KEPT_AS_IS = new Set(['image/png', 'image/jpeg']);

export interface PreparedAsset {
  readonly name: string;
  readonly base64: string;
}

function readBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error ?? new Error('unreadable file'));
    reader.readAsDataURL(blob);
  });
}

/** An <img> decodes SVG without running anything in it. */
async function decode(file: File): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = `data:${file.type};base64,${await readBase64(file)}`;
  await image.decode();
  return image;
}

/** Size to draw at: small vectors grow to a useful size, large photos shrink to the limit. */
export function drawnSize(
  width: number,
  height: number,
  vector: boolean,
): { readonly width: number; readonly height: number } {
  const [w, h] = width > 0 && height > 0 ? [width, height] : [SVG_SIDE, SVG_SIDE];
  const longest = Math.max(w, h);
  const scale = vector ? SVG_SIDE / longest : Math.min(1, MAX_SIDE / longest);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

export async function prepareAsset(file: File): Promise<PreparedAsset> {
  if (!file.type.startsWith('image/')) return { name: file.name, base64: await readBase64(file) };
  const image = await decode(file);
  const vector = file.type === 'image/svg+xml';
  const size = drawnSize(image.naturalWidth, image.naturalHeight, vector);
  if (KEPT_AS_IS.has(file.type) && size.width === image.naturalWidth)
    return { name: file.name, base64: await readBase64(file) };
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.getContext('2d')!.drawImage(image, 0, 0, size.width, size.height);
  const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.9));
  if (!blob) throw new Error('the picture could not be converted');
  return { name: file.name, base64: await readBase64(blob) };
}
