// A look taken from a file of the user's own. There is no list to find it in by a name, so it
// travels as itself: where a deck or a document names its style, it stands there in full.

import { z } from 'zod';

const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
/** The name of a typeface as the file has it. It goes into style sheets and into files. */
const face = z.string().regex(/^[^"'<>&;{}\\]{1,60}$/);
const facesSchema = z.object({ heading: face, body: face });
export type OwnFaces = z.infer<typeof facesSchema>;

export const ownSlideLookSchema = z.object({
  ...{ background: hex, ink: hex, muted: hex, accent: hex, panel: hex, line: hex, spark: hex },
  series: z.tuple([hex, hex, hex]),
  font: z.enum(['serif', 'sans']),
  weight: z.number().int().min(100).max(900),
  faces: facesSchema,
});
export type OwnSlideLook = z.infer<typeof ownSlideLookSchema>;

const typeface = z.enum(['sans', 'serif', 'kai', 'fangsong', 'mono']);
const points = z.number().min(6).max(96);
export const ownDocLookSchema = z.object({
  ...{ heading: typeface, body: typeface, faces: facesSchema },
  ...{ ink: hex, muted: hex, main: hex, soft: hex, line: hex },
  size: points,
  leading: z.number().min(1).max(3),
  sizes: z.tuple([points, points, points, points]),
  headingColor: z.enum(['ink', 'main']),
  titleCentered: z.literal(true).optional(),
  indent: z.literal(true).optional(),
});
export type OwnDocLook = z.infer<typeof ownDocLookSchema>;

export type OwnStyleId = `own:${string}`;
const PREFIX = 'own:';
const known = new Map<string, unknown>();

/** The look a style names in full; null when it is one of the shared ones, or damaged. */
export function readOwnStyle<T>(schema: z.ZodType<T>, style: string): T | null {
  if (!style.startsWith(PREFIX) || style.length > 1200) return null;
  if (!known.has(style)) {
    let look: unknown = null;
    try {
      const parsed = schema.safeParse(JSON.parse(style.slice(PREFIX.length)));
      if (parsed.success) look = parsed.data;
    } catch {
      // Not one that was written here; the usual style is used.
    }
    known.set(style, look);
  }
  return known.get(style) as T | null;
}
export const writeOwnStyle = (look: OwnSlideLook | OwnDocLook): OwnStyleId =>
  `${PREFIX}${JSON.stringify(look)}`;
export const isOwnStyle = (style: string): style is OwnStyleId => style.startsWith(PREFIX);

/** The name of a style, or a look of the user's own. */
export const ownStyleSchema = <T>(schema: z.ZodType<T>) =>
  z.custom<OwnStyleId>(
    (value) => typeof value === 'string' && readOwnStyle(schema, value) !== null,
    'style is not one of the known ones',
  );
