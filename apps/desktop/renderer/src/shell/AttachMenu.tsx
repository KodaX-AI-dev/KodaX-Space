// Composer attachment and command menu. File selection is delegated to
// BottomBar so picker, drag-drop, and paste share the same attachment pipeline.

import { readCatalog } from './readCatalog.js';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import {
  Paperclip,
  FolderPlus,
  Slash,
  Plug,
  Puzzle,
  UserRound,
  ChevronLeft,
  type LucideIcon,
} from 'lucide-react';
import type { McpServerMeta } from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../store/appStore.js';
import { Caret } from '../components/Caret.js';
import { useI18n } from '../i18n/I18nProvider.js';
import { usePopoverDismiss } from '../lib/uiInteraction.js';
import { useAttachCatalog } from './useAttachCatalog.js';
import type { ComposerToken } from './ComposerTokenNode.js';
import { safeSkillSlashText, skillInsertToken } from './skillSlash.js';

interface AttachMenuProps {
  open: boolean;
  onClose: () => void;
  onAddFiles: () => void;
  onAddFolder: () => void;
  onInsertText: (text: string, token?: ComposerToken) => void;
  /** Partner injects its governed account picker instead of Coder's MCP discovery. */
  partnerConnectorContent?: ReactNode;
  onOpenPartnerExperts?: () => void;
  /** Opens directly into a low-frequency picker while preserving the shared discovery path. */
  initialSub?: 'root' | 'skills';
}

type SubMenu = 'root' | 'slash' | 'connectors' | 'skills';

export function AttachMenu({
  open,
  onClose,
  onAddFiles,
  onAddFolder,
  onInsertText,
  partnerConnectorContent,
  onOpenPartnerExperts,
  initialSub = 'root',
}: AttachMenuProps): JSX.Element | null {
  const { t } = useI18n();
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const menuRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss({
    open,
    containerRef: menuRef,
    onClose,
    closeOnEscape: false,
    includeParentContainer: true,
  });
  const [sub, setSub] = useState<SubMenu>('root');
  const [mcpServers, setMcpServers] = useState<readonly McpServerMeta[] | null>(null);
  const {
    skills,
    slashCommands,
    entries,
    error: discoverErr,
    loading,
  } = useAttachCatalog(
    open && (sub === 'skills' || sub === 'slash') ? sub : null,
    currentProjectPath,
  );
  const [mcpError, setMcpError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSub('root');
      setMcpServers(null);
      setMcpError(null);
      return;
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        if (sub === 'root' || initialSub === 'skills') onClose();
        else setSub('root');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [initialSub, open, onClose, sub]);

  useEffect(() => {
    if (open) setSub(initialSub);
  }, [open, initialSub]);
  useEffect(() => {
    if (!open || sub !== 'connectors' || partnerConnectorContent) return;
    let active = true;
    setMcpServers(null);
    setMcpError(null);
    if (!currentProjectPath) {
      setMcpError(t('attach.openProjectForMcp'));
      return;
    }
    void readCatalog('mcp.discover', { projectRoot: currentProjectPath }).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setMcpError(result.error.message);
        return;
      }
      setMcpServers(result.data.servers);
      if (result.data.errors.length)
        setMcpError(t('attach.configErrors', { count: result.data.errors.length }));
    });
    return () => {
      active = false;
    };
  }, [open, sub, currentProjectPath, partnerConnectorContent, t]);
  if (!open) return null;

  function addFiles(): void {
    onAddFiles();
    onClose();
  }

  function addFolder(): void {
    onAddFolder();
    onClose();
  }

  if (sub === 'slash') {
    return (
      <SubMenuFrame containerRef={menuRef} title={t('attach.slashCommands')} onBack={() => setSub('root')}>
        {loading && <p>{t('attach.loading')}</p>}
        {discoverErr && (
          <p role="alert" className="text-warn">
            {discoverErr}
          </p>
        )}
        {entries.map((s) => (
          <button
            key={s.cmd}
            type="button"
            onClick={() => {
              onInsertText(s.cmd + ' ', { kind: 'command', label: s.cmd, value: s.cmd });
              onClose();
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-hover-bg flex items-center gap-2 text-xs"
          >
            <code className="text-ok font-mono">{s.cmd}</code>
            <span className="text-fg-muted truncate">{s.description}</span>
          </button>
        ))}
        <div className="border-t border-border-default mt-1 pt-1 px-3 py-1 text-[11px] text-fg-muted">
          {t('attach.slashHint')}
        </div>
      </SubMenuFrame>
    );
  }

  if (sub === 'connectors') {
    if (partnerConnectorContent)
      return (
        <SubMenuFrame containerRef={menuRef} title={t('attach.connectors')} onBack={() => setSub('root')}>
          {partnerConnectorContent}
        </SubMenuFrame>
      );
    return (
      <SubMenuFrame containerRef={menuRef} title={t('attach.connectorsMcp')} onBack={() => setSub('root')}>
        {mcpError && <div className="px-3 py-1 text-[11px] text-warn">{mcpError}</div>}
        {mcpServers === null && !mcpError && (
          <div className="px-3 py-1 text-[11px] text-fg-muted">{t('attach.loading')}</div>
        )}
        {mcpServers !== null && mcpServers.length === 0 && (
          <div className="px-3 py-1 text-[11px] text-fg-muted">{t('attach.noMcp')}</div>
        )}
        {mcpServers?.map((s) => (
          <div
            key={`${s.source}:${s.name}`}
            className="px-3 py-1.5 hover:bg-hover-bg text-xs flex items-center gap-2"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-ok flex-shrink-0" aria-hidden />
            <span className="flex-1 truncate">{s.name}</span>
            <span className="text-[11px] text-fg-muted font-mono">{s.transport}</span>
            <span className="text-[11px] text-fg-faint">{s.source}</span>
          </div>
        ))}
      </SubMenuFrame>
    );
  }

  if (sub === 'skills') {
    return (
      <SubMenuFrame
        containerRef={menuRef}
        title={t('attach.skills')}
        onBack={initialSub === 'skills' ? onClose : () => setSub('root')}
      >
        {discoverErr && (
          <div role="alert" className="px-3 py-1 text-[11px] text-warn">
            {discoverErr}
          </div>
        )}
        {skills === null && !discoverErr && (
          <div className="px-3 py-1 text-[11px] text-fg-muted">{t('attach.loading')}</div>
        )}
        {skills !== null && skills.length === 0 && (
          <div className="px-3 py-1 text-[11px] text-fg-muted">{t('attach.noSkills')}</div>
        )}
        {skills?.map((sk) => (
          <button
            key={`${sk.source}:${sk.name}`}
            type="button"
            onClick={() => {
              const token = skillInsertToken(sk, slashCommands);
              onInsertText(token.value + ' ', token);
              onClose();
            }}
            className="w-full text-left px-3 py-1.5 hover:bg-hover-bg flex items-center gap-2 text-xs"
            title={`${sk.path} (${sk.source})`}
          >
            <code className="text-ok font-mono">{safeSkillSlashText(sk.name, slashCommands)}</code>
            <span className="text-fg-muted truncate flex-1">{sk.description}</span>
            <span className="text-[11px] text-fg-faint">{sk.source}</span>
          </button>
        ))}
      </SubMenuFrame>
    );
  }

  return (
    <div
      ref={menuRef}
      className="workspace-menu absolute left-0 bottom-full mb-1 w-60 bg-surface-4 border border-border-default rounded-lg shadow-xl py-1 text-xs z-50"
    >
      <AttachRow Icon={Paperclip} label={t('attach.addFiles')} onClick={() => addFiles()} />
      <AttachRow Icon={FolderPlus} label={t('attach.addFolder')} onClick={() => addFolder()} />
      <AttachRow
        Icon={Slash}
        label={t('attach.slashCommands')}
        onClick={() => setSub('slash')}
        chevron
      />
      <AttachRow
        Icon={Plug}
        label={t('attach.connectors')}
        onClick={() => setSub('connectors')}
        chevron
      />
      <AttachRow
        Icon={Puzzle}
        label={t('attach.skills')}
        onClick={() => setSub('skills')}
        chevron
      />
      {onOpenPartnerExperts && (
        <AttachRow
          Icon={UserRound}
          label={t('attach.experts')}
          onClick={() => {
            onOpenPartnerExperts();
            onClose();
          }}
          chevron
        />
      )}
    </div>
  );
}

function SubMenuFrame({
  containerRef,
  title,
  onBack,
  children,
}: {
  containerRef?: RefObject<HTMLDivElement | null>;
  title: string;
  onBack: () => void;
  children: React.ReactNode;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div
      ref={containerRef}
      className="workspace-menu absolute left-0 bottom-full mb-1 w-72 bg-surface-4 border border-border-default rounded-lg shadow-xl py-1 z-50 max-h-80 overflow-y-auto"
    >
      <div className="px-3 py-1 text-[11px] uppercase tracking-wider text-fg-muted flex items-center gap-2 sticky top-0 bg-surface-2">
        <button
          type="button"
          onClick={onBack}
          className="hover:text-fg-secondary inline-flex items-center"
          aria-label={t('attach.back')}
        >
          <ChevronLeft className="w-3.5 h-3.5" strokeWidth={2} aria-hidden />
        </button>
        <span>{title}</span>
      </div>
      {children}
    </div>
  );
}

function AttachRow({
  Icon,
  label,
  onClick,
  disabled,
  chevron,
  hint,
}: {
  Icon: LucideIcon;
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  chevron?: boolean;
  hint?: string;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={hint}
      className={`w-full text-left px-3 py-1.5 flex items-center gap-2 ${
        disabled ? 'text-fg-faint cursor-not-allowed' : 'text-fg-secondary hover:bg-hover-bg'
      }`}
    >
      <Icon className="w-4 h-4 flex-shrink-0 text-fg-muted" strokeWidth={1.75} aria-hidden />
      <span className="flex-1">{label}</span>
      {chevron && <Caret open={false} className="text-fg-faint" />}
    </button>
  );
}
