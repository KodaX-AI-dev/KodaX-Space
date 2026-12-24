import { useEffect, useRef } from 'react';
import { nameSessionAfterWork } from '../../lib/autoTitle.js';
import { useAppStore } from '../../store/appStore.js';
import { draftTopic } from './homeTopic.js';
import type { PartnerDetailOpenTarget } from './partnerDetailWorkspace.js';
import { usePartnerRequest } from './partnerRequest.js';
import {
  collectPartnerWorks,
  loadPartnerWorks,
  workGroupOf,
  type WorkGroup,
} from './partnerWorks.js';

// Which conversation was last entered. Visiting Coder and coming back is not entering it again:
// the panel kept its tabs, or the user closed it on purpose.
let enteredSessionId: string | null = null;

/**
 * Keeps the work beside the conversation: a deck has its place there from the moment it is asked
 * for, any other work opens as soon as the agent has made it, and returning to a conversation
 * brings back its latest one, unless something is already open there.
 */
export function PartnerWorkAutoOpener({
  hasOpenRequest,
  onOpenDetail,
}: {
  /** Something specific was asked for in this conversation, such as from the works page. */
  readonly hasOpenRequest: boolean;
  readonly onOpenDetail: (
    target: PartnerDetailOpenTarget,
    options: { readonly keepFocus: true },
  ) => void;
}): null {
  const sessionId = useAppStore((state) => state.currentSessionId);
  const projectRoot = useAppStore((state) => state.currentProjectPath);
  const requested = useRef(hasOpenRequest);
  requested.current = hasOpenRequest;
  const open = useRef(onOpenDetail);
  open.current = onOpenDetail;

  useEffect(() => {
    const bridge = window.kodaxSpace;
    if (!sessionId) enteredSessionId = null;
    if (!bridge || !sessionId) return;
    let active = true;
    let opened = requested.current || enteredSessionId === sessionId;
    enteredSessionId = sessionId;
    if (!opened && projectRoot)
      void loadPartnerWorks(bridge, [projectRoot], sessionId).then(
        (works) => {
          const latest = works.find((work) => work.group !== 'other' && !work.remote);
          if (active && !opened && !requested.current && latest)
            open.current(latest.target, { keepFocus: true });
        },
        // The conversation is still usable; its works remain reachable from the works page.
        (error: unknown) =>
          console.warn('[partner] could not list the works of this session', error),
      );
    const show = (title: string, group: WorkGroup, target: PartnerDetailOpenTarget): void => {
      if (group === 'other') return;
      void nameSessionAfterWork(sessionId, title);
      if (active) open.current(target, { keepFocus: true });
    };
    const offArtifacts = bridge.on('artifact.changed', (event) => {
      const id = event.id;
      if (event.reason !== 'created' || event.sessionId !== sessionId || !id) return;
      opened = true;
      void bridge.invoke('artifact.read', { id }).then((result) => {
        if (!result.ok) return;
        const { kind, title } = result.data.ref;
        show(title, workGroupOf(kind), { kind: 'artifact', artifactId: id, title });
      });
    });
    const offDeliveries = bridge.on('partner.deliveries.changed', (event) => {
      const id = event.id;
      if (event.reason !== 'created' || event.sessionId !== sessionId || !id) return;
      opened = true;
      void bridge.invoke('partner.deliveries.get', { id }).then((result) => {
        const work =
          result.ok && result.data.delivery
            ? collectPartnerWorks([], [result.data.delivery])[0]
            : undefined;
        if (work) show(work.title, work.group, work.target);
      });
    });
    return () => {
      active = false;
      offArtifacts();
      offDeliveries();
    };
  }, [projectRoot, sessionId]);

  const deckStart = usePartnerRequest((state) => state.deckStart);
  useEffect(() => {
    if (!deckStart || deckStart.sessionId !== sessionId) return;
    usePartnerRequest.setState({ deckStart: null });
    const { sessionId: _session, request, ...start } = deckStart;
    open.current(
      { kind: 'deckStart', title: draftTopic(request, start.work === 'document'), ...start },
      { keepFocus: true },
    );
  }, [deckStart, sessionId]);
  return null;
}
