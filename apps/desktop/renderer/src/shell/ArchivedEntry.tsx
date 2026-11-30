// F152: 侧栏底部常驻的「已归档」入口——显示已归档数量，已归档任务"需要你"时带标记，
// 点击打开设置的「已归档」页。

import { useMemo } from 'react';
import { FolderArchive } from 'lucide-react';

import { summarizeSessionAttention } from '../features/session/sessionAttention.js';
import { useSessionStatusMap } from '../features/session/useSessionStatus.js';
import { countArchived } from '../features/settings/archivedItems.js';
import { useArchivedGroups } from '../features/settings/useArchivedGroups.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { openArchivedSettings } from '../lib/archivedNavigation.js';
import { useAppStore } from '../store/appStore.js';
import { ProjectAttentionBadge } from './ProjectAttentionBadge.js';

export function ArchivedEntry(): JSX.Element {
  const { t } = useI18n();
  const groups = useArchivedGroups();
  const count = countArchived(groups);
  const sessionIds = useMemo(
    () => groups.flatMap((g) => g.sessions.map((s) => s.sessionId)),
    [groups],
  );
  const statusMap = useSessionStatusMap(sessionIds);
  const flags = useAppStore((s) => s.sessionFlags);
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const attention = summarizeSessionAttention(sessionIds, {
    statusFor: (id) => statusMap[id] ?? 'idle',
    isUnread: (id) => flags[id]?.unread === true,
    currentSessionId,
  });
  const label = t('archived.entryLabel', { count });

  return (
    <button
      type="button"
      onClick={openArchivedSettings}
      data-testid="archived-entry"
      className="ix-pop inline-flex min-h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2 py-1 text-sm text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
      aria-label={label}
      title={label}
    >
      <FolderArchive className="h-4 w-4" strokeWidth={1.75} aria-hidden />
      <span className="sidebar-footer-label">{t('sidebar.archived')}</span>
      {count > 0 && <span className="text-xs text-fg-muted">{count}</span>}
      <ProjectAttentionBadge summary={attention} />
    </button>
  );
}
