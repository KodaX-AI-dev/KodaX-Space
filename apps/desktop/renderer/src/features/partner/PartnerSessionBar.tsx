// What is waiting for the user in this conversation: changes to files, and additions to online
// documents, that nobody has decided on yet. Nothing is shown while nothing waits.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import type { PartnerDetailOpenTarget } from './partnerDetailWorkspace.js';

interface PartnerReview {
  readonly id: string;
  readonly label: string;
  readonly target: PartnerDetailOpenTarget;
}

interface Scope {
  readonly projectRoot: string;
  readonly sessionId: string;
}

export async function loadPartnerReviews(
  bridge: KodaXSpaceBridge,
  scope: Scope,
): Promise<readonly PartnerReview[]> {
  const [local, remote] = await Promise.allSettled([
    bridge.invoke('partner.fileProposals.list', { ...scope, status: 'pending' }),
    bridge.invoke('partner.connectors.records', scope),
  ]);
  for (const result of [local, remote])
    if (result.status === 'rejected' || !result.value.ok)
      console.warn('[partner] could not read what is waiting for review', result);
  return [
    ...(local.status === 'fulfilled' && local.value.ok ? local.value.data.proposals : [])
      .filter((proposal) => proposal.status === 'pending')
      .map((proposal) => ({
        id: `file:${proposal.id}`,
        label: proposal.targetPath,
        target: { kind: 'fileReviews' } as const,
      })),
    ...(remote.status === 'fulfilled' && remote.value.ok ? remote.value.data.proposals : [])
      .filter((proposal) => proposal.operation === 'append' && proposal.status === 'pending')
      .map((proposal) => ({
        id: `remote:${proposal.id}`,
        label: proposal.title,
        target: {
          kind: 'remoteProposal',
          proposalId: proposal.id,
          title: proposal.title,
        } as const,
      })),
  ];
}

function usePartnerReviews(): readonly PartnerReview[] {
  const projectRoot = useAppStore((state) => state.currentProjectPath);
  const sessionId = useAppStore((state) => state.currentSessionId);
  const [reviews, setReviews] = useState<readonly PartnerReview[]>([]);
  const revision = useRef(0);
  const refresh = useCallback(async (): Promise<void> => {
    const current = ++revision.current;
    if (!window.kodaxSpace || !projectRoot || !sessionId) return;
    const loaded = await loadPartnerReviews(window.kodaxSpace, { projectRoot, sessionId });
    if (current === revision.current) setReviews(loaded);
  }, [projectRoot, sessionId]);
  useEffect(() => {
    // One conversation's list is never shown under another while the next one loads.
    setReviews([]);
    void refresh();
    const changed = (payload: { sessionId?: string; projectRoot?: string }): void => {
      if (payload.sessionId && payload.sessionId !== sessionId) return;
      if (payload.projectRoot && payload.projectRoot !== projectRoot) return;
      void refresh();
    };
    const offProposals = window.kodaxSpace?.on('partner.fileProposals.changed', changed);
    const offRemote = window.kodaxSpace?.on('partner.connectors.changed', changed);
    return () => {
      revision.current += 1;
      offProposals?.();
      offRemote?.();
    };
  }, [projectRoot, refresh, sessionId]);
  return reviews;
}

export function PartnerSessionBar({
  onOpenDetail,
}: {
  readonly onOpenDetail: (target: PartnerDetailOpenTarget) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const reviews = usePartnerReviews();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent): void => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);
  if (reviews.length === 0) return null;
  return (
    <div ref={root} className="relative" data-testid="partner-session-bar">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="partner-reviews-menu"
        onClick={() => setOpen(!open)}
        className="inline-flex h-7 items-center rounded-full bg-warn/10 px-3 text-xs font-medium text-warn hover:bg-warn/15"
        data-testid="partner-reviews-button"
      >
        {t('partner.reviews.waiting', { count: reviews.length })}
      </button>
      {open && (
        <ul
          id="partner-reviews-menu"
          data-testid="partner-reviews-menu"
          className="absolute right-0 top-full z-40 mt-1.5 max-h-72 w-72 overflow-y-auto rounded-xl border border-border-default bg-surface-4 p-1.5 shadow-xl"
        >
          {reviews.map((review) => (
            <li key={review.id}>
              <button
                type="button"
                title={review.label}
                onClick={() => {
                  setOpen(false);
                  onOpenDetail(review.target);
                }}
                className="block w-full truncate rounded-lg px-2.5 py-2 text-left text-[13px] text-fg-primary hover:bg-hover-bg"
              >
                {review.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
