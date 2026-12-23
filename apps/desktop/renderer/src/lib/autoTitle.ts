// A conversation is first named after its opening message. Once it has produced something, the name
// of that work says more, so it takes over, unless the user has renamed the conversation.

import { useAppStore } from '../store/appStore.js';

/** Names given by Space in this window, by conversation. A different current name is the user's. */
const automatic = new Map<string, string>();

export function rememberAutomaticTitle(sessionId: string, title: string): void {
  automatic.set(sessionId, title);
}

export async function nameSessionAfterWork(sessionId: string, workTitle: string): Promise<void> {
  const session = useAppStore.getState().sessions.find((item) => item.sessionId === sessionId);
  const given = automatic.get(sessionId);
  // The first work names it; later ones belong to a conversation that already has its name.
  automatic.delete(sessionId);
  if (!session || given === undefined || session.title !== given) return;
  const title = workTitle.replace(/\.[a-z0-9]{1,5}$/i, '').trim();
  if (title === '') return;
  const result = await window.kodaxSpace?.invoke('session.setTitle', { sessionId, title });
  if (result?.ok && result.data.ok) useAppStore.getState().upsertSession({ ...session, title });
}
