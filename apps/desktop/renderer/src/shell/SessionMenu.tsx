import { useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  Pin,
  PinOff,
  Circle,
  Pencil,
  GitFork,
  Undo2,
  Network,
  FolderInput,
  Archive,
  ArchiveRestore,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { useAppStore } from '../store/appStore.js';
import { SessionLineagePanel } from '../features/session/SessionLineagePanel.js';
import { invokeWithTimeout } from '../lib/ipcInvokeWithTimeout.js';
import { confirmDeleteSession } from '../lib/deleteSession.js';
import { performHistoryTurnAction } from '../lib/historyTurnAction.js';
import { toggleSessionFlagPersisted } from '../store/sessionFlagSync.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { isImeComposing, usePopoverDismiss } from '../lib/uiInteraction.js';

interface SessionMenuProps {
  sessionId: string;
  onClose: () => void;
}

export function SessionMenu({ sessionId, onClose }: SessionMenuProps): JSX.Element {
  const { t } = useI18n();
  const sessions = useAppStore((s) => s.sessions);
  const upsertSession = useAppStore((s) => s.upsertSession);
  const setCurrentSession = useAppStore((s) => s.setCurrentSession);
  const sessionFlags = useAppStore((s) => s.sessionFlags[sessionId]);
  // F149: archive first, then delete — delete only for archived tasks; archived tasks can't be pinned.
  const archived = sessionFlags?.archivedAt !== undefined;
  const toggleFlag = useAppStore((s) => s.toggleSessionFlag);
  const session = sessions.find((x) => x.sessionId === sessionId);

  const menuRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss({
    open: true,
    containerRef: menuRef,
    onClose,
    closeOnEscape: false,
    includeParentContainer: true,
  });
  const [renaming, setRenaming] = useState(false);
  const [newTitle, setNewTitle] = useState(session?.title ?? '');
  const [showLineage, setShowLineage] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (renaming) return;
      const key = e.key.toLowerCase();
      const map: Record<string, () => void> = {
        r: () => setRenaming(true),
        d: () => void doDelete(),
        f: () => void doFork(),
        w: () => void doRewind(),
        l: () => setShowLineage((v) => !v),
        p: () => {
          void toggleSessionFlagPersisted(sessionId, 'pinned', t('sidebar.sessionFlagSaveFailed'));
          onClose();
        },
        u: () => {
          toggleFlag(sessionId, 'unread');
          onClose();
        },
        a: () => {
          void toggleSessionFlagPersisted(
            sessionId,
            'archived',
            t('sidebar.sessionFlagSaveFailed'),
          );
          onClose();
        },
        escape: () => onClose(),
      };
      if (archived) delete map.p;
      else delete map.d;
      const fn = map[key];
      if (fn) {
        e.preventDefault();
        fn();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renaming, sessionId, session, archived]);

  async function doRename(): Promise<void> {
    const trimmed = newTitle.trim();
    if (!session || !window.kodaxSpace || trimmed === '' || trimmed === session.title) {
      setRenaming(false);
      onClose();
      return;
    }
    const r = await invokeWithTimeout(window.kodaxSpace, 'session.setTitle', {
      sessionId,
      title: trimmed,
    });
    if (r.ok) {
      upsertSession({ ...session, title: trimmed });
    }
    setRenaming(false);
    onClose();
  }

  async function doDelete(): Promise<void> {
    // 统一流程：确认 + 在途守卫 + "删除中"反馈 + 收起动画后移除（见 lib/deleteSession.ts）。
    // 键盘 D 连按 / 多入口并发由该流程内部守卫。本地数据仍等 IPC 成功才动（F033 MEDIUM-4）。
    const outcome = await confirmDeleteSession(sessionId, session?.title ?? sessionId, t);
    if (outcome !== 'ignored') onClose();
  }

  async function doFork(): Promise<void> {
    if (!window.kodaxSpace || !session) return;
    onClose();
    return performHistoryTurnAction(session, 'fork', { kind: 'latest' }, t);
  }

  async function doRewind(): Promise<void> {
    if (!window.kodaxSpace || !session) return;
    onClose();
    return performHistoryTurnAction(session, 'rewind', { kind: 'previous' }, t);
  }

  if (renaming) {
    return (
      <div
        ref={menuRef}
        className="absolute left-0 top-full mt-1 w-64 bg-surface-4 border border-border-default rounded-lg shadow-xl p-2 z-50"
      >
        <input
          type="text"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if (e.key === 'Enter') void doRename();
            else if (e.key === 'Escape') {
              setRenaming(false);
              onClose();
            }
          }}
          autoFocus
          className="w-full bg-surface border border-border-default text-xs text-fg-primary px-2 py-1 rounded focus:outline-none focus:border-border-strong"
          placeholder={t('menu.session.newTitlePlaceholder')}
        />
        <div className="flex gap-1 mt-1 text-[11px]">
          <button
            type="button"
            onClick={() => void doRename()}
            className="px-2 py-0.5 rounded bg-surface-3 hover:bg-hover-bg text-fg-primary"
          >
            {t('common.save')}
          </button>
          <button
            type="button"
            onClick={() => {
              setRenaming(false);
              onClose();
            }}
            className="px-2 py-0.5 text-fg-muted hover:text-fg-secondary"
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={menuRef}
      className={`absolute left-0 top-full mt-1 ${showLineage ? 'w-80' : 'w-52'} bg-surface-4 border border-border-default rounded-lg shadow-xl py-1 text-xs z-50`}
    >
      <MenuRow
        Icon={ExternalLink}
        label={t('menu.session.openIn')}
        shortcut=""
        disabled
        hint={t('menu.session.externalAppHint')}
      />
      {!archived && (
        <MenuRow
          Icon={sessionFlags?.pinnedAt !== undefined ? PinOff : Pin}
          label={
            sessionFlags?.pinnedAt !== undefined ? t('menu.session.unpin') : t('menu.session.pin')
          }
          shortcut="P"
          onClick={() => {
            void toggleSessionFlagPersisted(
              sessionId,
              'pinned',
              t('sidebar.sessionFlagSaveFailed'),
            );
            onClose();
          }}
        />
      )}
      <MenuRow
        Icon={Circle}
        label={sessionFlags?.unread ? t('menu.session.markRead') : t('menu.session.markUnread')}
        shortcut="U"
        onClick={() => {
          toggleFlag(sessionId, 'unread');
          onClose();
        }}
      />
      <MenuRow
        Icon={Pencil}
        label={t('menu.session.rename')}
        shortcut="R"
        onClick={() => setRenaming(true)}
      />
      <MenuRow
        Icon={GitFork}
        label={t('menu.session.fork')}
        shortcut="F"
        onClick={() => void doFork()}
        disabled={!session}
        hint={!session ? t('menu.session.noTurnsToFork') : undefined}
      />
      <MenuRow
        Icon={Undo2}
        label={t('menu.session.rewindOneTurn')}
        shortcut="W"
        onClick={() => void doRewind()}
        disabled={!session}
        hint={!session ? t('menu.session.noEarlierTurn') : undefined}
      />
      <MenuRow
        Icon={Network}
        label={showLineage ? t('menu.session.hideLineage') : t('menu.session.showLineage')}
        shortcut="L"
        onClick={() => setShowLineage((v) => !v)}
      />
      {showLineage && (
        <div className="border-t border-border-default mt-1 pt-1">
          <SessionLineagePanel
            anchorSessionId={sessionId}
            onPickSession={(sid) => {
              setCurrentSession(sid);
              onClose();
            }}
          />
        </div>
      )}
      <MenuRow
        Icon={FolderInput}
        label={t('menu.session.moveToGroup')}
        shortcut=""
        disabled
        hint={t('menu.session.moveToGroupUnavailable')}
      />
      <MenuRow
        Icon={archived ? ArchiveRestore : Archive}
        label={archived ? t('menu.session.unarchive') : t('menu.session.archive')}
        shortcut="A"
        onClick={() => {
          void toggleSessionFlagPersisted(
            sessionId,
            'archived',
            t('sidebar.sessionFlagSaveFailed'),
          );
          onClose();
        }}
      />
      {archived && (
        <>
          <div className="border-t border-border-default my-1" />
          <MenuRow
            Icon={Trash2}
            label={t('menu.session.delete')}
            shortcut="D"
            onClick={() => void doDelete()}
            danger
          />
        </>
      )}
    </div>
  );
}

interface MenuRowProps {
  Icon: LucideIcon;
  label: string;
  shortcut: string;
  onClick?: () => void;
  disabled?: boolean;
  hint?: string;
  danger?: boolean;
}

function MenuRow({
  Icon,
  label,
  shortcut,
  onClick,
  disabled,
  hint,
  danger,
}: MenuRowProps): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={hint}
      className={`w-full text-left px-3 py-1 flex items-center gap-2 ${
        disabled
          ? 'text-fg-faint cursor-not-allowed'
          : danger
            ? 'text-danger hover:bg-danger/15'
            : 'text-fg-secondary hover:bg-hover-bg'
      }`}
    >
      <Icon className="w-3.5 h-3.5 flex-shrink-0" strokeWidth={1.75} aria-hidden />
      <span className="flex-1">{label}</span>
      <span className="text-[11px] text-fg-faint">{shortcut}</span>
    </button>
  );
}
