// The files the user has added to a conversation themselves, which may lie outside its folder. Only
// these may be read from there; a path the agent comes up with may not.

const given = new Map<string, Set<string>>();

export function rememberGivenFiles(
  sessionId: string,
  files: readonly { readonly path: string }[] | undefined,
): void {
  if (!files?.length) return;
  const known = given.get(sessionId) ?? new Set<string>();
  for (const { path } of files) known.add(path);
  given.set(sessionId, known);
}

export const isGivenFile = (sessionId: string, path: string): boolean =>
  given.get(sessionId)?.has(path) ?? false;
