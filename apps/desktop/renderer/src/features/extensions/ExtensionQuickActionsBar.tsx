import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import {
  BarChart3,
  BookOpen,
  Bug,
  ChevronDown,
  ClipboardList,
  Code,
  FileText,
  Folder,
  GitCommitHorizontal,
  Languages,
  Lightbulb,
  ListChecks,
  Mail,
  MessageSquare,
  PenLine,
  Presentation,
  Search,
  ShieldCheck,
  Sparkles,
  Table,
  Terminal,
  TestTube2,
  Wand2,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type {
  SpaceExtensionCommandIconT,
  SpaceExtensionSurfaceHomePrefsT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import { pushToast } from '../../store/toastStore.js';
import { useOptionalSpaceExtensions } from './SpaceExtensionsProvider.js';
import { useSkillStatus } from './SkillStatusProvider.js';
import {
  buildCreateExtensionPrompt,
  launchExtensionAuthoringFlow,
} from './extensionAuthoringPrompt.js';
import {
  dispatchExtensionCommand,
  toExtensionCommandRef,
  type ExtensionCommandPlacement,
} from './extensionCommands.js';
import {
  computeVisibleQuickActionCount,
  DEFAULT_MAX_VISIBLE_QUICK_ACTIONS,
  projectQuickActions,
  type ProjectedQuickAction,
  type ProjectedQuickActionMenu,
} from './extensionQuickActions.js';

const ICON_MAP: Record<SpaceExtensionCommandIconT, LucideIcon> = {
  sparkles: Sparkles,
  'file-text': FileText,
  languages: Languages,
  'clipboard-list': ClipboardList,
  mail: Mail,
  presentation: Presentation,
  'bar-chart': BarChart3,
  search: Search,
  'book-open': BookOpen,
  code: Code,
  bug: Bug,
  'test-tube': TestTube2,
  'git-commit': GitCommitHorizontal,
  wrench: Wrench,
  wand: Wand2,
  'message-square': MessageSquare,
  'list-checks': ListChecks,
  folder: Folder,
  table: Table,
  'pen-line': PenLine,
  'shield-check': ShieldCheck,
  terminal: Terminal,
  lightbulb: Lightbulb,
  zap: Zap,
};

export function ExtensionActionIcon({
  icon,
}: {
  readonly icon?: SpaceExtensionCommandIconT;
}): JSX.Element | null {
  if (!icon) return null;
  const Icon = ICON_MAP[icon];
  return <Icon className="h-3.5 w-3.5 shrink-0 text-fg-muted" aria-hidden />;
}

const ActionIcon = ExtensionActionIcon;

function QuickActionButton({
  action,
  disabled,
  onTrigger,
}: {
  readonly action: ProjectedQuickAction;
  readonly disabled: boolean;
  readonly onTrigger: (action: ProjectedQuickAction) => void;
}): JSX.Element {
  const { t } = useI18n();
  const skill = action.action.type === 'composer.prepareSkill';
  const skills = useSkillStatus();
  const detail = skill ? skills.detail(action) : (action.description ?? action.title);
  const ready = skill && skills.status(action).state === 'ready';
  return (
    <button
      type="button"
      disabled={disabled}
      title={`${detail} (${action.extensionName})`}
      aria-description={skill ? detail : undefined}
      data-testid={`extension-quick-action-${action.qualifiedId}`}
      onClick={() => onTrigger(action)}
      className={`inline-flex h-7 ${skill ? 'max-w-[240px]' : 'max-w-[140px]'} shrink-0 items-center gap-1.5 rounded-full border border-border-default bg-surface/80 px-2.5 text-xs text-fg-primary transition-colors hover:bg-hover-bg disabled:opacity-50`}
    >
      <ActionIcon icon={action.icon} />
      <span className="truncate">{action.title}</span>
      {skill && (
        <span className="text-[10px] text-fg-muted">
          {t(ready ? 'extensions.skillReady' : 'extensions.skillUnavailable')}
        </span>
      )}
    </button>
  );
}

function OverflowMenuItem({
  action,
  subtitle,
  onTrigger,
}: {
  readonly action: ProjectedQuickAction;
  readonly subtitle?: string;
  readonly onTrigger: (action: ProjectedQuickAction) => void;
}): JSX.Element {
  const skills = useSkillStatus();
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => onTrigger(action)}
      className="flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-hover-bg"
    >
      <span className="mt-0.5">
        <ActionIcon icon={action.icon} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-fg-primary">{action.title}</span>
        {action.action.type === 'composer.prepareSkill' && (
          <span className="block break-all text-[10px] text-fg-muted">{skills.detail(action)}</span>
        )}
        {subtitle && <span className="block truncate text-[10px] text-fg-muted">{subtitle}</span>}
      </span>
    </button>
  );
}

function OverflowMenuGroup({
  menu,
  divided,
  onTrigger,
}: {
  readonly menu: ProjectedQuickActionMenu;
  readonly divided: boolean;
  readonly onTrigger: (action: ProjectedQuickAction) => void;
}): JSX.Element {
  return (
    <div className={divided ? 'mt-1 border-t border-border-default pt-1.5' : ''}>
      <div className="flex items-center justify-between px-2.5 pb-1 text-[10px] font-medium text-fg-muted">
        <span className="truncate">{menu.title}</span>
        <span className="ml-2 shrink-0 opacity-75">{menu.extensionName}</span>
      </div>
      <div className="space-y-0.5">
        {menu.commands.map((action) => (
          <OverflowMenuItem
            key={`${menu.qualifiedId}:${action.qualifiedId}`}
            action={action}
            subtitle={action.description}
            onTrigger={onTrigger}
          />
        ))}
      </div>
    </div>
  );
}

type QuickBarPlacement = Extract<
  ExtensionCommandPlacement,
  'composerQuickActions' | 'composerMenus'
>;

function QuickActionsOverflowMenu({
  overflowActions,
  menus,
  onTrigger,
  onCustomizeWithAi,
}: {
  readonly overflowActions: readonly ProjectedQuickAction[];
  readonly menus: readonly ProjectedQuickActionMenu[];
  readonly onTrigger: (action: ProjectedQuickAction, placement: QuickBarPlacement) => void;
  readonly onCustomizeWithAi: () => void;
}): JSX.Element {
  const { t } = useI18n();
  return (
    <div
      role="menu"
      data-testid="extension-quick-actions-menu"
      className="absolute bottom-full left-0 z-40 mb-1.5 max-h-80 w-72 overflow-y-auto rounded-xl border border-border-default bg-surface p-1.5 shadow-lg"
    >
      {overflowActions.length > 0 && (
        <div className="space-y-0.5 pb-1">
          {overflowActions.map((action) => (
            <OverflowMenuItem
              key={`overflow:${action.qualifiedId}`}
              action={action}
              subtitle={
                action.description
                  ? `${action.extensionName} · ${action.description}`
                  : action.extensionName
              }
              onTrigger={(item) => onTrigger(item, 'composerQuickActions')}
            />
          ))}
        </div>
      )}
      {menus.map((menu, index) => (
        <OverflowMenuGroup
          key={menu.qualifiedId}
          menu={menu}
          divided={index > 0 || overflowActions.length > 0}
          onTrigger={(item) => onTrigger(item, 'composerMenus')}
        />
      ))}
      <div className="mt-1 border-t border-border-default pt-1">
        <button
          type="button"
          role="menuitem"
          data-testid="extension-quick-actions-customize-ai"
          onClick={onCustomizeWithAi}
          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-accent-ink hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">{t('extensions.quickActionsCustomizeWithAi')}</span>
        </button>
      </div>
    </div>
  );
}

function useContainerWidth(
  ref: RefObject<HTMLDivElement | null>,
  active: boolean,
): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = (): void => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setWidth(next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, active]);
  return width;
}

/** Shrinks primary quick actions pre-paint until actual rendered button width fits inside container. */
function useFittedQuickActionCount(
  rowRef: RefObject<HTMLDivElement | null>,
  baseCap: number,
  resetSignature: string,
): number {
  const [fit, setFit] = useState<{ readonly sig: string; readonly count: number }>({
    sig: resetSignature,
    count: baseCap,
  });
  const effective = fit.sig === resetSignature ? Math.min(fit.count, baseCap) : baseCap;
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || effective <= 0) return;
    if (row.scrollWidth > row.clientWidth + 1) {
      setFit({ sig: resetSignature, count: effective - 1 });
    }
  }, [rowRef, effective, resetSignature]);
  return effective;
}

function useDismissMenu(
  rootRef: RefObject<HTMLDivElement | null>,
  triggerRef: RefObject<HTMLButtonElement | null>,
  open: boolean,
  onClose: () => void,
): void {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        requestAnimationFrame(() => triggerRef.current?.focus());
      }
    };
    const onMouseDown = (event: MouseEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onMouseDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onMouseDown);
    };
  }, [rootRef, triggerRef, open, onClose]);
}

interface ExtensionQuickActionsBarProps {
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly surface: Surface;
  readonly surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null;
  readonly onInsertTemplate: (text: string, action: ProjectedQuickAction) => void;
  readonly compact?: boolean;
  readonly maxVisible?: number;
  readonly disabled?: boolean;
}

export function ExtensionQuickActionsBar({
  uiCatalog,
  surface,
  surfacePrefs: explicitSurfacePrefs,
  onInsertTemplate,
  compact = false,
  maxVisible = DEFAULT_MAX_VISIBLE_QUICK_ACTIONS,
  disabled = false,
}: ExtensionQuickActionsBarProps): JSX.Element | null {
  const { t } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const spaceExtensions = useOptionalSpaceExtensions();
  const surfacePrefs =
    explicitSurfacePrefs !== undefined
      ? explicitSurfacePrefs
      : (spaceExtensions?.homePrefsSnapshot.prefs[surface] ?? null);
  const skills = useSkillStatus();
  const extensionsRef = useRef(spaceExtensions);
  extensionsRef.current = spaceExtensions;
  const uiCatalogRef = useRef(uiCatalog);
  uiCatalogRef.current = uiCatalog;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);

  const hasEntries = uiCatalog.length > 0 && !surfacePrefs?.minimalMode;
  const containerWidth = useContainerWidth(rootRef, hasEntries);
  const baseCap = compact ? 0 : computeVisibleQuickActionCount(containerWidth, maxVisible);
  const catalogSignature = useMemo(
    () =>
      `${surface}:${compact ? 1 : 0}:${containerWidth ?? -1}:${surfacePrefs?.revision ?? 0}:${uiCatalog.map((e) => `${e.installationId}:${e.commands.length}`).join(',')}`,
    [surface, compact, containerWidth, surfacePrefs?.revision, uiCatalog],
  );
  const fittedCap = useFittedQuickActionCount(rowRef, baseCap, catalogSignature);
  const projection = useMemo(
    () => projectQuickActions(uiCatalog, surface, fittedCap, surfacePrefs),
    [uiCatalog, surface, fittedCap, surfacePrefs],
  );

  useDismissMenu(rootRef, moreButtonRef, menuOpen, () => setMenuOpen(false));
  useEffect(() => {
    if (!projection.hasAny) setMenuOpen(false);
  }, [projection.hasAny]);

  if (!projection.hasAny) return null;

  const hasOverflowOrMenus = projection.overflowActions.length > 0 || projection.menus.length > 0;
  const triggerAction = (command: ProjectedQuickAction, placement: QuickBarPlacement): void => {
    setMenuOpen(false);
    if (disabled) return;
    const liveSurfacePrefs =
      explicitSurfacePrefs !== undefined
        ? explicitSurfacePrefs
        : extensionsRef.current?.homePrefs.getSnapshot().prefs[surface];
    if (liveSurfacePrefs?.minimalMode) {
      pushToast(t('extensions.quickActionUnavailable'), 'warning', 3500);
      return;
    }
    dispatchExtensionCommand({
      getCatalog: () =>
        extensionsRef.current?.catalog.getSnapshot() ?? { uiCatalog: uiCatalogRef.current },
      ref: toExtensionCommandRef(command, surface, placement),
      onInsertTemplate,
      onPrepareSkill: (resolved) => skills.prepare(resolved),
      onUnavailable: () => pushToast(t('extensions.quickActionUnavailable'), 'warning', 3500),
    });
  };

  return (
    <div
      ref={rootRef}
      data-testid={compact ? 'extension-quick-actions-compact' : 'extension-quick-actions-bar'}
      role="group"
      aria-label={t('extensions.quickActions')}
      className="relative flex min-w-0 flex-1 items-center"
    >
      <div ref={rowRef} className="flex min-w-0 flex-1 items-center gap-1.5">
        {!compact &&
          projection.primaryActions.map((action) => (
            <QuickActionButton
              key={action.qualifiedId}
              action={action}
              disabled={disabled}
              onTrigger={(item) => triggerAction(item, 'composerQuickActions')}
            />
          ))}
        {(compact || hasOverflowOrMenus) && (
          <button
            ref={moreButtonRef}
            type="button"
            disabled={disabled}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            data-testid="extension-quick-actions-more"
            onClick={() => {
              if (!menuOpen) skills.refresh();
              setMenuOpen((prev) => !prev);
            }}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border-default bg-surface/80 px-2.5 text-xs text-fg-muted transition-colors hover:bg-hover-bg hover:text-fg-primary disabled:opacity-50"
          >
            {compact && <Sparkles className="h-3.5 w-3.5 shrink-0 text-accent-ink" aria-hidden />}
            <span>{compact ? t('extensions.quickActions') : t('extensions.quickActionsMore')}</span>
            <ChevronDown className="h-3 w-3 shrink-0" aria-hidden />
          </button>
        )}
      </div>
      {menuOpen && (
        <QuickActionsOverflowMenu
          overflowActions={projection.overflowActions}
          menus={projection.menus}
          onTrigger={triggerAction}
          onCustomizeWithAi={() => {
            setMenuOpen(false);
            launchExtensionAuthoringFlow(buildCreateExtensionPrompt(t));
          }}
        />
      )}
    </div>
  );
}
