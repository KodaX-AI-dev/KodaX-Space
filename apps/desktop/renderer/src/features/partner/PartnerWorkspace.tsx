import { useEffect } from 'react';
import { PanelRight } from 'lucide-react';
import { useI18n } from '../../i18n/I18nProvider.js';
import { useAppStore } from '../../store/appStore.js';
import { SidebarToggleButton } from '../../shell/SidebarToggleButton.js';
import { PartnerConversation } from './PartnerConversation.js';
import { PartnerEvidenceDetail } from './PartnerEvidenceDetail.js';
import type { PartnerDetailOpenTarget } from './partnerDetailWorkspace.js';
import { PartnerSessionBar } from './PartnerSessionBar.js';
import { OPEN_PARTNER_MATERIAL_PICKER_EVENT } from './partnerMaterialPicker.js';
import { PartnerBaseTaskAutoOpener } from './PartnerBaseTaskAutoOpener.js';
import { PartnerNativeDocumentAutoOpener } from './PartnerNativeDocumentAutoOpener.js';
import { PartnerWorkAutoOpener } from './PartnerWorkAutoOpener.js';

interface PartnerWorkspaceProps {
  readonly leftSidebarOpen: boolean;
  readonly rightSidebarOpen: boolean;
  readonly workspaceMode?: boolean;
  readonly hasOpenRequest?: boolean;
  readonly onToggleLeftSidebar: () => void;
  readonly onToggleRightSidebar: () => void;
  readonly onOpenDetail: (
    target: PartnerDetailOpenTarget,
    options?: { readonly keepFocus: boolean },
  ) => void;
}

export function PartnerWorkspace({
  leftSidebarOpen,
  rightSidebarOpen,
  workspaceMode = false,
  hasOpenRequest = false,
  onToggleLeftSidebar,
  onToggleRightSidebar,
  onOpenDetail,
}: PartnerWorkspaceProps): JSX.Element {
  const { t } = useI18n();
  const currentSessionId = useAppStore((state) => state.currentSessionId);
  const sessionTitle = useAppStore(
    (state) => state.sessions.find((item) => item.sessionId === state.currentSessionId)?.title,
  );
  useEffect(() => {
    const openMaterialPicker = (): void => onOpenDetail({ kind: 'materials', openPicker: true });
    window.addEventListener(OPEN_PARTNER_MATERIAL_PICKER_EVENT, openMaterialPicker);
    return () => window.removeEventListener(OPEN_PARTNER_MATERIAL_PICKER_EVENT, openMaterialPicker);
  }, [onOpenDetail]);

  const detailLabel = rightSidebarOpen ? t('partner.detail.hide') : t('partner.detail.show');

  return (
    <div
      className="center-pane flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface"
      data-testid="partner-workspace"
      style={workspaceMode ? { display: 'none' } : undefined}
    >
      <PartnerBaseTaskAutoOpener onOpenDetail={onOpenDetail} />
      <PartnerNativeDocumentAutoOpener onOpenDetail={onOpenDetail} />
      <PartnerWorkAutoOpener hasOpenRequest={hasOpenRequest} onOpenDetail={onOpenDetail} />
      <div
        className={`workspace-header flex h-12 flex-shrink-0 items-center gap-1 border-b px-4 ${
          currentSessionId ? 'border-border-default' : 'border-transparent'
        }`}
      >
        <SidebarToggleButton
          side="left"
          open={leftSidebarOpen}
          onClick={onToggleLeftSidebar}
          testId="partner-left-sidebar-toggle"
        />
        <span
          className="ml-1 min-w-0 truncate text-[13px] font-medium text-fg-primary"
          data-testid="partner-session-title"
        >
          {sessionTitle}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          <PartnerSessionBar onOpenDetail={onOpenDetail} />
          {(currentSessionId || rightSidebarOpen) && (
            <button
              type="button"
              onClick={onToggleRightSidebar}
              className={`ix-pop inline-flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md hover:bg-hover-bg ${
                rightSidebarOpen
                  ? 'bg-surface-2 text-fg-primary'
                  : 'text-fg-muted hover:text-fg-primary'
              }`}
              title={detailLabel}
              aria-label={detailLabel}
              aria-pressed={rightSidebarOpen}
              data-testid="partner-detail-toggle"
            >
              <PanelRight className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            </button>
          )}
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <PartnerConversation />
      </div>
      <PartnerEvidenceDetail />
    </div>
  );
}
