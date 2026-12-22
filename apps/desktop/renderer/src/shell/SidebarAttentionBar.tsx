import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Project, SessionMeta } from '@kodax-space/space-ipc-schema';

import { SessionAwaitingIndicator } from '../features/session/SessionAwaitingIndicator.js';
import {
  ATTENTION_PRIORITY,
  summarizeAttention,
  type AttentionKind,
  type AttentionSessionItem,
} from '../features/session/sessionAttention.js';
import { useI18n } from '../i18n/I18nProvider.js';
import type { MessageKey } from '../i18n/messages.js';
import { canonProjectRootBrowser } from '../lib/projectPath.js';
import type { Surface } from '../store/surface.js';

const KIND_STYLE: Readonly<
  Record<AttentionKind, { readonly dot: string; readonly label: MessageKey }>
> = {
  awaiting: { dot: '', label: 'sidebar.attention.awaiting' },
  error: { dot: 'bg-danger', label: 'sidebar.attention.error' },
  done: {
    dot: 'bg-ok shadow-[0_0_0_2px_rgb(var(--ok)/0.12)]',
    label: 'sidebar.attention.done',
  },
};

function AttentionKindDot({ kind }: { readonly kind: AttentionKind }): JSX.Element {
  if (kind === 'awaiting') {
    return <SessionAwaitingIndicator mini decorative label="" />;
  }
  return (
    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${KIND_STYLE[kind].dot}`} aria-hidden />
  );
}

/**
 * Compact pinned bar in the sidebar backed by the exact same `collectAttentionSessions` list as
 * the native OS badge. Lets the user jump straight to any hidden/scrolled attention Session or
 * clear all unread/error notices in one click.
 */
export function SidebarAttentionBar({
  items,
  projects,
  currentSurface,
  onOpenSession,
  onClearRead,
}: {
  readonly items: readonly AttentionSessionItem[];
  readonly projects: readonly Project[];
  readonly currentSurface: Surface;
  readonly onOpenSession: (session: SessionMeta) => void;
  readonly onClearRead: (sessionIds: readonly string[]) => void;
}): JSX.Element | null {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);

  const projectNames = useMemo(
    () => new Map(projects.map((p) => [canonProjectRootBrowser(p.path), p.name])),
    [projects],
  );

  if (items.length === 0) return null;

  const summary = summarizeAttention(items.map((item) => item.kind));
  const topKind = summary.top ?? 'done';
  const clearableIds = items
    .filter((item) => item.kind !== 'awaiting')
    .map((item) => item.session.sessionId);
  const single = items.length === 1 ? items[0]! : null;
  const isExpanded = expanded && items.length > 1;
  const breakdown = ATTENTION_PRIORITY.filter((kind) => summary.counts[kind] > 0)
    .map((kind) => t(KIND_STYLE[kind].label, { count: summary.counts[kind] }))
    .join(' · ');
  const singleTitle = single?.session.title?.trim() || t('sidebar.session.untitled');
  const jumpTitle = single
    ? `${breakdown} · ${t('sidebar.attentionBar.jumpTitle', { title: singleTitle })}`
    : `${breakdown} · ${t('sidebar.attentionBar.toggleTitle')}`;

  return (
    <div
      data-testid="sidebar-attention-bar"
      className="mx-2 mb-1.5 rounded-lg border border-border-default bg-surface-2/70 text-xs"
    >
      <div className="flex items-center gap-1 px-2 py-1">
        <button
          type="button"
          data-testid="sidebar-attention-jump"
          onClick={() => {
            if (single) {
              onOpenSession(single.session);
            } else {
              setExpanded((open) => !open);
            }
          }}
          aria-expanded={single ? undefined : isExpanded}
          title={jumpTitle}
          className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-fg-primary hover:text-fg-primary"
        >
          <AttentionKindDot kind={topKind} />
          <span className="truncate font-medium">
            {single
              ? t('sidebar.attentionBar.one')
              : t('sidebar.attentionBar.many', { count: items.length })}
          </span>
          {!single &&
            (isExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden />
            ))}
        </button>
        {clearableIds.length > 0 && (
          <button
            type="button"
            data-testid="sidebar-attention-clear"
            onClick={() => {
              setExpanded(false);
              onClearRead(clearableIds);
            }}
            aria-label={t('sidebar.attentionBar.clearAria')}
            title={t('sidebar.attentionBar.clearAria')}
            className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
          >
            {t('sidebar.attentionBar.clear')}
          </button>
        )}
      </div>
      {isExpanded && (
        <div
          data-testid="sidebar-attention-list"
          className="max-h-40 overflow-y-auto border-t border-border-default/70 py-1"
        >
          {items.map(({ session, kind }) => {
            const title = session.title?.trim() || t('sidebar.session.untitled');
            const projectName = projectNames.get(canonProjectRootBrowser(session.projectRoot));
            const surface = session.surface ?? 'code';
            const surfaceTag =
              surface !== currentSurface ? (surface === 'partner' ? 'Partner' : 'Coder') : null;
            const metaText = [surfaceTag, projectName].filter(Boolean).join(' · ');
            return (
              <button
                key={session.sessionId}
                type="button"
                data-testid="sidebar-attention-item"
                data-session-id={session.sessionId}
                onClick={() => {
                  setExpanded(false);
                  onOpenSession(session);
                }}
                title={metaText ? `${title} (${metaText})` : title}
                className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
              >
                <AttentionKindDot kind={kind} />
                <span className="min-w-0 flex-1 truncate">{title}</span>
                {metaText && (
                  <span className="max-w-[5.5rem] shrink-0 truncate text-[10px] text-fg-muted">
                    {metaText}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
