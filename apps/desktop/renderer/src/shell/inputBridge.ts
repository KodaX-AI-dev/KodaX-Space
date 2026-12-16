// Module-private bridge for "insert text into BottomBar input" requests.
//
// Replaces an earlier `window.dispatchEvent` CustomEvent design — that exposed
// an ambient capability where any renderer JS could silently inject text into
// the textarea. Module-private registry confines the channel to code that
// imports this file (BottomBar producer + CommandPalette consumer today).
//
// Contract:
//   - At most one receiver at a time (BottomBar mounts once in Shell). If a
//     second BottomBar registers it overwrites — we log a dev warning rather
//     than throw, since hot-reload during dev can transiently double-register.
//   - requestInsert() falls back to no-op (returns false) when no receiver
//     is mounted; caller decides whether that's a soft error to toast.

type InsertReceiver = (text: string) => void;
type SkillReceiver = (installationId: string, commandId: string) => void;
let skillReceiver: SkillReceiver | null = null;

export function registerSkillReceiver(fn: SkillReceiver): () => void {
  skillReceiver = fn;
  return () => {
    if (skillReceiver === fn) skillReceiver = null;
  };
}

export function requestSkillDraft(installationId: string, commandId: string): boolean {
  if (!skillReceiver) return false;
  skillReceiver(installationId, commandId);
  return true;
}

let receiver: InsertReceiver | null = null;
let draftTemplateReceiver: InsertReceiver | null = null;

/** BottomBar (or test harness) registers itself; returns an unregister fn. */
export function registerInsertReceiver(fn: InsertReceiver): () => void {
  const isDev =
    (
      import.meta as ImportMeta & {
        readonly env?: { readonly DEV?: boolean };
      }
    ).env?.DEV === true;
  if (receiver !== null && receiver !== fn && isDev) {
    // Dev-only doubleregister warning (HMR / Strict Mode double-mount surfaces here)
    console.warn('[inputBridge] receiver overwrite — multiple BottomBar mounts?');
  }
  receiver = fn;
  // Guarded clear — prevents stale unmount from clobbering a re-registered receiver
  // (StrictMode double-invoke / hot-reload).
  return () => {
    if (receiver === fn) receiver = null;
  };
}

/** Registers the non-destructive template receiver (protects selections and active slash drafts). */
export function registerDraftTemplateReceiver(fn: InsertReceiver): () => void {
  draftTemplateReceiver = fn;
  return () => {
    if (draftTemplateReceiver === fn) draftTemplateReceiver = null;
  };
}

/** Returns true if delivered; false if no receiver is currently mounted. */
export function requestInsert(text: string): boolean {
  if (receiver === null) return false;
  receiver(text);
  return true;
}

/** Delivers an extension quick-action template via the non-destructive composer receiver. */
export function requestInsertDraftTemplate(text: string): boolean {
  const target = draftTemplateReceiver ?? receiver;
  if (target === null) return false;
  target(text);
  return true;
}
