import { VoiceSettingsPanel } from '../voice/VoiceSettingsPanel.js';
import { readCatalog } from '../../shell/readCatalog.js';
import { suggestFastModel } from '../provider/fastModelSuggestion.js';
import { ExtensionHealth } from './ExtensionHealth.js';
import { NativeCompletionNotificationSettings } from './NativeCompletionNotificationSettings.js';
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import {
  ArrowLeft,
  Info,
  Palette,
  Wrench,
  Mic,
  Archive,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Database,
  FileArchive,
  FolderArchive,
  FolderInput,
  FolderOpen,
  KeyRound,
  Languages,
  Loader2,
  LogOut,
  Network,
  PackageOpen,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
  SquareTerminal,
  Upload,
  Trash2,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  KODAX_COMPACTION_TRIGGER_PERCENT_MAX,
  KODAX_COMPACTION_TRIGGER_PERCENT_MIN,
  type DataRootGetOutput,
  type DispatchableAgentListingT,
  type KodaxConfigOverviewT,
  type KodaxIntegrationMigrationPlanT,
  type ExternalAgentRegistrationSummaryT,
  type LanguageModeT,
  type LicenseStatusT,
  type ProviderInfo,
  type SupportedLocaleT,
  type TerminalShellPreferenceT,
  type WindowCloseBehaviorT,
} from '@kodax-space/space-ipc-schema';
import { useAppStore } from '../../store/appStore.js';
import { localeDisplayName, useI18n } from '../../i18n/I18nProvider.js';
import type { MessageKey } from '../../i18n/messages.js';
import { pushToast } from '../../store/toastStore.js';
import { requestConfirm } from '../../store/confirmStore.js';
import { useSandboxSetupStore } from '../../store/sandboxSetupStore.js';
import { sandboxSetupFailureText } from './SandboxSetupCard.js';
import { ProviderCard } from '../provider/ProviderCard.js';
import { CustomProviderForm } from '../provider/CustomProviderForm.js';
import {
  ADD_PROVIDER_FORM_KEY,
  beginProviderEdit,
  retargetProviderEdit,
  type ProviderEditorState,
} from '../provider/providerEditorState.js';
import { WorkflowPolicySection } from '../workflow/WorkflowPolicySection.js';
import { setSpaceLanguage } from '../../space-control/semanticActions.js';
import { SpaceExtensionsProvider } from '../extensions/SpaceExtensionsProvider.js';
import { ExtensionSettingsPanel } from '../extensions/ExtensionSettingsPanel.js';
import { AppearanceSettings } from './AppearanceSettings.js';
import { ArchivedSettings } from './ArchivedSettings.js';
import { UpdateSettings } from '../updater/UpdateSettings.js';

import {
  resolveSettingsPage,
  type SettingsPageId,
  type SettingsPageInput,
} from './settingsNavigation.js';
export type { SettingsTab } from './settingsNavigation.js';

interface SettingsModalProps {
  readonly initialTab?: SettingsPageInput;
  readonly onTabChange?: (tab: SettingsPageId) => void;
  readonly onClose: () => void;
}

interface SettingsTabMeta {
  readonly id: SettingsPageId;
  readonly group: 'application' | 'tasks' | 'capabilities' | 'system' | 'footer';
  readonly labelKey: MessageKey;
  readonly descriptionKey: MessageKey;
  readonly Icon: LucideIcon;
}

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string;

const TABS: readonly SettingsTabMeta[] = [
  {
    id: 'preferences',
    group: 'application',
    labelKey: 'settings.nav.general',
    descriptionKey: 'settings.nav.general.description',
    Icon: SlidersHorizontal,
  },
  {
    id: 'appearance',
    group: 'application',
    labelKey: 'settings.appearance',
    descriptionKey: 'settings.appearance.description',
    Icon: Palette,
  },
  {
    id: 'voice',
    group: 'application',
    labelKey: 'voice.title',
    descriptionKey: 'voice.description',
    Icon: Mic,
  },
  {
    id: 'providers',
    group: 'tasks',
    labelKey: 'settings.nav.providers',
    descriptionKey: 'settings.providers.description',
    Icon: KeyRound,
  },
  {
    id: 'context',
    group: 'tasks',
    labelKey: 'settings.nav.context',
    descriptionKey: 'settings.nav.context.description',
    Icon: Archive,
  },
  {
    id: 'archived',
    group: 'tasks',
    labelKey: 'settings.nav.archived',
    descriptionKey: 'settings.nav.archived.description',
    Icon: FolderArchive,
  },
  {
    id: 'external-agents',
    group: 'capabilities',
    labelKey: 'settings.externalAgents.title',
    descriptionKey: 'settings.externalAgents.description',
    Icon: Bot,
  },
  {
    id: 'mcp',
    group: 'capabilities',
    labelKey: 'settings.mcp.title',
    descriptionKey: 'settings.mcp.description',
    Icon: Network,
  },
  {
    id: 'skills',
    group: 'capabilities',
    labelKey: 'settings.skills.title',
    descriptionKey: 'settings.skills.description',
    Icon: FileArchive,
  },
  {
    id: 'extensions',
    group: 'capabilities',
    labelKey: 'settings.nav.extensions',
    descriptionKey: 'extensions.settingsDescription',
    Icon: PackageOpen,
  },
  {
    id: 'sandbox',
    group: 'system',
    labelKey: 'settings.nav.sandbox',
    descriptionKey: 'settings.nav.sandbox.description',
    Icon: ShieldCheck,
  },
  {
    id: 'diagnostics',
    group: 'system',
    labelKey: 'settings.nav.diagnostics',
    descriptionKey: 'settings.nav.diagnostics.description',
    Icon: Wrench,
  },
  {
    id: 'about',
    group: 'footer',
    labelKey: 'settings.nav.about',
    descriptionKey: 'settings.nav.about.description',
    Icon: Info,
  },
];
const GROUPS = ['application', 'tasks', 'capabilities', 'system', 'footer'] as const;
const RUNTIME_PAGES: readonly SettingsPageId[] = ['context', 'mcp', 'skills', 'diagnostics'];

export function SettingsModal(props: SettingsModalProps): JSX.Element {
  return <SettingsModalContent {...props} />;
}

function SettingsModalContent({
  initialTab = 'preferences',
  onTabChange,
  onClose,
}: SettingsModalProps): JSX.Element {
  const { t } = useI18n();
  const [tab, setTab] = useState<SettingsPageId>(() => resolveSettingsPage(initialTab));
  const [visited, setVisited] = useState<ReadonlySet<SettingsPageId>>(
    () => new Set([resolveSettingsPage(initialTab)]),
  );
  const [externalAgentsEnabled, setExternalAgentsEnabled] = useState<boolean | null>(null);
  const runtimeState = useAppStore((state) => state.runtimeConnection.state);
  const currentProjectPath = useAppStore((state) => state.currentProjectPath);
  const visibleTabs = TABS.filter(
    (item) => item.id !== 'external-agents' || externalAgentsEnabled === true,
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const activeTab = TABS.find((t) => t.id === tab) ?? TABS[0];

  function selectTab(next: SettingsPageId): void {
    setTab(next);
    setVisited((previous) => new Set([...previous, next]));
    scrollRef.current?.scrollTo({ top: 0 });
    onTabChange?.(next);
    window.requestAnimationFrame(() => {
      const button = document.getElementById(`settings-tab-${next}`);
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }

  useEffect(() => {
    const next = resolveSettingsPage(initialTab);
    setTab(next);
    setVisited((previous) => new Set([...previous, next]));
    scrollRef.current?.scrollTo({ top: 0 });
    if (initialTab === 'license') {
      requestAnimationFrame(() =>
        document.getElementById('settings-license-section')?.scrollIntoView({ block: 'start' }),
      );
    }
  }, [initialTab]);

  useEffect(() => {
    let cancelled = false;
    void window.kodaxSpace
      ?.invoke('agent.external.status', {})
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setExternalAgentsEnabled(result.data.enabled);
        else pushToast(result.error.message, 'error');
      })
      .catch((error: unknown) => {
        if (!cancelled) pushToast(String(error), 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [runtimeState]);

  useEffect(() => {
    if (tab !== 'external-agents' || externalAgentsEnabled !== false) return;
    setTab('preferences');
    setVisited((previous) => new Set([...previous, 'preferences']));
    onTabChange?.('preferences');
    requestAnimationFrame(() => document.getElementById('settings-tab-preferences')?.focus());
  }, [externalAgentsEnabled, tab, onTabChange]);

  function handleTabListKeyDown(e: ReactKeyboardEvent<HTMLElement>): void {
    const currentIndex = visibleTabs.findIndex((t) => t.id === tab);
    if (currentIndex < 0) return;

    let nextIndex: number | null = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % visibleTabs.length;
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = visibleTabs.length - 1;
    }

    if (nextIndex === null) return;
    e.preventDefault();
    selectTab(visibleTabs[nextIndex].id);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // A nested confirmation/editor owns Escape before this page does.
      const visibleModal = Array.from(
        document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'),
      ).some((node) => !node.closest('[inert]') && node.getClientRects().length > 0);
      if (visibleModal) return;
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    const previous = document.activeElement;
    document.getElementById('settings-tab-' + resolveSettingsPage(initialTab))?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
    // Focus moves only when entering the workspace, not on every tab change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="settings-workspace min-h-0 min-w-0 flex flex-1 text-sm text-fg-primary"
      data-testid="settings-workspace"
      role="region"
      aria-labelledby="settings-modal-title"
    >
      <div className="settings-layout flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <aside className="settings-navigation glass ix-zone flex shrink-0 flex-col border-r border-border-default">
          <div className="px-4 py-5">
            <button
              type="button"
              onClick={onClose}
              className="settings-back mb-6 flex w-full items-center gap-2 rounded-lg text-sm text-fg-secondary hover:bg-hover-bg hover:text-fg-primary"
            >
              <ArrowLeft size={16} aria-hidden />
              {t('settings.backToWorkspace')}
              <kbd className="ml-auto text-xs text-fg-muted" aria-hidden>
                Esc
              </kbd>
            </button>
            <div className="mb-1 flex items-center gap-2">
              <div className="settings-mark flex h-8 w-8 items-center justify-center rounded-lg text-accent-ink">
                <Settings2 className="h-4 w-4" strokeWidth={1.8} aria-hidden />
              </div>
              <div className="min-w-0">
                <h2 id="settings-modal-title" className="text-xl font-semibold leading-tight">
                  {t('common.settings')}
                </h2>
                <p className="mt-1 truncate text-xs text-fg-muted">{t('settings.subtitle')}</p>
              </div>
            </div>
          </div>

          <nav
            role="tablist"
            aria-orientation="vertical"
            aria-label={t('settings.sections')}
            className="settings-nav-list min-h-0 flex-1 overflow-y-auto px-3 py-2"
            onKeyDown={handleTabListKeyDown}
          >
            {GROUPS.map((group) => (
              <div key={group} className={`settings-nav-group settings-nav-group--${group}`}>
                {group !== 'footer' && (
                  <div className="settings-nav-group-label">{t(`settings.group.${group}`)}</div>
                )}
                {visibleTabs
                  .filter((item) => item.group === group)
                  .map((item) => (
                    <SettingsNavButton
                      key={item.id}
                      tab={item}
                      label={item.labelKey}
                      description={item.descriptionKey}
                      active={tab === item.id}
                      onClick={() => selectTab(item.id)}
                    />
                  ))}
              </div>
            ))}
          </nav>
        </aside>

        <section className="settings-content flex min-h-0 min-w-0 flex-1 flex-col bg-surface">
          <header className="workspace-header flex min-h-[72px] shrink-0 items-center gap-3 border-b border-border-default px-6 py-4">
            <activeTab.Icon className="h-5 w-5 text-fg-secondary" strokeWidth={1.8} aria-hidden />
            <div className="min-w-0 flex-1">
              <h1 className="text-2xl font-semibold tracking-tight leading-tight">
                {t(
                  tab === 'context'
                    ? 'settings.nav.context.title'
                    : tab === 'mcp'
                      ? 'settings.nav.mcp.title'
                      : activeTab.labelKey,
                )}
              </h1>
              <div className="mt-1 text-sm text-fg-muted">{t(activeTab.descriptionKey)}</div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="ix-pop inline-flex h-8 w-8 items-center justify-center rounded-lg text-fg-muted hover:bg-hover-bg hover:text-fg-primary"
              aria-label={t('settings.close')}
              title={t('settings.close')}
            >
              <X className="h-4 w-4" strokeWidth={1.8} aria-hidden />
            </button>
          </header>

          <div ref={scrollRef} className="settings-scroll min-h-0 flex-1 overflow-y-auto">
            <SettingsPage id="preferences" active={tab} mounted={visited.has('preferences')}>
              <PreferencesPanel />
            </SettingsPage>
            <SettingsPage id="voice" active={tab} mounted={visited.has('voice')}>
              <VoiceSettingsPanel active={tab === 'voice'} />
            </SettingsPage>
            <SettingsPage id="appearance" active={tab} mounted={visited.has('appearance')}>
              <div>
                <AppearanceSettings />
              </div>
            </SettingsPage>
            <SettingsPage id="providers" active={tab} mounted={visited.has('providers')}>
              <ProvidersPanel />
            </SettingsPage>
            {RUNTIME_PAGES.some((id) => visited.has(id)) && (
              <RuntimePanels
                key={currentProjectPath ?? ''}
                page={tab}
                visited={visited}
                onNavigate={selectTab}
              />
            )}
            <SettingsPage
              id="external-agents"
              active={tab}
              mounted={externalAgentsEnabled === true && visited.has('external-agents')}
            >
              <div>
                <ExternalAgentsSection
                  key={currentProjectPath ?? ''}
                  projectRoot={currentProjectPath ?? undefined}
                />
              </div>
            </SettingsPage>
            <SettingsPage id="archived" active={tab} mounted={visited.has('archived')}>
              <ArchivedSettings onOpenTask={onClose} />
            </SettingsPage>
            <SettingsPage id="sandbox" active={tab} mounted={visited.has('sandbox')}>
              <div>
                <SandboxReadinessSection />
              </div>
            </SettingsPage>
            <SettingsPage id="extensions" active={tab} mounted={visited.has('extensions')}>
              <SpaceExtensionsProvider>
                <ExtensionSettingsPanel active={tab === 'extensions'} onCloseSettings={onClose} />
              </SpaceExtensionsProvider>
            </SettingsPage>
            <SettingsPage id="about" active={tab} mounted={visited.has('about')}>
              <AboutPanel />
            </SettingsPage>
          </div>
        </section>
      </div>
    </div>
  );
}

function SettingsPage({
  id,
  active,
  mounted,
  children,
}: {
  readonly id: SettingsPageId;
  readonly active: SettingsPageId;
  readonly mounted: boolean;
  readonly children: ReactNode;
}): JSX.Element | null {
  if (!mounted) return null;
  return (
    <div
      id={`settings-panel-${id}`}
      role="tabpanel"
      aria-labelledby={`settings-tab-${id}`}
      hidden={active !== id}
      className={`settings-page settings-page--${id}`}
    >
      {children}
    </div>
  );
}

function AboutPanel(): JSX.Element {
  const { t } = useI18n();
  const [version, setVersion] = useState('');
  useEffect(() => {
    let cancelled = false;
    void window.kodaxSpace
      ?.invoke('space.version', undefined)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setVersion(result.data.spaceVersion);
        else pushToast(result.error.message, 'error');
      })
      .catch((error: unknown) => {
        if (!cancelled) pushToast(String(error), 'error');
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return (
    <div>
      <div className="settings-about-brand">
        <span className="text-xl font-semibold">KodaX Space</span>
        <span className="font-mono text-sm text-fg-muted">
          {version ? `v${version}` : t('common.loading')}
        </span>
      </div>
      <SettingsSection
        title={t('update.title')}
        description={t('update.manualPolicy')}
        icon={RefreshCw}
      >
        <UpdateSettings />
      </SettingsSection>
      <div id="settings-license-section">
        <LicensePanel />
      </div>
    </div>
  );
}

function DiagnosticsPanel(): JSX.Element {
  const { t } = useI18n();
  const currentSessionId = useAppStore((state) => state.currentSessionId);
  const [busy, setBusy] = useState(false);

  async function exportDiagnostics(): Promise<void> {
    if (!window.kodaxSpace || busy) return;
    setBusy(true);
    try {
      const result = await window.kodaxSpace.invoke('diagnostics.export', {
        categories: ['manifest', 'logs', 'capabilities', 'release', 'degradations'],
        ...(currentSessionId ? { sessionId: currentSessionId } : {}),
      });
      if (!result.ok) {
        pushToast(t('settings.diagnostics.exportFailed'), 'error');
        return;
      }
      if (result.data.status === 'cancelled') return;
      pushToast(t('settings.diagnostics.exported', { fileName: result.data.fileName }), 'success');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <SettingsSection
        title={t('settings.diagnostics.title')}
        description={t('settings.diagnostics.description')}
        icon={FileArchive}
      >
        <div className="space-y-3">
          <div className="rounded-lg border border-border-default bg-surface px-3 py-3 text-xs leading-5 text-fg-secondary">
            <div className="font-medium text-fg-primary">
              {t('settings.diagnostics.includesTitle')}
            </div>
            <div className="mt-1">{t('settings.diagnostics.includes')}</div>
          </div>
          <div className="rounded-lg border border-ok/30 bg-ok/8 px-3 py-3 text-xs leading-5 text-fg-muted">
            {t('settings.diagnostics.privacy')}
          </div>
          <button
            type="button"
            onClick={() => void exportDiagnostics()}
            disabled={busy}
            className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface-3 px-3 text-xs text-fg-primary hover:bg-hover-bg disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
            ) : (
              <FileArchive className="h-3.5 w-3.5" strokeWidth={1.8} />
            )}
            {t('settings.diagnostics.export')}
          </button>
        </div>
      </SettingsSection>
    </div>
  );
}

function SettingsNavButton({
  tab,
  label,
  description,
  active,
  onClick,
}: {
  readonly tab: SettingsTabMeta;
  readonly label: MessageKey;
  readonly description: MessageKey;
  readonly active: boolean;
  readonly onClick: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <button
      id={`settings-tab-${tab.id}`}
      type="button"
      role="tab"
      aria-selected={active}
      aria-controls={`settings-panel-${tab.id}`}
      tabIndex={active ? 0 : -1}
      onClick={onClick}
      className={[
        'settings-nav-button flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left',
        active
          ? 'border border-border-default bg-surface-3 text-fg-primary'
          : 'border border-transparent text-fg-secondary hover:bg-hover-bg hover:text-fg-primary',
      ].join(' ')}
    >
      <tab.Icon className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.8} aria-hidden />
      <span className="min-w-0">
        <span className="block text-[15px] font-medium leading-tight">{t(label)}</span>
        <span className="mt-0.5 block text-[11px] leading-4 text-fg-muted">{t(description)}</span>
      </span>
    </button>
  );
}

function PreferencesPanel(): JSX.Element {
  const { t } = useI18n();
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const setCurrentProject = useAppStore((s) => s.setCurrentProject);

  const [defaultWorkspace, setDefaultWorkspace] = useState('');
  const [originalDefault, setOriginalDefault] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!window.kodaxSpace) return;
    void window.kodaxSpace.invoke('settings.get', {}).then((r) => {
      if (r.ok) {
        setDefaultWorkspace(r.data.defaultWorkspace);
        setOriginalDefault(r.data.defaultWorkspace);
      }
    });
  }, []);

  async function browseFolder(): Promise<void> {
    if (!window.kodaxSpace) return;
    const r = await window.kodaxSpace.invoke('project.openDialog', undefined);
    if (r.ok && r.data.path !== null) {
      setDefaultWorkspace(r.data.path);
      setSaved(false);
    }
  }

  async function save(): Promise<void> {
    if (!window.kodaxSpace) return;
    setBusy(true);
    setErr(null);
    setSaved(false);
    try {
      const trimmed = defaultWorkspace.trim();
      if (!trimmed) {
        setErr(t('settings.workspace.emptyError'));
        return;
      }
      const r = await window.kodaxSpace.invoke('settings.setDefaultWorkspace', { path: trimmed });
      if (!r.ok) {
        setErr(`${r.error?.code ?? 'ERR_UNKNOWN'}: ${r.error?.message ?? 'save failed'}`);
        return;
      }
      if (currentProjectPath === originalDefault) {
        setCurrentProject(r.data.defaultWorkspace);
        await window.kodaxSpace
          .invoke('project.recent.add', { path: r.data.defaultWorkspace })
          .catch(() => {});
        const listR = await window.kodaxSpace.invoke('project.list', undefined);
        if (listR.ok) useAppStore.getState().setProjects(listR.data.projects);
      }
      setOriginalDefault(r.data.defaultWorkspace);
      setSaved(true);
    } finally {
      setBusy(false);
    }
  }

  const changed = defaultWorkspace.trim() !== originalDefault.trim();

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-5">
      <LanguageSection />
      <TerminalShellSection />
      {window.kodaxSpace?.platform === 'win32' && <WindowCloseBehaviorSection />}

      <DataRootSection />

      <SettingsSection
        title={t('settings.workspace.title')}
        description={t('settings.workspace.description')}
        icon={FolderOpen}
      >
        <label
          htmlFor="settings-default-workspace"
          className="block text-[11px] font-medium uppercase tracking-wide text-fg-muted"
        >
          {t('settings.workspace.default')}
        </label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <input
            id="settings-default-workspace"
            type="text"
            value={defaultWorkspace}
            onChange={(e) => {
              setDefaultWorkspace(e.target.value);
              setSaved(false);
            }}
            className="min-h-9 flex-1 rounded-lg border border-border-default bg-surface px-3 py-2 font-mono text-xs text-fg-primary outline-none focus:border-info"
            placeholder={t('settings.workspace.placeholder')}
            aria-describedby="settings-default-workspace-hint"
          />
          <button
            type="button"
            onClick={() => void browseFolder()}
            className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface-3 px-3 text-xs text-fg-primary hover:bg-hover-bg"
            title={t('settings.workspace.browseTitle')}
          >
            <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
            {t('common.browse')}
          </button>
        </div>
        <div
          id="settings-default-workspace-hint"
          className="mt-2 text-[11px] leading-5 text-fg-muted"
        >
          {t('settings.workspace.hint')}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || !changed}
            className="inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-ok/50 bg-ok/15 px-3 text-xs font-medium text-ok hover:bg-ok/25 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />}
            {busy ? t('common.saving') : t('settings.workspace.save')}
          </button>
          {err && <span className="text-xs text-danger">{err}</span>}
          {saved && (
            <span className="inline-flex items-center gap-1.5 text-xs text-ok">
              <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
              {t('common.saved')}
            </span>
          )}
        </div>
      </SettingsSection>

      <SettingsSection
        title={t('settings.interface.title')}
        description={t('settings.interface.description')}
        icon={SlidersHorizontal}
      >
        <div className="space-y-3">
          <SmartPopoutToggle />
          <NativeCompletionNotificationSettings />
        </div>
      </SettingsSection>
    </div>
  );
}

const TERMINAL_SHELL_OPTIONS: readonly {
  readonly value: TerminalShellPreferenceT;
  readonly labelKey: MessageKey;
}[] = [
  { value: 'auto', labelKey: 'settings.terminalShell.auto' },
  { value: 'pwsh', labelKey: 'settings.terminalShell.pwsh' },
  { value: 'powershell', labelKey: 'settings.terminalShell.powershell' },
  { value: 'cmd', labelKey: 'settings.terminalShell.cmd' },
  { value: 'bash', labelKey: 'settings.terminalShell.bash' },
  { value: 'zsh', labelKey: 'settings.terminalShell.zsh' },
];

function TerminalShellSection(): JSX.Element {
  const { t } = useI18n();
  const [terminalShell, setTerminalShell] = useState<TerminalShellPreferenceT>('auto');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!window.kodaxSpace) return;
    let cancelled = false;
    void window.kodaxSpace
      .invoke('settings.get', {})
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          pushToast(t('settings.terminalShell.saveFailed'), 'error');
          return;
        }
        setTerminalShell(result.data.terminalShell);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) pushToast(t('settings.terminalShell.saveFailed'), 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  async function updateTerminalShell(next: TerminalShellPreferenceT): Promise<void> {
    if (!window.kodaxSpace || busy || next === terminalShell) return;
    const previous = terminalShell;
    setTerminalShell(next);
    setBusy(true);
    try {
      const result = await window.kodaxSpace.invoke('settings.setTerminalShell', {
        terminalShell: next,
      });
      if (!result.ok) {
        setTerminalShell(previous);
        pushToast(t('settings.terminalShell.saveFailed'), 'error');
        return;
      }
      setTerminalShell(result.data.terminalShell);
    } catch {
      setTerminalShell(previous);
      pushToast(t('settings.terminalShell.saveFailed'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsSection
      layout="row"
      title={t('settings.terminalShell.title')}
      description={t('settings.terminalShell.description')}
      icon={SquareTerminal}
    >
      <label
        htmlFor="settings-terminal-shell"
        className="block text-[11px] font-medium uppercase tracking-wide text-fg-muted"
      >
        {t('settings.terminalShell.label')}
      </label>
      <select
        id="settings-terminal-shell"
        value={terminalShell}
        disabled={!loaded || busy}
        onChange={(event) =>
          void updateTerminalShell(event.target.value as TerminalShellPreferenceT)
        }
        className="mt-2 min-h-9 w-full rounded-lg border border-border-default bg-surface px-3 py-2 text-xs text-fg-primary outline-none focus:border-info disabled:cursor-not-allowed disabled:opacity-60"
      >
        {TERMINAL_SHELL_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.labelKey)}
          </option>
        ))}
      </select>
      <p className="mt-2 text-[11px] leading-5 text-fg-muted">{t('settings.terminalShell.hint')}</p>
    </SettingsSection>
  );
}

const WINDOW_CLOSE_BEHAVIOR_OPTIONS: readonly {
  readonly value: WindowCloseBehaviorT;
  readonly labelKey: MessageKey;
}[] = [
  { value: 'ask', labelKey: 'settings.windowCloseBehavior.ask' },
  {
    value: 'minimize-to-tray',
    labelKey: 'settings.windowCloseBehavior.minimizeToTray',
  },
  {
    value: 'quit-completely',
    labelKey: 'settings.windowCloseBehavior.quitCompletely',
  },
];

interface PendingDataRoot {
  readonly path: string;
  readonly hasData: boolean;
}

function DataRootSection(): JSX.Element {
  const { t } = useI18n();
  const [info, setInfo] = useState<DataRootGetOutput | null>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingDataRoot | null>(null);
  const [copyData, setCopyData] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void window.kodaxSpace
      ?.invoke('dataRoot.get', undefined)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setInfo(result.data);
        else pushToast(result.error.message, 'error');
      })
      .catch((error: unknown) => {
        if (!cancelled) pushToast(String(error), 'error');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function reject(reason: string, detail: string | undefined): void {
    const message = t(`settings.dataRoot.reject.${reason}` as MessageKey);
    pushToast(detail ? `${message} (${detail})` : message, 'error');
  }

  // Copy is offered only into an empty folder; an existing KodaX folder is used as it is.
  const canCopy = pending !== null && !pending.hasData;

  async function apply(target: string | null, copy: boolean): Promise<void> {
    if (!window.kodaxSpace) return;
    const destination = target ?? info?.envRoot ?? info?.defaultRoot ?? '';
    const confirmed = await requestConfirm({
      title: t('settings.dataRoot.confirmTitle'),
      message: t(
        copy ? 'settings.dataRoot.confirmCopyMessage' : 'settings.dataRoot.confirmMessage',
        {
          path: destination,
        },
      ),
      confirmLabel: t('settings.dataRoot.confirm'),
    });
    if (!confirmed) return;
    setBusy(true);
    try {
      const result = await window.kodaxSpace.invoke('dataRoot.apply', {
        path: target,
        copyData: copy,
      });
      if (!result.ok) {
        pushToast(`${t('settings.dataRoot.failed')} ${result.error.message}`, 'error');
      } else if (result.data.status === 'rejected') {
        reject(result.data.reason, result.data.detail);
      } else if (result.data.status === 'blocked') {
        pushToast(t('settings.dataRoot.blocked'), 'error');
      }
    } catch (error: unknown) {
      pushToast(`${t('settings.dataRoot.failed')} ${String(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function change(): Promise<void> {
    if (!window.kodaxSpace || busy) return;
    const picked = await window.kodaxSpace
      .invoke('dataRoot.choose', undefined)
      .catch((error: unknown) => {
        pushToast(`${t('settings.dataRoot.failed')} ${String(error)}`, 'error');
        return null;
      });
    if (picked === null) return;
    if (!picked.ok) {
      pushToast(`${t('settings.dataRoot.failed')} ${picked.error.message}`, 'error');
      return;
    }
    if (picked.data.status === 'cancelled') return;
    if (picked.data.status === 'rejected') {
      reject(picked.data.reason, picked.data.detail);
      return;
    }
    setCopyData(true);
    setPending({ path: picked.data.path, hasData: picked.data.hasData });
  }

  const buttonClass =
    'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface-3 px-3 text-xs text-fg-primary hover:bg-hover-bg disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <SettingsSection
      title={t('settings.dataRoot.title')}
      description={t('settings.dataRoot.description')}
      icon={Database}
    >
      {info && (
        <div className="space-y-3">
          <div className="rounded-lg border border-border-default bg-surface px-3 py-3 text-xs leading-5">
            <div className="text-[11px] font-medium uppercase tracking-wide text-fg-muted">
              {t('settings.dataRoot.current')} ·{' '}
              {t(`settings.dataRoot.source.${info.source}` as MessageKey)}
            </div>
            <div className="mt-1 break-all font-mono text-fg-primary">{info.current}</div>
          </div>
          {info.source === 'setting' && info.envRoot !== null && info.envRoot !== info.current && (
            <div className="rounded-lg border border-info/30 bg-info/8 px-3 py-3 text-xs leading-5 text-fg-secondary">
              {t('settings.dataRoot.envConflict', { path: info.envRoot })}
            </div>
          )}
          {info.pointerRoot !== null && info.source !== 'setting' && info.source !== 'test' && (
            <div className="rounded-lg border border-warn/30 bg-warn/8 px-3 py-3 text-xs leading-5 text-fg-secondary">
              {t('settings.dataRoot.pointerUnavailable', { path: info.pointerRoot })}
            </div>
          )}
          <p className="text-xs leading-5 text-fg-muted">{t('settings.dataRoot.note')}</p>
          {pending !== null && (
            <div className="space-y-2 rounded-lg border border-border-default bg-surface px-3 py-3 text-xs leading-5">
              <div className="text-[11px] font-medium uppercase tracking-wide text-fg-muted">
                {t('settings.dataRoot.newLocation')}
              </div>
              <div className="break-all font-mono text-fg-primary">{pending.path}</div>
              {canCopy && (
                <label className="flex items-start gap-2 text-fg-secondary">
                  <input
                    type="checkbox"
                    checked={copyData}
                    onChange={(event) => setCopyData(event.target.checked)}
                    disabled={busy}
                    className="mt-1"
                  />
                  <span>{t('settings.dataRoot.copyOption')}</span>
                </label>
              )}
              {pending.hasData && (
                <p className="text-fg-muted">{t('settings.dataRoot.usesExisting')}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void apply(pending.path, canCopy && copyData)}
                  disabled={busy}
                  className={buttonClass}
                >
                  {t('settings.dataRoot.confirm')}
                </button>
                <button
                  type="button"
                  onClick={() => setPending(null)}
                  disabled={busy}
                  className={buttonClass}
                >
                  {t('settings.dataRoot.cancel')}
                </button>
              </div>
            </div>
          )}
          {info.editable && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void change()}
                disabled={busy}
                className={buttonClass}
              >
                <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.8} />
                {t('settings.dataRoot.change')}
              </button>
              {info.pointerRoot !== null && (
                <button
                  type="button"
                  onClick={() => void apply(null, false)}
                  disabled={busy}
                  className={buttonClass}
                >
                  {t('settings.dataRoot.restore')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </SettingsSection>
  );
}

function WindowCloseBehaviorSection(): JSX.Element {
  const { t } = useI18n();
  const [windowCloseBehavior, setWindowCloseBehavior] = useState<WindowCloseBehaviorT>('ask');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!window.kodaxSpace) return;
    let cancelled = false;
    void window.kodaxSpace
      .invoke('settings.get', {})
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          pushToast(t('settings.windowCloseBehavior.saveFailed'), 'error');
          return;
        }
        setWindowCloseBehavior(result.data.windowCloseBehavior);
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) pushToast(t('settings.windowCloseBehavior.saveFailed'), 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [t]);

  async function updateWindowCloseBehavior(next: WindowCloseBehaviorT): Promise<void> {
    if (!window.kodaxSpace || busy || next === windowCloseBehavior) return;
    const previous = windowCloseBehavior;
    setWindowCloseBehavior(next);
    setBusy(true);
    try {
      const result = await window.kodaxSpace.invoke('settings.setWindowCloseBehavior', {
        windowCloseBehavior: next,
      });
      if (!result.ok) {
        setWindowCloseBehavior(previous);
        pushToast(t('settings.windowCloseBehavior.saveFailed'), 'error');
        return;
      }
      setWindowCloseBehavior(result.data.windowCloseBehavior);
    } catch {
      setWindowCloseBehavior(previous);
      pushToast(t('settings.windowCloseBehavior.saveFailed'), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SettingsSection
      layout="row"
      title={t('settings.windowCloseBehavior.title')}
      description={t('settings.windowCloseBehavior.description')}
      icon={LogOut}
    >
      <label
        htmlFor="settings-window-close-behavior"
        className="block text-[11px] font-medium uppercase tracking-wide text-fg-muted"
      >
        {t('settings.windowCloseBehavior.label')}
      </label>
      <select
        id="settings-window-close-behavior"
        value={windowCloseBehavior}
        disabled={!loaded || busy}
        onChange={(event) =>
          void updateWindowCloseBehavior(event.target.value as WindowCloseBehaviorT)
        }
        className="mt-2 min-h-9 w-full rounded-lg border border-border-default bg-surface px-3 py-2 text-xs text-fg-primary outline-none focus:border-info disabled:cursor-not-allowed disabled:opacity-60"
      >
        {WINDOW_CLOSE_BEHAVIOR_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {t(option.labelKey)}
          </option>
        ))}
      </select>
      <p className="mt-2 text-[11px] leading-5 text-fg-muted">
        {t('settings.windowCloseBehavior.hint')}
      </p>
    </SettingsSection>
  );
}

type SkillTarget = 'user' | 'project';
type SkillInstallSource = 'directory' | 'archive';

function SettingsError({
  message,
}: {
  readonly message: string | null | undefined;
}): JSX.Element | null {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-lg border border-danger/40 bg-danger/12 px-3 py-2 text-xs text-danger"
    >
      {message}
    </div>
  );
}

function RuntimePanels({
  page,
  visited,
  onNavigate,
}: {
  readonly page: SettingsPageId;
  readonly visited: ReadonlySet<SettingsPageId>;
  readonly onNavigate: (page: SettingsPageId) => void;
}): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const currentProjectPath = useAppStore((s) => s.currentProjectPath);
  const runtimeConnection = useAppStore((s) => s.runtimeConnection);
  const [overview, setOverview] = useState<KodaxConfigOverviewT | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [mcpReloading, setMcpReloading] = useState(false);
  const [migrationPlan, setMigrationPlan] = useState<KodaxIntegrationMigrationPlanT | null>(null);
  const [migrationApplying, setMigrationApplying] = useState(false);
  const [installing, setInstalling] = useState<`${SkillTarget}-${SkillInstallSource}` | null>(null);
  const [triggerPercent, setTriggerPercent] = useState('');
  const [triggerTokens, setTriggerTokens] = useState('');
  const [contextWindow, setContextWindow] = useState('');
  const [errors, setErrors] = useState<Partial<Record<SettingsPageId, string>>>({});
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [technicalDetailsOpen, setTechnicalDetailsOpen] = useState(false);
  const setErr = useCallback((message: string | null, target: SettingsPageId): void => {
    setErrors((previous) => ({ ...previous, [target]: message ?? undefined }));
  }, []);
  const [saved, setSaved] = useState(false);
  const formInitialized = useRef(false);
  const overviewRequest = useRef(0);
  const projectRef = useRef(currentProjectPath);
  projectRef.current = currentProjectPath;
  const diagnosticsVisited = visited.has('diagnostics');

  function syncCompactionForm(next: KodaxConfigOverviewT): void {
    setTriggerPercent(next.compaction.triggerPercent?.toString() ?? '');
    setTriggerTokens(next.compaction.triggerTokens?.toString() ?? '');
    setContextWindow(next.compaction.contextWindow?.toString() ?? '');
  }

  async function refresh(): Promise<void> {
    if (!window.kodaxSpace) return;
    const request = ++overviewRequest.current;
    const project = currentProjectPath;
    setLoading(true);
    setOverviewError(null);
    try {
      const result = await window.kodaxSpace.invoke('settings.kodaxConfig.get', {
        ...(project ? { projectRoot: project } : {}),
      });
      if (request !== overviewRequest.current || project !== projectRef.current) return;
      if (!result.ok) {
        setOverviewError(`${result.error.code}: ${result.error.message}`);
        return;
      }
      setOverview(result.data);
      if (!formInitialized.current) {
        syncCompactionForm(result.data);
        formInitialized.current = true;
      }
    } catch (error) {
      if (request === overviewRequest.current) setOverviewError(String(error));
    } finally {
      if (request === overviewRequest.current) setLoading(false);
    }
  }

  const refreshMigration = useCallback(async (): Promise<void> => {
    if (!window.kodaxSpace) return;
    setErr(null, 'diagnostics');
    try {
      const result = await window.kodaxSpace.invoke(
        'settings.kodaxConfig.planIntegrationMigration',
        {},
      );
      if (result.ok) {
        setMigrationPlan(result.data);
        if (result.data.mcp.action === 'create' || result.data.extensions.action === 'create') {
          setTechnicalDetailsOpen(true);
        }
      } else setErr(`${result.error.code}: ${result.error.message}`, 'diagnostics');
    } catch (error) {
      setErr(String(error), 'diagnostics');
    }
  }, [setErr]);

  useEffect(() => {
    formInitialized.current = false;
    setOverview(null);
    setSaved(false);
    void refresh();
    return () => {
      overviewRequest.current += 1;
    };
    // Project changes invalidate resource reads and the previous form baseline.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectPath]);

  useEffect(() => {
    if (diagnosticsVisited) void refreshMigration();
  }, [diagnosticsVisited, refreshMigration]);

  async function saveCompaction(): Promise<void> {
    const setOperationError = (message: string | null): void => setErr(message, 'context');
    if (!window.kodaxSpace) return;
    setSaving(true);
    setOperationError(null);
    setSaved(false);
    try {
      const parsedTrigger = parseOptionalInt(
        triggerPercent,
        t('settings.compaction.triggerPercent'),
        Number.MIN_SAFE_INTEGER,
        Number.MAX_SAFE_INTEGER,
        t,
      );
      const trigger =
        parsedTrigger === undefined
          ? undefined
          : Math.min(
              KODAX_COMPACTION_TRIGGER_PERCENT_MAX,
              Math.max(KODAX_COMPACTION_TRIGGER_PERCENT_MIN, parsedTrigger),
            );
      const windowTokens = parseOptionalInt(
        contextWindow,
        t('settings.compaction.contextWindow'),
        1024,
        10_000_000,
        t,
      );
      const absoluteTrigger = parseOptionalInt(
        triggerTokens,
        t('settings.compaction.triggerTokens'),
        0,
        10_000_000,
        t,
      );
      const result = await window.kodaxSpace.invoke('settings.kodaxConfig.setCompaction', {
        ...(currentProjectPath ? { projectRoot: currentProjectPath } : {}),
        compaction: {
          enabled: true,
          ...(trigger !== undefined ? { triggerPercent: trigger } : {}),
          ...(absoluteTrigger !== undefined ? { triggerTokens: absoluteTrigger } : {}),
          ...(windowTokens !== undefined ? { contextWindow: windowTokens } : {}),
        },
      });
      if (!result.ok) {
        setOperationError(`${result.error.code}: ${result.error.message}`);
        return;
      }
      setOverview(result.data);
      syncCompactionForm(result.data);
      window.dispatchEvent(new Event('kodax:compaction-config-changed'));
      setSaved(true);
      const runtimeReloadFailed = result.data.runtimeReload.status === 'failed';
      pushToast(
        runtimeReloadFailed
          ? t('settings.runtimeConfig.reloadFailed')
          : t('settings.compaction.saved'),
        runtimeReloadFailed ? 'warning' : 'success',
        runtimeReloadFailed ? 3200 : 1800,
      );
      if (runtimeReloadFailed) setOperationError(t('settings.runtimeConfig.reloadFailed'));
    } catch (e) {
      setOperationError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  async function reloadMcp(): Promise<void> {
    const setOperationError = (message: string | null): void => setErr(message, 'mcp');
    if (!window.kodaxSpace) return;
    setMcpReloading(true);
    setOperationError(null);
    try {
      const result = await window.kodaxSpace.invoke('mcp.reload', {
        ...(currentProjectPath ? { projectRoot: currentProjectPath } : {}),
      });
      if (!result.ok) {
        setOperationError(`${result.error.code}: ${result.error.message}`);
        return;
      }
      pushToast(
        t('settings.mcp.reloaded', { count: result.data.serverCount }),
        result.data.ok ? 'success' : 'warning',
        1800,
      );
      await refresh();
    } finally {
      setMcpReloading(false);
    }
  }

  async function applyIntegrationMigration(): Promise<void> {
    const setOperationError = (message: string | null): void => setErr(message, 'diagnostics');
    if (!window.kodaxSpace || !migrationPlan) return;
    const confirmed = await requestConfirm({
      title: t('settings.integrationMigration.confirmTitle'),
      message: t('settings.integrationMigration.confirmMessage', {
        mcp: migrationPlan.mcp.entries,
        extensions: migrationPlan.extensions.entries,
      }),
      confirmLabel: t('settings.integrationMigration.apply'),
    });
    if (!confirmed) return;

    setMigrationApplying(true);
    setOperationError(null);
    try {
      const result = await window.kodaxSpace.invoke(
        'settings.kodaxConfig.applyIntegrationMigration',
        {},
      );
      if (!result.ok) {
        setOperationError(`${result.error.code}: ${result.error.message}`);
        return;
      }
      const domains = result.data.applied
        .map((domain) => t(`settings.integrationMigration.domain.${domain}` as MessageKey))
        .join(', ');
      pushToast(
        t('settings.integrationMigration.applied', {
          domains: domains || t('settings.integrationMigration.none'),
        }),
        result.data.runtimeReload.status === 'failed' ? 'warning' : 'success',
        2600,
      );

      const reloadResult = await window.kodaxSpace.invoke('mcp.reload', {
        ...(currentProjectPath ? { projectRoot: currentProjectPath } : {}),
      });
      const reloadFailed =
        result.data.runtimeReload.status === 'failed' || !reloadResult.ok || !reloadResult.data.ok;
      window.dispatchEvent(new Event('kodax:integration-config-changed'));
      await Promise.all([refresh(), refreshMigration()]);
      if (reloadFailed) setOperationError(t('settings.integrationMigration.reloadFailed'));
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : String(error));
    } finally {
      setMigrationApplying(false);
    }
  }

  function skillTargetInput(
    target: SkillTarget,
  ): { readonly target: SkillTarget; readonly projectRoot?: string } | null {
    if (target === 'user') return { target };
    if (!currentProjectPath) {
      setErr(t('settings.skills.projectUnavailable'), 'skills');
      return null;
    }
    return { target, projectRoot: currentProjectPath };
  }

  async function openSkillDirectory(target: SkillTarget): Promise<void> {
    const input = skillTargetInput(target);
    if (!window.kodaxSpace || !input) return;
    setErr(null, 'skills');
    const result = await window.kodaxSpace.invoke('skill.openDirectory', input);
    if (!result.ok) setErr(`${result.error.code}: ${result.error.message}`, 'skills');
  }

  async function installSkill(target: SkillTarget, source: SkillInstallSource): Promise<void> {
    const setOperationError = (message: string | null): void => setErr(message, 'skills');
    const input = skillTargetInput(target);
    if (!window.kodaxSpace || !input) return;
    setInstalling(`${target}-${source}`);
    setOperationError(null);
    try {
      const result = await window.kodaxSpace.invoke('skill.install', { ...input, source });
      if (!result.ok) {
        setOperationError(`${result.error.code}: ${result.error.message}`);
        return;
      }
      if (result.data.cancelled) return;
      if (currentProjectPath) {
        await window.kodaxSpace
          .invoke('skill.discover', { projectRoot: currentProjectPath, forceReload: true })
          .catch((error: unknown) => pushToast(String(error), 'warning'));
      }
      pushToast(
        t('settings.skills.installed', { name: result.data.name ?? 'skill' }),
        'success',
        2200,
      );
      await refresh();
    } finally {
      setInstalling(null);
    }
  }

  const projectConfigLabel = overview?.mcp.projectPath ?? t('settings.runtime.none');
  const projectSkillDir = overview?.skills.projectSkillsDir ?? t('settings.runtime.none');
  const globalMcpSource = overview
    ? mcpConfigSourceLabel(overview.mcp.globalSource, t)
    : t('common.loading');
  const projectMcpSource = overview?.mcp.projectSource
    ? mcpConfigSourceLabel(overview.mcp.projectSource, t)
    : t('settings.runtime.none');
  const migrationNeeded =
    migrationPlan?.mcp.action === 'create' || migrationPlan?.extensions.action === 'create';
  return (
    <>
      <SettingsPage id="context" active={page} mounted={visited.has('context')}>
        <div>
          <SettingsError message={errors['context'] ?? overviewError} />
          <p className="settings-scope-note">{t('settings.scope.shared')}</p>
          <SettingsSection
            title={t('settings.compaction.title')}
            description={t('settings.compaction.description')}
            icon={Archive}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11px] font-medium uppercase tracking-wide text-fg-muted">
                  {t('settings.compaction.triggerPercent')}
                </span>
                <input
                  type="number"
                  disabled={!overview || saving}
                  min={KODAX_COMPACTION_TRIGGER_PERCENT_MIN}
                  max={KODAX_COMPACTION_TRIGGER_PERCENT_MAX}
                  aria-label={t('settings.compaction.triggerPercent')}
                  value={triggerPercent}
                  onChange={(e) => {
                    setTriggerPercent(e.target.value);
                    setSaved(false);
                  }}
                  placeholder="75"
                  className="mt-2 h-9 w-full rounded-lg border border-border-default bg-surface px-3 text-xs text-fg-primary outline-none focus:border-info"
                />
                <span className="mt-1 block text-[11px] leading-5 text-fg-muted">
                  {t('settings.compaction.triggerPercentHint')}
                </span>
              </label>
              <label className="block">
                <span className="text-[11px] font-medium uppercase tracking-wide text-fg-muted">
                  {t('settings.compaction.triggerTokens')}
                </span>
                <input
                  type="number"
                  disabled={!overview || saving}
                  min={0}
                  max={10_000_000}
                  aria-label={t('settings.compaction.triggerTokens')}
                  value={triggerTokens}
                  onChange={(e) => {
                    setTriggerTokens(e.target.value);
                    setSaved(false);
                  }}
                  placeholder="0"
                  className="mt-2 h-9 w-full rounded-lg border border-border-default bg-surface px-3 text-xs text-fg-primary outline-none focus:border-info"
                />
                <span className="mt-1 block text-[11px] leading-5 text-fg-muted">
                  {t('settings.compaction.triggerTokensHint')}
                </span>
              </label>
              <label className="block">
                <span className="text-[11px] font-medium uppercase tracking-wide text-fg-muted">
                  {t('settings.compaction.contextWindow')}
                </span>
                <input
                  type="number"
                  disabled={!overview || saving}
                  min={1024}
                  max={10_000_000}
                  aria-label={t('settings.compaction.contextWindow')}
                  value={contextWindow}
                  onChange={(e) => {
                    setContextWindow(e.target.value);
                    setSaved(false);
                  }}
                  placeholder={t('settings.compaction.contextWindowPlaceholder')}
                  className="mt-2 h-9 w-full rounded-lg border border-border-default bg-surface px-3 text-xs text-fg-primary outline-none focus:border-info"
                />
                <span className="mt-1 block text-[11px] leading-5 text-fg-muted">
                  {t('settings.compaction.contextWindowHint')}
                </span>
              </label>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void saveCompaction()}
                disabled={saving || !overview}
                className="inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-ok/50 bg-ok/15 px-3 text-xs font-medium text-ok hover:bg-ok/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />}
                {saving ? t('common.saving') : t('settings.compaction.save')}
              </button>
              {saved && (
                <span className="inline-flex items-center gap-1.5 text-xs text-ok">
                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
                  {t('common.saved')}
                </span>
              )}
            </div>
          </SettingsSection>
          <SettingsSection
            title={t('settings.workflowHost.title')}
            description={t('settings.workflowHost.description')}
            icon={Settings2}
          >
            <WorkflowPolicySection />
          </SettingsSection>
        </div>
      </SettingsPage>
      <SettingsPage id="mcp" active={page} mounted={visited.has('mcp')}>
        <div>
          <SettingsError message={errors['mcp'] ?? overviewError} />
          <SettingsSection title={t('settings.mcp.sourcesTitle')} icon={Network}>
            <div className="grid gap-x-6 gap-y-3 text-xs sm:grid-cols-2">
              <RuntimeField
                label={t('settings.mcp.globalConfig')}
                value={overview?.mcp.globalPath ?? t('common.loading')}
                mono
              />
              <RuntimeField
                label={t('settings.mcp.projectConfig')}
                value={projectConfigLabel}
                mono
              />
              <RuntimeField label={t('settings.mcp.globalSource')} value={globalMcpSource} />
              <RuntimeField label={t('settings.mcp.projectSource')} value={projectMcpSource} />
              <RuntimeField
                label={t('settings.mcp.globalServers')}
                value={overview ? String(overview.mcp.globalServers) : t('common.loading')}
              />
              <RuntimeField
                label={t('settings.mcp.projectServers')}
                value={overview ? String(overview.mcp.projectServers) : t('common.loading')}
              />
              <RuntimeField
                label={t('settings.mcp.recommendationLabel')}
                value={t('settings.mcp.recommendation')}
                wide
              />
            </div>
            <div className="mt-4">
              <button
                type="button"
                onClick={() => void reloadMcp()}
                disabled={mcpReloading}
                className="inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface-3 px-3 text-xs text-fg-primary hover:bg-hover-bg disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${mcpReloading ? 'animate-spin' : ''}`}
                  strokeWidth={1.8}
                />
                {t('settings.mcp.reload')}
              </button>
              <button
                type="button"
                className="ml-3 text-xs text-fg-secondary underline underline-offset-4"
                onClick={() => {
                  setTechnicalDetailsOpen(true);
                  onNavigate('diagnostics');
                  requestAnimationFrame(() => {
                    document.getElementById('settings-config-details-summary')?.focus();
                    document
                      .getElementById('settings-config-details')
                      ?.scrollIntoView({ block: 'start' });
                  });
                }}
              >
                {t('settings.mcp.openMigration')}
              </button>
            </div>
          </SettingsSection>
        </div>
      </SettingsPage>
      <SettingsPage id="skills" active={page} mounted={visited.has('skills')}>
        <div>
          <SettingsError message={errors['skills'] ?? overviewError} />
          <SettingsSection title={t('settings.skills.locationsTitle')} icon={FileArchive}>
            <div className="grid gap-x-6 gap-y-4 text-xs sm:grid-cols-2">
              {(
                [
                  [
                    'user',
                    'settings.skills.userDir',
                    overview?.skills.userSkillsDir ?? t('common.loading'),
                  ],
                  ['project', 'settings.skills.projectDir', projectSkillDir],
                ] as const
              ).map(([target, labelKey, dir]) => {
                const unavailable = target === 'project' && !currentProjectPath;
                return (
                  <div key={target}>
                    <RuntimeField label={t(labelKey)} value={dir} mono />
                    <div className="mt-2 flex flex-wrap gap-2">
                      <SkillInstallButton
                        label={t('settings.skills.openFolder')}
                        busy={false}
                        icon={FolderOpen}
                        disabled={unavailable}
                        title={unavailable ? t('settings.skills.projectUnavailable') : undefined}
                        onClick={() => void openSkillDirectory(target)}
                      />
                      <SkillInstallButton
                        label={t('settings.skills.installFolder')}
                        busy={installing === `${target}-directory`}
                        icon={FolderInput}
                        disabled={unavailable}
                        title={unavailable ? t('settings.skills.projectUnavailable') : undefined}
                        onClick={() => void installSkill(target, 'directory')}
                      />
                      <SkillInstallButton
                        label={t('settings.skills.installZip')}
                        busy={installing === `${target}-archive`}
                        icon={Upload}
                        disabled={unavailable}
                        title={unavailable ? t('settings.skills.projectUnavailable') : undefined}
                        onClick={() => void installSkill(target, 'archive')}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-fg-secondary">{t('settings.skills.copyHint')}</p>
          </SettingsSection>
        </div>
      </SettingsPage>
      <SettingsPage id="diagnostics" active={page} mounted={diagnosticsVisited}>
        <div>
          <SettingsError message={errors['diagnostics'] ?? overviewError} />
          <DiagnosticsPanel />
          <ExtensionHealth />
          <SettingsSection
            title={t('settings.integrationHealth.title')}
            description={t('settings.integrationHealth.description')}
            icon={Network}
          >
            <div className="mb-3 flex items-center gap-2 text-xs">
              {runtimeConnection.integrations?.state === 'healthy' ? (
                <CheckCircle2 className="h-4 w-4 text-ok" strokeWidth={1.8} aria-hidden />
              ) : runtimeConnection.integrations?.state === 'degraded' ? (
                <AlertTriangle className="h-4 w-4 text-warn" strokeWidth={1.8} aria-hidden />
              ) : (
                <Loader2 className="h-4 w-4 text-fg-muted" strokeWidth={1.8} aria-hidden />
              )}
              <span className="font-medium text-fg-primary">
                {runtimeConnection.integrations
                  ? t(
                      `settings.integrationHealth.${runtimeConnection.integrations.state}` as MessageKey,
                    )
                  : t('settings.integrationHealth.unavailable')}
              </span>
            </div>
            {runtimeConnection.integrations ? (
              <div className="space-y-2">
                {runtimeConnection.integrations.domains.map((domain) => (
                  <div
                    key={domain.domain}
                    className="rounded-lg border border-border-default bg-surface px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-xs font-semibold uppercase text-fg-primary">
                        {domain.domain}
                      </span>
                      <span
                        className={[
                          'text-[11px]',
                          domain.diagnostic ? 'text-warn' : 'text-ok',
                        ].join(' ')}
                      >
                        {domain.diagnostic
                          ? t('settings.integrationHealth.degraded')
                          : t('settings.integrationHealth.healthy')}
                      </span>
                    </div>
                    <div className="mt-1 break-all font-mono text-[11px] text-fg-muted">
                      {domain.path}
                    </div>
                    <div className="mt-1 text-[11px] text-fg-muted">
                      {t('settings.integrationHealth.source', {
                        source: domain.source ?? 'default',
                      })}
                      {' · '}
                      {domain.watching
                        ? t('settings.integrationHealth.watching')
                        : t('settings.integrationHealth.notWatching')}
                    </div>
                    <div className="mt-1 text-[11px] text-fg-muted">
                      {t('settings.integrationHealth.revision', {
                        revision: String(domain.revision ?? 0),
                      })}
                      {' · '}
                      {domain.lastReloadAt
                        ? t('settings.integrationHealth.lastReload', {
                            time: new Date(domain.lastReloadAt).toLocaleString(effectiveLocale),
                          })
                        : t('settings.integrationHealth.neverReloaded')}
                    </div>
                    {domain.diagnostic && (
                      <div className="mt-2 rounded-md border border-warn/30 bg-warn/8 px-2 py-1.5 text-[11px] leading-5 text-warn">
                        {domain.diagnostic.message}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs leading-5 text-fg-muted">
                {t('settings.integrationHealth.pending')}
              </p>
            )}
          </SettingsSection>
          <details
            id="settings-config-details"
            className="settings-technical-details"
            open={technicalDetailsOpen}
            onToggle={(event) => setTechnicalDetailsOpen(event.currentTarget.open)}
          >
            <summary id="settings-config-details-summary">
              {t('settings.nav.technicalDetails')}
            </summary>
            <SettingsSection
              title={t('settings.configApplication.title')}
              description={t('settings.configApplication.description')}
              icon={Settings2}
            >
              {overview?.application ? (
                <details className="text-xs text-fg-secondary">
                  <summary>{t('settings.configApplication.details')}</summary>
                  {(['immediate', 'next_run', 'extension_reload', 'restart'] as const).map(
                    (timing) => (
                      <p key={timing} className="mt-2">
                        {t(`settings.configApplication.${timing}`)}:{' '}
                        {Object.entries(overview.application!)
                          .filter(([, value]) => value === timing)
                          .map(([key]) => key)
                          .join(', ') || '—'}
                      </p>
                    ),
                  )}
                </details>
              ) : (
                <p className="text-xs text-fg-muted">{t('settings.configApplication.unknown')}</p>
              )}
            </SettingsSection>
            <SettingsSection
              title={t('settings.kodaxConfig.title')}
              description={t('settings.kodaxConfig.description')}
              icon={Database}
            >
              <div className="grid gap-x-6 gap-y-3 text-xs sm:grid-cols-2">
                <RuntimeField
                  label={t('settings.kodaxConfig.configPath')}
                  value={overview?.configPath ?? t('common.loading')}
                  mono
                  wide
                />
                <RuntimeField
                  label={t('settings.kodaxConfig.configExists')}
                  value={
                    overview
                      ? overview.configExists
                        ? t('settings.runtime.yes')
                        : t('settings.runtime.no')
                      : t('common.loading')
                  }
                />
                <RuntimeField
                  label={t('settings.kodaxConfig.scope')}
                  value={t('settings.kodaxConfig.sharedScope')}
                  wide
                />
              </div>
              {loading && !overview && (
                <div className="mt-3 inline-flex items-center gap-2 text-xs text-fg-muted">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
                  {t('common.loading')}
                </div>
              )}
              {overview && overview.errors.length > 0 && (
                <div className="mt-3 space-y-1 border-t border-border-default pt-3">
                  {overview.errors.map((item) => (
                    <div key={`${item.path}-${item.error}`} className="text-xs leading-5 text-warn">
                      <span className="font-mono">{item.path}</span>: {item.error}
                    </div>
                  ))}
                </div>
              )}
              {migrationNeeded && migrationPlan && (
                <div className="mt-4 rounded-lg border border-warn/40 bg-warn/10 p-3">
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-warn"
                      strokeWidth={1.8}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium text-fg-primary">
                        {t('settings.integrationMigration.title')}
                      </div>
                      <p className="mt-1 text-[11px] leading-5 text-fg-muted">
                        {t('settings.integrationMigration.description')}
                      </p>
                      <div className="mt-2 space-y-1 text-[11px] leading-5 text-fg-secondary">
                        <div>
                          {t('settings.integrationMigration.previewMcp', {
                            count: migrationPlan.mcp.entries,
                            path: migrationPlan.mcp.destination,
                          })}
                        </div>
                        <div>
                          {t('settings.integrationMigration.previewExtensions', {
                            count: migrationPlan.extensions.entries,
                            path: migrationPlan.extensions.destination,
                          })}
                        </div>
                      </div>
                      {migrationPlan.warnings.length > 0 && (
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-5 text-warn">
                          {migrationPlan.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      )}
                      <button
                        type="button"
                        onClick={() => void applyIntegrationMigration()}
                        disabled={migrationApplying}
                        className="mt-3 inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-warn/50 bg-warn/15 px-3 text-xs font-medium text-warn hover:bg-warn/25 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {migrationApplying && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
                        )}
                        {migrationApplying
                          ? t('settings.integrationMigration.applying')
                          : t('settings.integrationMigration.apply')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </SettingsSection>
          </details>
        </div>
      </SettingsPage>
    </>
  );
}

function SandboxReadinessSection(): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const status = useSandboxSetupStore((s) => s.status);
  const busy = useSandboxSetupStore((s) => s.busy);
  const requestError = useSandboxSetupStore((s) => s.error);
  const load = useSandboxSetupStore((s) => s.load);
  const refresh = useSandboxSetupStore((s) => s.refresh);
  const runSetup = useSandboxSetupStore((s) => s.setup);
  const error =
    requestError === 'load'
      ? t('settings.sandbox.loadFailed')
      : requestError === 'refresh'
        ? t('settings.sandbox.refreshFailed')
        : null;

  useEffect(() => {
    void load();
  }, [load]);

  async function setup(): Promise<void> {
    if (busy !== null || !status?.setup.canSetup) return;
    const confirmed = await requestConfirm({
      title: t('settings.sandbox.confirmTitle'),
      message: t('settings.sandbox.confirmMessage'),
      confirmLabel: t('settings.sandbox.confirm'),
    });
    if (confirmed) await runSetup();
  }

  const readiness = status?.readiness ?? 'checking';
  const statusKey = `settings.sandbox.status.${readiness}` as MessageKey;
  const statusTone =
    readiness === 'ready'
      ? 'border-ok/35 bg-ok/10 text-ok'
      : readiness === 'setup-required'
        ? 'border-warn/35 bg-warn/10 text-warn'
        : readiness === 'unavailable'
          ? 'border-danger/35 bg-danger/10 text-danger'
          : 'border-border-default bg-surface-3 text-fg-muted';
  const StatusIcon =
    readiness === 'ready' ? CheckCircle2 : readiness === 'checking' ? Loader2 : AlertTriangle;

  return (
    <SettingsSection
      title={t('settings.sandbox.title')}
      description={t('settings.sandbox.description')}
      icon={ShieldCheck}
    >
      <div className="flex flex-wrap items-start justify-between gap-3" aria-busy={busy !== null}>
        <div className="min-w-0">
          <span
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${statusTone}`}
          >
            <StatusIcon
              className={`h-3.5 w-3.5 ${readiness === 'checking' ? 'animate-spin' : ''}`}
              strokeWidth={1.8}
              aria-hidden
            />
            {t(statusKey)}
          </span>
          {status && (
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-fg-muted">
              <span>{t('settings.sandbox.asrtVersion', { version: status.asrtVersion })}</span>
              <span>{t('settings.sandbox.backend', { backend: status.backend })}</span>
              <span>{t('settings.sandbox.platform', { platform: status.platform })}</span>
              <span>
                {t('settings.sandbox.checkedAt', {
                  time: new Date(status.checkedAt).toLocaleString(effectiveLocale),
                })}
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="sandbox-refresh"
            onClick={() => void refresh()}
            disabled={busy !== null}
            className="inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface-3 px-3 text-xs text-fg-primary hover:bg-hover-bg disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy === 'refresh' || busy === 'load' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} aria-hidden />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
            )}
            {busy === 'refresh' ? t('settings.sandbox.refreshing') : t('settings.sandbox.refresh')}
          </button>
          {status?.setup.canSetup && (
            <button
              type="button"
              data-testid="sandbox-setup"
              onClick={() => void setup()}
              disabled={busy !== null}
              className="inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-warn/50 bg-warn/12 px-3 text-xs font-medium text-warn hover:bg-warn/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy === 'setup' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} aria-hidden />
              ) : (
                <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
              )}
              {busy === 'setup' ? t('settings.sandbox.settingUp') : t('settings.sandbox.setup')}
            </button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      )}

      {busy !== 'setup' &&
        (requestError === 'setup' ||
          (status?.lastOperation?.kind === 'setup' &&
            status.readiness !== 'ready' &&
            (status.lastOperation.reason ?? status.lastOperation.message))) && (
          <div
            data-testid="sandbox-last-setup"
            className="mt-3 rounded-lg border border-danger/35 bg-danger/10 px-3 py-2 text-xs text-danger"
          >
            {t('settings.sandbox.lastSetup', {
              message: sandboxSetupFailureText(t, status, requestError),
            })}
          </div>
        )}

      {status?.setup.canSetup && (
        <div className="mt-3 rounded-lg border border-warn/35 bg-warn/8 px-3 py-2 text-[11px] leading-5 text-fg-secondary">
          {t('settings.sandbox.setupNotice')}
        </div>
      )}

      {status && status.diagnostics.length > 0 && (
        <div className="mt-3 rounded-lg border border-border-default bg-surface px-3 py-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
            {t('settings.sandbox.diagnostics')}
          </div>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] leading-5 text-fg-secondary">
            {status.diagnostics.map((diagnostic, index) => (
              <li key={`${diagnostic}-${index}`}>{diagnostic}</li>
            ))}
          </ul>
          {status.diagnosticCount > status.diagnostics.length && (
            <div className="mt-1 text-[11px] text-fg-muted">
              {t('settings.sandbox.moreDiagnostics', {
                count: status.diagnosticCount - status.diagnostics.length,
              })}
            </div>
          )}
        </div>
      )}

      {status && status.guidance.length > 0 && (
        <div className="mt-3 rounded-lg border border-info/25 bg-info/7 px-3 py-2.5">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-fg-muted">
            {t('settings.sandbox.guidance')}
          </div>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] leading-5 text-fg-secondary">
            {status.guidance.map((line, index) => (
              <li key={`${line}-${index}`}>{line}</li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-3 text-[11px] leading-5 text-fg-muted">{t('settings.sandbox.boundary')}</p>
    </SettingsSection>
  );
}

interface ExternalAgentEditorState {
  readonly agentId?: string;
  readonly displayName: string;
  readonly description: string;
  readonly skillsText: string;
  readonly enabled: boolean;
  readonly inputRequired: boolean;
}

function ExternalAgentsSection({
  projectRoot,
}: {
  readonly projectRoot?: string;
}): JSX.Element | null {
  const { t } = useI18n();
  const currentSessionId = useAppStore((s) => s.currentSessionId);
  const [status, setStatus] = useState<{
    sdkVersion: string;
    enabled: boolean;
    referenceExecutor: boolean;
    adapters: { a2a: boolean; mcpTasks: boolean; governedHttp: boolean };
    registrationCount: number;
    taskCount: number;
    error?: string;
  } | null>(null);
  const [registrations, setRegistrations] = useState<ExternalAgentRegistrationSummaryT[]>([]);
  const [dispatchable, setDispatchable] = useState<DispatchableAgentListingT[]>([]);
  const [preflightByAgent, setPreflightByAgent] = useState<
    Record<string, { ok: boolean; reasons: string[] }>
  >({});
  const [editor, setEditor] = useState<ExternalAgentEditorState | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshId = useRef(0);
  const editorContainerRef = useRef<HTMLDivElement | null>(null);
  const editorTargetKey = editor ? (editor.agentId ?? '__create__') : null;
  const [dispatchFailed, setDispatchFailed] = useState(false);

  useEffect(() => {
    if (!editorTargetKey) return;
    editorContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [editorTargetKey]);
  const refreshExternalAgents = useCallback(async (): Promise<void> => {
    if (!window.kodaxSpace) return;
    setError(null);
    const request = ++refreshId.current;
    setDispatchFailed(false);
    setPreflightByAgent({});
    setDispatchable([]);
    setRegistrations([]);
    const [statusResult, registrationResult, dispatchableResult] = await Promise.all([
      window.kodaxSpace.invoke('agent.external.status', {}),
      readCatalog('agent.external.registration.list', {
        ...(currentSessionId ? { sessionId: currentSessionId } : {}),
      }),
      readCatalog('agent.external.dispatchable.list', {
        ...(currentSessionId ? { sessionId: currentSessionId } : {}),
        ...(projectRoot ? { projectRoot } : {}),
        readOnly: true,
      }),
    ]);
    if (request !== refreshId.current) return;
    if (!statusResult.ok) {
      setError(statusResult.error.message);
      return;
    }
    setStatus(statusResult.data);
    if (!statusResult.data.enabled) return;
    if (!registrationResult.ok) {
      setError(registrationResult.error.message);
      return;
    }
    setRegistrations(registrationResult.data.registrations);
    if (dispatchableResult.ok) setDispatchable(dispatchableResult.data.agents);
    else setDispatchFailed(true);
  }, [currentSessionId, projectRoot]);

  useEffect(() => {
    void refreshExternalAgents();
  }, [refreshExternalAgents]);

  function beginCreate(): void {
    setEditor({
      displayName: t('settings.externalAgents.referenceName'),
      description: t('settings.externalAgents.referenceDescription'),
      skillsText: 'general, conformance',
      enabled: true,
      inputRequired: false,
    });
  }

  function beginEdit(registration: ExternalAgentRegistrationSummaryT): void {
    setEditor({
      agentId: registration.agentId,
      displayName: registration.displayName,
      description: registration.description ?? '',
      skillsText: registration.skills.join(', '),
      enabled: registration.enabled,
      inputRequired: registration.inputRequired,
    });
  }

  async function saveEditor(): Promise<void> {
    if (!window.kodaxSpace || !editor) return;
    const action = editor.agentId ?? 'create';
    setBusyAction(action);
    setError(null);
    try {
      const skills = [
        ...new Set(
          editor.skillsText
            .split(',')
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      ];
      const result = await window.kodaxSpace.invoke('agent.external.reference.upsert', {
        ...(editor.agentId ? { agentId: editor.agentId } : {}),
        displayName: editor.displayName.trim(),
        ...(editor.description.trim() ? { description: editor.description.trim() } : {}),
        enabled: editor.enabled,
        skills,
        inputRequired: editor.inputRequired,
      });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setEditor(null);
      pushToast(
        t(editor.agentId ? 'settings.externalAgents.updated' : 'settings.externalAgents.added'),
        'success',
        1800,
      );
      await refreshExternalAgents();
    } finally {
      setBusyAction(null);
    }
  }

  async function toggleRegistration(
    registration: ExternalAgentRegistrationSummaryT,
  ): Promise<void> {
    setEditor((prev) => (prev && prev.agentId === registration.agentId ? null : prev));
    if (!window.kodaxSpace) return;
    setBusyAction(registration.agentId);
    const result = await window.kodaxSpace.invoke('agent.external.reference.upsert', {
      agentId: registration.agentId,
      displayName: registration.displayName,
      ...(registration.description ? { description: registration.description } : {}),
      enabled: !registration.enabled,
      skills: registration.skills,
      inputRequired: registration.inputRequired,
    });
    setBusyAction(null);
    if (!result.ok) setError(result.error.message);
    else await refreshExternalAgents();
  }

  async function removeRegistration(
    registration: ExternalAgentRegistrationSummaryT,
  ): Promise<void> {
    if (!window.kodaxSpace) return;
    const confirmed = await requestConfirm({
      message: t('settings.externalAgents.removeConfirm', { name: registration.displayName }),
      confirmLabel: t('settings.externalAgents.remove'),
      danger: true,
    });
    if (!confirmed) return;
    setBusyAction(registration.agentId);
    const result = await window.kodaxSpace.invoke('agent.external.registration.remove', {
      agentId: registration.agentId,
    });
    setBusyAction(null);
    if (!result.ok) setError(result.error.message);
    else await refreshExternalAgents();
  }

  async function preflightRegistration(
    registration: ExternalAgentRegistrationSummaryT,
  ): Promise<boolean> {
    if (!window.kodaxSpace) return false;
    setBusyAction(`preflight:${registration.agentId}`);
    const result = await window.kodaxSpace.invoke('agent.external.preflight', {
      agentId: registration.agentId,
      ...(currentSessionId ? { sessionId: currentSessionId } : {}),
      ...(projectRoot ? { projectRoot } : {}),
      readOnly: true,
      expectedConfigurationRevision: registration.configurationRevision,
    });
    setBusyAction(null);
    if (!result.ok) {
      setError(result.error.message);
      return false;
    }
    setPreflightByAgent((current) => ({
      ...current,
      [registration.agentId]: { ok: result.data.ok, reasons: result.data.reasons },
    }));
    return result.data.ok;
  }

  async function runConformance(registration: ExternalAgentRegistrationSummaryT): Promise<void> {
    if (!window.kodaxSpace) return;
    if (!currentSessionId) {
      setError(t('settings.externalAgents.selectSessionBeforeTest'));
      return;
    }
    if (!(await preflightRegistration(registration))) return;
    setBusyAction(`test:${registration.agentId}`);
    const result = await window.kodaxSpace.invoke('agent.external.task.start', {
      sessionId: currentSessionId,
      agentId: registration.agentId,
      objective: t('settings.externalAgents.testObjective'),
      readOnly: true,
      expectedConfigurationRevision: registration.configurationRevision,
    });
    setBusyAction(null);
    if (!result.ok) {
      setError(result.error.message);
      return;
    }
    pushToast(
      result.data.state === 'input-required'
        ? t('settings.externalAgents.testNeedsInput')
        : t('settings.externalAgents.testStarted'),
      'success',
      2200,
    );
    await refreshExternalAgents();
  }

  if (status && !status.enabled) return null;

  return (
    <SettingsSection title={t('settings.externalAgents.registrationsTitle')} icon={Bot}>
      <div className="grid gap-x-6 gap-y-3 text-xs sm:grid-cols-2">
        <RuntimeField
          label={t('settings.externalAgents.sdk')}
          value={status?.sdkVersion ?? t('common.loading')}
          mono
        />
        <RuntimeField
          label={t('settings.externalAgents.plane')}
          value={status ? t('settings.externalAgents.ready') : t('common.loading')}
        />
        <RuntimeField
          label={t('settings.externalAgents.catalog')}
          value={String(status?.registrationCount ?? registrations.length)}
        />
        <RuntimeField
          label={t('settings.externalAgents.tasks')}
          value={String(status?.taskCount ?? 0)}
        />
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" data-testid="external-agent-adapter-gates">
        <ExternalAgentGate label="Reference" enabled={status?.referenceExecutor === true} />
        <ExternalAgentGate label="A2A" enabled={status?.adapters.a2a === true} />
        <ExternalAgentGate label="MCP Tasks" enabled={status?.adapters.mcpTasks === true} />
        <ExternalAgentGate label="Governed HTTP" enabled={status?.adapters.governedHttp === true} />
      </div>

      <div className="mt-3 rounded-lg border border-info/30 bg-info/8 px-3 py-2 text-[11px] leading-5 text-fg-secondary">
        {t('settings.externalAgents.boundary')}
      </div>
      {dispatchFailed && (
        <div role="alert" className="mt-3 text-xs text-warn">
          {t('catalog.dispatchFailed')}
        </div>
      )}
      {(error ?? status?.error) && (
        <div className="mt-3 text-xs leading-5 text-danger">{error ?? status?.error}</div>
      )}

      <div className="mt-3 space-y-2" data-testid="external-agent-registration-list">
        {registrations.length === 0 && !editor && !error && !dispatchFailed && !!status ? (
          <div className="rounded-lg border border-dashed border-border-default px-3 py-4 text-center text-xs text-fg-muted">
            {t('settings.externalAgents.empty')}
          </div>
        ) : (
          registrations.map((registration) => {
            const live = dispatchable.find(
              (entry) => entry.descriptor.agentId === registration.agentId,
            );
            const preflight = preflightByAgent[registration.agentId];
            const busy = busyAction?.includes(registration.agentId) === true;
            const isEditingCard = editor?.agentId === registration.agentId;
            return (
              <Fragment key={registration.agentId}>
                <article
                  className={[
                    'rounded-lg border bg-surface px-3 py-2.5',
                    isEditingCard
                      ? 'border-info/60 shadow-[0_0_0_1px_rgb(var(--info)/0.2)]'
                      : 'border-border-default',
                  ].join(' ')}
                  data-testid="external-agent-registration-card"
                  data-agent-editing={isEditingCard ? 'true' : undefined}
                >
                  <div className="flex items-start gap-3">
                    <Bot className="mt-0.5 h-4 w-4 shrink-0 text-info" strokeWidth={1.8} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-fg-primary">
                        <span>{registration.displayName}</span>
                        <span className="rounded border border-border-default px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                          {registration.adapterKind}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] ${registration.enabled ? 'bg-ok/12 text-ok' : 'bg-surface-3 text-fg-muted'}`}
                        >
                          {registration.enabled
                            ? t('settings.externalAgents.enabled')
                            : t('settings.externalAgents.disabled')}
                        </span>
                        {live && (
                          <span className="rounded bg-info/10 px-1.5 py-0.5 text-[10px] text-info">
                            {externalDispatchabilityLabel(live.dispatchability.status, t)}
                          </span>
                        )}
                      </div>
                      {live && live.dispatchability.reasons.length > 0 && (
                        <div
                          className="mt-1 text-[11px] leading-4 text-warning"
                          data-testid="external-agent-dispatch-reasons"
                        >
                          {live.dispatchability.reasons.join('; ')}
                        </div>
                      )}
                      {registration.description && (
                        <p className="mt-1 text-[11px] leading-4 text-fg-secondary">
                          {registration.description}
                        </p>
                      )}
                      <div className="mt-1 break-all font-mono text-[10px] text-fg-muted">
                        {registration.agentId}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {registration.skills.map((skill) => (
                          <span
                            key={skill}
                            className="rounded border border-border-default bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-muted"
                          >
                            {skill}
                          </span>
                        ))}
                        <span className="rounded border border-border-default bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-muted">
                          {registration.inputRequired
                            ? t('settings.externalAgents.inputRequired')
                            : t('settings.externalAgents.noInputRequired')}
                        </span>
                        <span className="rounded border border-border-default bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-muted">
                          {t('settings.externalAgents.noNetwork')}
                        </span>
                        <span className="rounded border border-border-default bg-surface-2 px-1.5 py-0.5 text-[10px] text-fg-muted">
                          {t('settings.externalAgents.noWorkspaceWrite')}
                        </span>
                      </div>
                      {preflight && (
                        <div
                          className={`mt-2 rounded px-2 py-1 text-[10px] ${preflight.ok ? 'bg-ok/10 text-ok' : 'bg-danger/10 text-danger'}`}
                          role="status"
                        >
                          {preflight.ok
                            ? t('settings.externalAgents.preflightPassed')
                            : t('settings.externalAgents.preflightFailed', {
                                reason:
                                  preflight.reasons.join('; ') ||
                                  t('settings.externalAgents.unavailable'),
                              })}
                        </div>
                      )}
                    </div>
                    {registration.adapterKind === 'reference' && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <ExternalAgentIconButton
                          icon={Pencil}
                          label={t('settings.externalAgents.edit')}
                          disabled={busy}
                          onClick={() => beginEdit(registration)}
                        />
                        <ExternalAgentIconButton
                          icon={registration.enabled ? X : CheckCircle2}
                          label={
                            registration.enabled
                              ? t('settings.externalAgents.disable')
                              : t('settings.externalAgents.enable')
                          }
                          disabled={busy}
                          onClick={() => void toggleRegistration(registration)}
                        />
                        <ExternalAgentIconButton
                          icon={Trash2}
                          label={t('settings.externalAgents.remove')}
                          disabled={busy}
                          danger
                          onClick={() => void removeRegistration(registration)}
                        />
                      </div>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 border-t border-border-default/60 pt-2">
                    <button
                      type="button"
                      disabled={busy || !registration.enabled}
                      onClick={() => void preflightRegistration(registration)}
                      className="inline-flex min-h-7 items-center gap-1.5 rounded border border-border-default bg-surface-2 px-2 text-[11px] text-fg-secondary hover:text-fg-primary disabled:opacity-50"
                    >
                      <ShieldCheck className="h-3 w-3" /> {t('settings.externalAgents.preflight')}
                    </button>
                    <button
                      type="button"
                      disabled={busy || !registration.enabled || !currentSessionId}
                      title={
                        !currentSessionId
                          ? t('settings.externalAgents.selectSessionBeforeTest')
                          : undefined
                      }
                      onClick={() => void runConformance(registration)}
                      className="inline-flex min-h-7 items-center gap-1.5 rounded border border-info/40 bg-info/10 px-2 text-[11px] text-info hover:bg-info/20 disabled:opacity-50"
                      data-testid="external-agent-test-button"
                    >
                      {busyAction === `test:${registration.agentId}` ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Play className="h-3 w-3" />
                      )}{' '}
                      {t('settings.externalAgents.runTest')}
                    </button>
                  </div>
                </article>
                {isEditingCard && editor && (
                  <div ref={editorContainerRef} data-testid="external-agent-inline-editor">
                    <ExternalAgentEditor
                      value={editor}
                      busy={busyAction !== null}
                      onChange={setEditor}
                      onCancel={() => setEditor(null)}
                      onSave={() => void saveEditor()}
                    />
                  </div>
                )}
              </Fragment>
            );
          })
        )}
      </div>

      {editor &&
        (!editor.agentId || !registrations.some((item) => item.agentId === editor.agentId)) && (
          <div ref={editorContainerRef} data-testid="external-agent-bottom-editor">
            <ExternalAgentEditor
              value={editor}
              busy={busyAction !== null}
              onChange={setEditor}
              onCancel={() => setEditor(null)}
              onSave={() => void saveEditor()}
            />
          </div>
        )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={beginCreate}
          disabled={busyAction !== null || editor !== null || status === null}
          className="inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-info/45 bg-info/10 px-3 text-xs font-medium text-info hover:bg-info/20 disabled:opacity-50"
          data-testid="external-agent-add-button"
        >
          <Plus className="h-3.5 w-3.5" strokeWidth={1.8} />{' '}
          {t('settings.externalAgents.addReference')}
        </button>
        <button
          type="button"
          onClick={() => void refreshExternalAgents()}
          disabled={busyAction !== null}
          className="inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface-3 px-3 text-xs text-fg-primary hover:bg-hover-bg disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${busyAction === 'refresh' ? 'animate-spin' : ''}`}
            strokeWidth={1.8}
          />{' '}
          {t('common.refresh')}
        </button>
      </div>
    </SettingsSection>
  );
}

function ExternalAgentGate({
  label,
  enabled,
}: {
  readonly label: string;
  readonly enabled: boolean;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <span
      className={`rounded-full border px-2 py-1 text-[10px] ${enabled ? 'border-ok/35 bg-ok/10 text-ok' : 'border-border-default bg-surface-2 text-fg-muted'}`}
    >
      {label} ·{' '}
      {enabled ? t('settings.externalAgents.available') : t('settings.externalAgents.hidden')}
    </span>
  );
}

function ExternalAgentEditor({
  value,
  busy,
  onChange,
  onCancel,
  onSave,
}: {
  readonly value: ExternalAgentEditorState;
  readonly busy: boolean;
  readonly onChange: (value: ExternalAgentEditorState) => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
}): JSX.Element {
  const { t } = useI18n();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || busy) return;
      const visibleModal = Array.from(
        document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]'),
      ).some((node) => !node.closest('[inert]') && node.getClientRects().length > 0);
      if (visibleModal) return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [busy, onCancel]);

  return (
    <div
      className="mt-3 rounded-lg border border-info/35 bg-surface-2 p-3"
      data-testid="external-agent-editor"
    >
      <div className="mb-3 text-xs font-medium text-fg-primary">
        {value.agentId
          ? t('settings.externalAgents.editTitle')
          : t('settings.externalAgents.createTitle')}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-[11px] text-fg-secondary">
          {t('settings.externalAgents.displayName')}
          <input
            value={value.displayName}
            onChange={(event) => onChange({ ...value, displayName: event.target.value })}
            className="mt-1 w-full rounded-md border border-border-default bg-surface px-2 py-1.5 text-xs text-fg-primary outline-none focus:border-info"
            data-testid="external-agent-name-input"
          />
        </label>
        <label className="text-[11px] text-fg-secondary">
          {t('settings.externalAgents.skills')}
          <input
            value={value.skillsText}
            onChange={(event) => onChange({ ...value, skillsText: event.target.value })}
            className="mt-1 w-full rounded-md border border-border-default bg-surface px-2 py-1.5 text-xs text-fg-primary outline-none focus:border-info"
            placeholder="general, review"
          />
        </label>
        <label className="text-[11px] text-fg-secondary sm:col-span-2">
          {t('settings.externalAgents.agentDescription')}
          <textarea
            value={value.description}
            onChange={(event) => onChange({ ...value, description: event.target.value })}
            rows={2}
            className="mt-1 w-full resize-y rounded-md border border-border-default bg-surface px-2 py-1.5 text-xs text-fg-primary outline-none focus:border-info"
          />
        </label>
      </div>
      <div className="mt-3 flex flex-wrap gap-4 text-[11px] text-fg-secondary">
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={value.enabled}
            onChange={(event) => onChange({ ...value, enabled: event.target.checked })}
          />{' '}
          {t('settings.externalAgents.enabled')}
        </label>
        <label className="inline-flex items-center gap-2">
          <input
            type="checkbox"
            checked={value.inputRequired}
            onChange={(event) => onChange({ ...value, inputRequired: event.target.checked })}
          />{' '}
          {t('settings.externalAgents.simulateInput')}
        </label>
      </div>
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={onSave}
          disabled={busy || !value.displayName.trim()}
          className="rounded-md bg-info px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
          data-testid="external-agent-save-button"
        >
          {t('common.save')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-md border border-border-default px-3 py-1.5 text-xs text-fg-secondary hover:text-fg-primary"
        >
          {t('common.cancel')}
        </button>
      </div>
    </div>
  );
}

function ExternalAgentIconButton({
  icon: Icon,
  label,
  disabled,
  danger = false,
  onClick,
}: {
  readonly icon: LucideIcon;
  readonly label: string;
  readonly disabled: boolean;
  readonly danger?: boolean;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-50 ${danger ? 'text-fg-muted hover:bg-danger/12 hover:text-danger' : 'text-fg-muted hover:bg-surface-3 hover:text-fg-primary'}`}
      aria-label={label}
      title={label}
    >
      <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
    </button>
  );
}

function externalDispatchabilityLabel(
  status: DispatchableAgentListingT['dispatchability']['status'],
  t: Translate,
): string {
  switch (status) {
    case 'dispatchable':
      return t('settings.externalAgents.dispatchability.dispatchable');
    case 'degraded':
      return t('settings.externalAgents.dispatchability.degraded');
    case 'busy':
      return t('settings.externalAgents.dispatchability.busy');
    case 'unavailable':
      return t('settings.externalAgents.dispatchability.unavailable');
  }
}

function parseOptionalInt(
  value: string,
  field: string,
  min: number,
  max: number,
  t: Translate,
): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(t('settings.runtime.numberError', { field, min, max }));
  }
  return parsed;
}

function mcpConfigSourceLabel(
  source: KodaxConfigOverviewT['mcp']['globalSource'],
  t: Translate,
): string {
  switch (source) {
    case 'user':
      return t('settings.mcp.source.user');
    case 'legacy-user':
      return t('settings.mcp.source.legacyUser');
    case 'default':
      return t('settings.mcp.source.default');
  }
}

function RuntimeField({
  label,
  value,
  mono = false,
  wide = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
  readonly wide?: boolean;
}): JSX.Element {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <div className="text-[11px] font-medium uppercase tracking-wide text-fg-muted">{label}</div>
      <div
        className={[
          'mt-0.5 break-words text-[11px] leading-5 text-fg-primary',
          mono ? 'font-mono' : '',
        ].join(' ')}
        title={value}
      >
        {value}
      </div>
    </div>
  );
}

function SkillInstallButton({
  label,
  icon: Icon,
  busy,
  disabled = false,
  title,
  onClick,
}: {
  readonly label: string;
  readonly icon: LucideIcon;
  readonly busy: boolean;
  readonly disabled?: boolean;
  readonly title?: string;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      title={title}
      className="inline-flex min-h-8 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface-3 px-3 text-xs text-fg-primary hover:bg-hover-bg disabled:cursor-not-allowed disabled:opacity-50"
    >
      {busy ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
      ) : (
        <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
      )}
      {label}
    </button>
  );
}

function LanguageSection(): JSX.Element {
  const { languageMode, effectiveLocale, setLanguageMode, t } = useI18n();
  const [busy, setBusy] = useState<LanguageModeT | null>(null);
  const [languageSaved, setLanguageSaved] = useState(false);
  useEffect(() => {
    if (!languageSaved) return;
    // Notify after the new locale renders, rather than using the previous handler's translation.
    pushToast(t('toast.languageSaved'), 'success', 1800);
    setLanguageSaved(false);
  }, [languageSaved, t]);
  const options: ReadonlyArray<{ readonly mode: LanguageModeT; readonly label: MessageKey }> = [
    { mode: 'system', label: 'language.followSystem' },
    { mode: 'zh-CN', label: 'language.zhCN' },
    { mode: 'en-US', label: 'language.enUS' },
  ];

  async function chooseLanguage(next: LanguageModeT): Promise<void> {
    if (next === languageMode || busy !== null) return;
    setBusy(next);
    try {
      const ok = await setSpaceLanguage(next, setLanguageMode);
      if (ok) setLanguageSaved(true);
      else pushToast(t('toast.languageSaveFailed'), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <SettingsSection
      layout="row"
      title={t('settings.language.title')}
      description={t('settings.language.description')}
      icon={Languages}
    >
      <div className="grid gap-2 sm:grid-cols-3">
        {options.map((option) => (
          <button
            key={option.mode}
            type="button"
            onClick={() => void chooseLanguage(option.mode)}
            disabled={busy !== null}
            aria-pressed={languageMode === option.mode}
            className={[
              'min-h-10 rounded-lg border px-3 text-left text-sm transition-colors',
              languageMode === option.mode
                ? 'border-info/70 bg-info/10 text-fg-primary'
                : 'border-border-default bg-surface text-fg-secondary hover:bg-hover-bg hover:text-fg-primary',
            ].join(' ')}
          >
            <span className="block font-medium">{t(option.label)}</span>
          </button>
        ))}
      </div>
      <div className="mt-2 text-xs leading-5 text-fg-muted">
        {t('language.effective', { locale: localeDisplayName(effectiveLocale) })}
      </div>
      <div className="mt-1 text-[11px] leading-5 text-fg-muted">{t('settings.language.help')}</div>
    </SettingsSection>
  );
}

function SmartPopoutToggle(): JSX.Element {
  const { t } = useI18n();
  const enabled = useAppStore((s) => s.smartPopoutEnabled);
  const setEnabled = useAppStore((s) => s.setSmartPopoutEnabled);
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-border-default bg-surface px-3 py-3">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(e) => setEnabled(e.target.checked)}
        className="mt-1 h-4 w-4 accent-ok"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-fg-primary">
          {t('settings.smartPopout.title')}
        </span>
        <span className="mt-1 block text-xs leading-5 text-fg-muted">
          {t('settings.smartPopout.description')}
        </span>
      </span>
    </label>
  );
}

function LicensePanel(): JSX.Element {
  const { t, effectiveLocale } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [status, setStatus] = useState<LicenseStatusT | null>(null);
  const [busy, setBusy] = useState<'refresh' | 'import' | 'export' | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void refresh();
  }, []);

  async function refresh(): Promise<void> {
    if (!window.kodaxSpace) return;
    setBusy((cur) => cur ?? 'refresh');
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('license.getStatus', {});
      if (result.ok) setStatus(result.data);
      else setErr(`${result.error.code}: ${result.error.message}`);
    } finally {
      setBusy(null);
    }
  }

  async function importLicense(e: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = e.currentTarget.files?.[0] ?? null;
    e.currentTarget.value = '';
    if (!file || !window.kodaxSpace) return;

    const filePath = window.kodaxSpace.getPathForFile(file);
    if (!filePath) {
      setErr(t('license.resolveFilePathError'));
      return;
    }

    setBusy('import');
    setErr(null);
    setMessage(null);
    try {
      const result = await window.kodaxSpace.invoke('license.importEntitlement', { filePath });
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      setStatus(result.data.status);
      setMessage(result.data.message);
      window.dispatchEvent(new Event('kodax-space.license-changed'));
    } finally {
      setBusy(null);
    }
  }

  async function exportRequest(): Promise<void> {
    if (!window.kodaxSpace) return;
    setBusy('export');
    setErr(null);
    setMessage(null);
    try {
      const result = await window.kodaxSpace.invoke('license.exportRequest', {
        requestedEdition: 'enterprise',
      });
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      setMessage(t('license.requestExported', { path: result.data.filePath }));
    } finally {
      setBusy(null);
    }
  }

  const statusText = status ? formatLicenseStatus(status, t) : t('common.loading');
  const statusClass = status ? licenseStatusClass(status.status) : 'text-fg-muted';

  return (
    <div className="mx-auto max-w-4xl space-y-4 p-5">
      <SettingsSection
        title={t('settings.license')}
        description={t('settings.license.description')}
        icon={ShieldCheck}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept=".kodax-license,application/json"
          className="hidden"
          onChange={(e) => void importLicense(e)}
        />

        <div className="space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className={`text-base font-semibold ${statusClass}`}>{statusText}</div>
              <div className="mt-1 text-xs text-fg-muted">
                {status?.customer
                  ? t('license.customer', { customer: status.customer })
                  : t('license.communityUse')}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy !== null}
                className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface-3 px-3 text-xs text-fg-primary hover:bg-hover-bg disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === 'import' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
                ) : (
                  <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.8} />
                )}
                {t('license.import')}
              </button>
              <button
                type="button"
                onClick={() => void exportRequest()}
                disabled={busy !== null}
                className="inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-border-default bg-surface px-3 text-xs text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                {busy === 'export' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.8} />
                ) : (
                  <KeyRound className="h-3.5 w-3.5" strokeWidth={1.8} />
                )}
                {t('license.exportRequest')}
              </button>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={busy !== null}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-default bg-surface text-fg-secondary hover:bg-hover-bg hover:text-fg-primary disabled:cursor-not-allowed disabled:opacity-50"
                title={t('license.refreshStatus')}
                aria-label={t('license.refreshStatus')}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busy === 'refresh' ? 'animate-spin' : ''}`}
                  strokeWidth={1.8}
                  aria-hidden
                />
              </button>
            </div>
          </div>

          <div className="grid gap-x-6 gap-y-2 border-t border-border-default pt-3 text-xs sm:grid-cols-2">
            <LicenseField
              label={t('license.field.edition')}
              value={status ? formatEdition(status.edition, t) : t('common.loading')}
            />
            <LicenseField
              label={t('license.field.kind')}
              value={formatLicenseKind(status?.licenseKind ?? null, t)}
            />
            <LicenseField
              label={t('license.field.expires')}
              value={
                status?.expiresAt
                  ? formatDate(status.expiresAt, effectiveLocale)
                  : t('license.none')
              }
            />
            <LicenseField
              label={t('license.field.source')}
              value={formatLicenseSource(status?.enforcementSource ?? null, t)}
            />
            <LicenseField
              label={t('license.field.features')}
              value={
                status && status.features.length > 0
                  ? status.features.join(', ')
                  : t('license.none')
              }
              wide
            />
            {status?.reason && (
              <LicenseField label={t('license.field.reason')} value={status.reason} wide />
            )}
          </div>

          {message && (
            <div className="rounded-lg border border-ok/40 bg-ok/12 px-3 py-2 text-xs text-ok">
              {message}
            </div>
          )}
          {err && (
            <div className="rounded-lg border border-danger/40 bg-danger/12 px-3 py-2 text-xs text-danger">
              {err}
            </div>
          )}
        </div>
      </SettingsSection>
    </div>
  );
}

function LicenseField({
  label,
  value,
  wide = false,
}: {
  readonly label: string;
  readonly value: string;
  readonly wide?: boolean;
}): JSX.Element {
  return (
    <div className={wide ? 'sm:col-span-2' : undefined}>
      <div className="text-[11px] font-medium uppercase tracking-wide text-fg-muted">{label}</div>
      <div className="mt-0.5 break-words font-mono text-[11px] leading-5 text-fg-primary">
        {value}
      </div>
    </div>
  );
}

function formatEdition(edition: LicenseStatusT['edition'], t: Translate): string {
  if (edition === 'community') return t('license.edition.community');
  if (edition === 'professional') return t('license.edition.professional');
  return t('license.edition.enterprise');
}

function formatLicenseKind(kind: LicenseStatusT['licenseKind'], t: Translate): string {
  if (kind === null) return t('license.none');
  if (kind === 'evaluation') return t('license.kind.evaluation');
  if (kind === 'commercial') return t('license.kind.commercial');
  if (kind === 'partner') return t('license.kind.partner');
  if (kind === 'dev') return t('license.kind.dev');
  return t('license.kind.test');
}

function formatLicenseSource(
  source: LicenseStatusT['enforcementSource'] | null,
  t: Translate,
): string {
  if (source === null || source === 'none') return t('license.source.none');
  if (source === 'build-metadata') return t('license.source.buildMetadata');
  if (source === 'signed-policy-manifest') return t('license.source.signedPolicyManifest');
  return t('license.source.devOverride');
}

function formatLicenseStatus(status: LicenseStatusT, t: Translate): string {
  if (status.status === 'licensed') return formatEdition(status.edition, t);
  if (status.status === 'community') return t('license.edition.community');
  if (status.status === 'required') return t('license.status.required');
  if (status.status === 'expired') return t('license.status.expired');
  if (status.status === 'invalid') return t('license.status.invalid');
  if (status.status === 'degraded') return t('license.status.degraded');
  return status.status;
}

function licenseStatusClass(status: LicenseStatusT['status']): string {
  if (status === 'licensed' || status === 'community') return 'text-ok';
  if (status === 'expired' || status === 'required' || status === 'degraded') return 'text-warn';
  return 'text-danger';
}

function formatDate(value: string, locale: SupportedLocaleT): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(locale);
}

function ProvidersPanel(): JSX.Element {
  const { t } = useI18n();
  const providers = useAppStore((s) => s.providers);
  const keychainBackend = useAppStore((s) => s.keychainBackend);
  const setProviders = useAppStore((s) => s.setProviders);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [providerEditor, setProviderEditor] = useState<ProviderEditorState | null>(null);
  const [loading, setLoading] = useState(false);
  const [applyingRecommended, setApplyingRecommended] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'configured'>('all');

  const builtIn = useMemo(() => providers.filter((p) => !p.isCustom), [providers]);
  const custom = useMemo(() => providers.filter((p) => p.isCustom), [providers]);
  const configuredCount = useMemo(() => providers.filter((p) => p.configured).length, [providers]);
  const defaultProvider = useMemo(() => providers.find((p) => p.isDefault), [providers]);

  const filteredBuiltIn = useMemo(() => {
    const matched = filterProviders(builtIn, query);
    return statusFilter === 'configured' ? matched.filter((p) => p.configured) : matched;
  }, [builtIn, query, statusFilter]);
  const filteredCustom = useMemo(() => {
    const matched = filterProviders(custom, query);
    return statusFilter === 'configured' ? matched.filter((p) => p.configured) : matched;
  }, [custom, query, statusFilter]);

  const recommendedFastCandidates = useMemo(() => {
    const out: Array<{ readonly providerId: string; readonly fastModel: string }> = [];
    for (const p of builtIn) {
      if (!p.configured || p.fastModel) continue;
      const models = p.models && p.models.length > 0 ? p.models : [p.defaultModel];
      if (models.length < 2) continue;
      const suggested = suggestFastModel(models, p.defaultModel);
      if (suggested) out.push({ providerId: p.id, fastModel: suggested });
    }
    return out;
  }, [builtIn]);

  async function applyAllRecommendedFastModels(): Promise<void> {
    if (!window.kodaxSpace || applyingRecommended || recommendedFastCandidates.length === 0) return;
    setApplyingRecommended(true);
    setErr(null);
    try {
      for (const item of recommendedFastCandidates) {
        const result = await window.kodaxSpace.invoke('provider.setModelTiers', {
          providerId: item.providerId,
          fastModel: item.fastModel,
        });
        if (!result.ok) {
          setErr(`${result.error.code}: ${result.error.message}`);
          break;
        }
      }
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setApplyingRecommended(false);
    }
  }

  const editingProviderId = providerEditor?.providerId ?? null;
  const editingProvider = useMemo(
    () => (editingProviderId ? (providers.find((p) => p.id === editingProviderId) ?? null) : null),
    [providers, editingProviderId],
  );
  const showingSubView = showCustomForm || editingProvider !== null;
  const providerFormContainerRef = useRef<HTMLDivElement | null>(null);
  const activeProviderFormKey = showCustomForm
    ? ADD_PROVIDER_FORM_KEY
    : editingProvider
      ? (providerEditor?.formKey ?? editingProvider.id)
      : null;

  useEffect(() => {
    if (!activeProviderFormKey) return;
    providerFormContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [activeProviderFormKey]);

  function beginEditCustom(provider: ProviderInfo): void {
    setProviderEditor(beginProviderEdit(provider.id));
    setShowCustomForm(false);
  }

  function beginAddCustom(): void {
    setProviderEditor(null);
    setShowCustomForm(true);
  }

  async function refresh(nextEditingProviderId?: string): Promise<void> {
    if (!window.kodaxSpace) return;
    setLoading(true);
    setErr(null);
    try {
      const result = await window.kodaxSpace.invoke('provider.list', undefined);
      if (!result.ok) {
        setErr(`${result.error.code}: ${result.error.message}`);
        return;
      }
      if (nextEditingProviderId) {
        setProviderEditor((current) => retargetProviderEdit(current, nextEditingProviderId));
      }
      setProviders(
        result.data.providers,
        result.data.defaultProviderId,
        result.data.keychainBackend,
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (showingSubView) {
    return (
      <div ref={providerFormContainerRef} data-testid="provider-subview" className="p-5">
        <CustomProviderForm
          key={providerEditor?.formKey ?? ADD_PROVIDER_FORM_KEY}
          provider={editingProvider ?? undefined}
          onAdded={async () => {
            setShowCustomForm(false);
            await refresh();
          }}
          onPartialAdded={async () => {
            await refresh();
          }}
          onSaved={async () => {
            setProviderEditor(null);
            await refresh();
          }}
          onPartialSaved={async (providerId) => {
            await refresh(providerId);
          }}
          onDeleted={async () => {
            setProviderEditor(null);
            setShowCustomForm(false);
            await refresh();
          }}
          onCancel={() => {
            setShowCustomForm(false);
            setProviderEditor(null);
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6 p-5">
      {/* Unified Recessed 4-Metric KPI Strip (KBot v2-settings-light.png pattern) */}
      <div className="grid divide-y divide-border-default rounded-xl border border-border-default bg-surface-2 sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x">
        <ProviderStat
          label={t('settings.providers.configured')}
          value={`${configuredCount} / ${providers.length}`}
          detail={t('settings.providers.configured.detail')}
        />
        <ProviderStat
          label={t('settings.providers.default')}
          value={defaultProvider?.displayName ?? t('settings.providers.default.none')}
          detail={defaultProvider?.defaultModel ?? t('settings.providers.default.detail')}
        />
        <ProviderStat
          label={t('settings.providers.custom')}
          value={String(custom.length)}
          detail={t('settings.providers.custom.detail')}
        />
        <ProviderStat
          label={t('settings.providers.keyStorage')}
          value={
            keychainBackend === 'file'
              ? t('settings.providers.keyStorage.file')
              : keychainBackend === 'unknown'
                ? t('provider.keySource.unknown')
                : keychainBackend === 'memory'
                  ? t('settings.providers.keyStorage.memory')
                  : t('settings.providers.keyStorage.keychain')
          }
          detail={
            keychainBackend === 'file'
              ? t('settings.providers.keyStorage.fileDetail')
              : keychainBackend === 'unknown'
                ? t('settings.providers.keyStorage.unknownDetail')
                : keychainBackend === 'memory'
                  ? t('settings.providers.keyStorage.memoryDetail')
                  : t('settings.providers.keyStorage.keychainDetail')
          }
        />
      </div>

      {/* Calm Search, Filter & Refresh Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-fg-muted"
            strokeWidth={1.8}
            aria-hidden
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="h-9 w-full rounded-lg border border-border-strong bg-surface-2 pl-9 pr-3 text-xs text-fg-primary outline-none placeholder:text-fg-muted focus-visible:border-info focus-visible:ring-2 focus-visible:ring-info/30"
            placeholder={t('settings.providers.search.placeholder')}
            aria-label={t('settings.providers.search.aria')}
          />
        </label>
        <div
          role="group"
          aria-label={t('settings.providers.search.aria')}
          className="inline-flex h-9 items-center rounded-lg border border-border-default bg-surface-2 p-1"
        >
          <button
            type="button"
            aria-pressed={statusFilter === 'all'}
            onClick={() => setStatusFilter('all')}
            className={[
              'h-7 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info',
              statusFilter === 'all'
                ? 'bg-surface text-fg-primary shadow-sm'
                : 'text-fg-secondary hover:text-fg-primary',
            ].join(' ')}
          >
            {t('provider.filter.all')}
          </button>
          <button
            type="button"
            aria-pressed={statusFilter === 'configured'}
            onClick={() => setStatusFilter('configured')}
            className={[
              'h-7 rounded-md px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info',
              statusFilter === 'configured'
                ? 'bg-surface text-fg-primary shadow-sm'
                : 'text-fg-secondary hover:text-fg-primary',
            ].join(' ')}
          >
            {t('provider.filter.configured')}
          </button>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? 'animate-spin motion-reduce:animate-none' : ''}`}
            strokeWidth={1.8}
            aria-hidden
          />
          {t('common.refresh')}
        </button>
      </div>

      {err && (
        <div
          role="alert"
          className="rounded-lg border border-danger/40 bg-surface-2 px-3 py-2 text-xs text-fg-primary"
        >
          {err}
        </div>
      )}

      {/* Built-in Providers Accordion List */}
      <ProviderGroup
        title={t('settings.providers.builtInGroup.title')}
        description={t('settings.providers.builtInGroup.description')}
        providers={filteredBuiltIn}
        empty={
          query.trim() || statusFilter === 'configured'
            ? t('settings.providers.builtInGroup.emptySearch')
            : t('settings.providers.builtInGroup.empty')
        }
        onChanged={refresh}
        onEditCustom={beginEditCustom}
        externallyEditingId={editingProviderId}
        headerAction={
          recommendedFastCandidates.length > 0 ? (
            <button
              type="button"
              disabled={applyingRecommended || loading}
              onClick={() => void applyAllRecommendedFastModels()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info disabled:cursor-not-allowed disabled:opacity-50"
            >
              {applyingRecommended
                ? t('provider.tierModels.applyingRecommended')
                : t('provider.tierModels.applyAllRecommended', {
                    count: recommendedFastCandidates.length,
                  })}
            </button>
          ) : undefined
        }
      />

      {/* Custom Providers List with Header Add Button */}
      <ProviderGroup
        title={t('settings.providers.customGroup.title')}
        description={t('settings.providers.customGroup.description')}
        providers={filteredCustom}
        empty={
          query.trim() || statusFilter === 'configured'
            ? t('settings.providers.customGroup.emptySearch')
            : t('settings.providers.customGroup.empty')
        }
        onChanged={refresh}
        onEditCustom={beginEditCustom}
        externallyEditingId={editingProviderId}
        headerAction={
          <button
            type="button"
            onClick={beginAddCustom}
            className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-border-default bg-surface px-3 text-xs font-medium text-fg-primary hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden />
            {t('settings.providers.addCustom')}
          </button>
        }
      />

      {/* Calm Footnote */}
      <footer className="space-y-1 border-t border-border-default pt-4 text-xs leading-5 text-fg-muted">
        <p>{t('settings.keySafety.description')}</p>
        <p>{t('settings.providers.storage.modelTiers')}</p>
      </footer>
    </div>
  );
}

function filterProviders(
  providers: readonly ProviderInfo[],
  query: string,
): readonly ProviderInfo[] {
  const q = query.trim().toLowerCase();
  if (!q) return providers;
  return providers.filter((p) => {
    const fields = [
      p.displayName,
      p.id,
      p.apiKeyEnv,
      p.protocol,
      p.defaultModel,
      p.fastModel ?? '',
      p.deepModel ?? '',
      p.baseUrl ?? '',
      ...(p.models ?? []),
    ];
    return fields.some((field) => field.toLowerCase().includes(q));
  });
}

export function ProviderGroup({
  title,
  description,
  providers,
  empty,
  onChanged,
  onEditCustom,
  externallyEditingId,
  renderInlineEditor,
  headerAction,
}: {
  readonly title: string;
  readonly description: string;
  readonly providers: readonly ProviderInfo[];
  readonly empty: string;
  readonly onChanged: () => Promise<void>;
  readonly onEditCustom: (provider: ProviderInfo) => void;
  readonly externallyEditingId: string | null;
  readonly renderInlineEditor?: () => JSX.Element;
  readonly headerAction?: ReactNode;
}): JSX.Element {
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h2 className="text-sm font-semibold text-fg-primary">{title}</h2>
          <p className="text-xs text-fg-muted">{description}</p>
        </div>
        <div className="flex items-center gap-2">
          {headerAction}
          <span className="text-xs text-fg-muted">{providers.length}</span>
        </div>
      </div>
      {providers.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-default bg-surface-2/60 px-4 py-5 text-center text-xs text-fg-muted">
          {empty}
        </div>
      ) : (
        <div className="border-t border-border-default/70">
          {providers.map((p) => {
            const isEditing = externallyEditingId === p.id;
            return (
              <Fragment key={p.id}>
                <ProviderCard
                  provider={p}
                  onChanged={onChanged}
                  onEditCustom={onEditCustom}
                  externallyEditing={isEditing}
                />
                {isEditing && renderInlineEditor?.()}
              </Fragment>
            );
          })}
        </div>
      )}
    </section>
  );
}

function ProviderStat({
  label,
  value,
  detail,
}: {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}): JSX.Element {
  return (
    <div
      role="group"
      aria-label={`${label}: ${value}. ${detail}`}
      className="min-w-0 px-4 py-3"
    >
      <div className="text-xs text-fg-secondary">{label}</div>
      <div className="mt-1 truncate text-base font-semibold text-fg-primary" title={value}>
        {value}
      </div>
      <div className="mt-0.5 truncate text-xs text-fg-secondary" title={detail}>
        {detail}
      </div>
    </div>
  );
}

function SettingsSection({
  title,
  description,
  icon: Icon,
  children,
  layout,
}: {
  readonly title: string;
  readonly description?: string;
  readonly icon: LucideIcon;
  readonly children: ReactNode;
  readonly layout?: 'row';
}): JSX.Element {
  return (
    <section
      className={`settings-section border-b border-border-default py-6${layout ? ' settings-section--row' : ''}`}
    >
      <div className="settings-section-heading mb-4 flex items-start gap-3">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-fg-secondary">
          <Icon className="h-4 w-4" strokeWidth={1.8} aria-hidden />
        </div>
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-fg-primary">{title}</h3>
          {description && <p className="mt-1 text-sm leading-6 text-fg-muted">{description}</p>}
        </div>
      </div>
      <div className="settings-section-content min-w-0">{children}</div>
    </section>
  );
}
