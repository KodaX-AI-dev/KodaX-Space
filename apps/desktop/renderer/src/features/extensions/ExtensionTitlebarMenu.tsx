import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type {
  SpaceExtensionSurfaceHomePrefsT,
  SpaceExtensionUiCatalogEntryT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { useI18n } from '../../i18n/I18nProvider.js';
import {
  buildExtensionMenuModel,
  type ExtensionMenuCommandItem,
  type ExtensionMenuOpenSnapshot,
  type ExtensionMenuSourceGroup,
} from './extensionMenus.js';
import { useSkillStatus } from './SkillStatusProvider.js';

export interface ExtensionTitlebarMenuProps {
  readonly isMac: boolean;
  readonly uiCatalog: readonly SpaceExtensionUiCatalogEntryT[];
  readonly surface: Surface;
  readonly eligible: boolean;
  readonly contextSnapshot?: ExtensionMenuOpenSnapshot;
  readonly surfacePrefs?: SpaceExtensionSurfaceHomePrefsT | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onMouseEnterTrigger?: () => void;
  readonly onSelectCommand: (
    item: ExtensionMenuCommandItem,
    openSnapshot?: ExtensionMenuOpenSnapshot,
  ) => void;
}

type SkillStatusHandle = ReturnType<typeof useSkillStatus>;
type Translator = ReturnType<typeof useI18n>['t'];

function renderSourceGroups(
  sources: readonly ExtensionMenuSourceGroup[],
  onActivate: (item: ExtensionMenuCommandItem) => void,
  skills: SkillStatusHandle,
  t: Translator,
): JSX.Element[] {
  return sources.map((source, sourceIdx) => (
    <div
      key={source.installationId}
      role="group"
      aria-label={source.displayLabel}
      className={sourceIdx > 0 ? 'mt-1 border-t border-border-default/70 pt-1' : undefined}
    >
      <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-fg-muted">
        {source.displayLabel}
      </div>
      {source.groups.map((group) => (
        <div
          key={`${source.installationId}:${group.id}`}
          role="group"
          aria-label={group.title}
          className="pl-1"
        >
          <div className="px-2.5 py-0.5 text-[11px] font-medium text-fg-faint">
            {group.title}
          </div>
          {group.items.map((item) => {
            const isSkill = item.actionType === 'composer.prepareSkill';
            const skillStatus = isSkill ? skills.status(item) : null;
            const skillDetail = isSkill ? skills.detail(item, 'applicationMenus') : null;
            const skillReady = skillStatus?.state === 'ready';
            const skillCanCreate =
              isSkill && skillStatus?.state === 'needs-context' && skills.canCreateSessionForSkill;
            return (
              <button
                key={`${source.installationId}:${group.id}:${item.commandId}`}
                type="button"
                role="menuitem"
                disabled={!item.enabled}
                aria-disabled={!item.enabled}
                data-extension-menuitem
                data-testid={`titlebar-extension-cmd-${item.extensionId}-${item.commandId}`}
                data-skill-state={skillStatus?.state}
                data-skill-create-available={isSkill ? String(skillCanCreate) : undefined}
                title={
                  isSkill
                    ? `${skillDetail} (${item.extensionName})`
                    : item.description
                      ? `${item.description} (${item.extensionName})`
                      : undefined
                }
                aria-description={isSkill ? (skillDetail ?? undefined) : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onActivate(item)}
                className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:bg-hover-bg focus-visible:text-fg-primary focus-visible:outline-none disabled:pointer-events-none disabled:opacity-45"
              >
                <span className="truncate">{item.title}</span>
                {isSkill && (
                  <span
                    className={`shrink-0 text-[10px] ${
                      skillReady || skillCanCreate ? 'text-accent-ink' : 'text-fg-muted'
                    }`}
                  >
                    {t(
                      skillReady
                        ? 'extensions.skillReady'
                        : skillCanCreate
                          ? 'extensions.skill.createAndVerifyShort'
                          : 'extensions.skillUnavailable',
                    )}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  ));
}

/**
 * Keyboard-accessible "Extensions" titlebar menu for non-macOS platforms (where the native
 * menu bar is hidden). Never renders on macOS so there is never a duplicate visible menu.
 */
export function ExtensionTitlebarMenu({
  isMac,
  uiCatalog,
  surface,
  eligible,
  contextSnapshot,
  surfacePrefs,
  open,
  onOpenChange,
  onMouseEnterTrigger,
  onSelectCommand,
}: ExtensionTitlebarMenuProps): JSX.Element | null {
  const { effectiveLocale, t } = useI18n();
  const skills = useSkillStatus();
  const [overflowExpanded, setOverflowExpanded] = useState(false);
  const [openedContext, setOpenedContext] = useState<{
    readonly snapshot: ExtensionMenuOpenSnapshot | undefined;
    readonly surface: Surface;
    readonly eligible: boolean;
  } | null>(() => (open ? { snapshot: contextSnapshot, surface, eligible } : null));
  const prevOpenRef = useRef(open);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const focusFirstOnOpenRef = useRef(false);

  const model = useMemo(
    () =>
      isMac
        ? null
        : buildExtensionMenuModel({
            uiCatalog,
            surface,
            eligible,
            locale: effectiveLocale,
            surfacePrefs,
          }),
    [effectiveLocale, eligible, isMac, surface, surfacePrefs, uiCatalog],
  );

  // Capture open-time context snapshot on open; auto-close whenever context changes while open.
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open) {
      setOpenedContext(null);
      return;
    }
    if (!wasOpen || openedContext === null) {
      setOpenedContext({ snapshot: contextSnapshot, surface, eligible });
      return;
    }
    const prevSnap = openedContext.snapshot;
    const contextChanged =
      openedContext.surface !== surface ||
      openedContext.eligible !== eligible ||
      (prevSnap !== undefined &&
        contextSnapshot !== undefined &&
        (prevSnap.contextGeneration !== contextSnapshot.contextGeneration ||
          prevSnap.surface !== contextSnapshot.surface ||
          prevSnap.sessionId !== contextSnapshot.sessionId));
    if (contextChanged) {
      setOpenedContext(null);
      onOpenChange(false);
    }
  }, [contextSnapshot, eligible, onOpenChange, open, openedContext, surface]);

  useEffect(() => {
    if (!open) {
      setOverflowExpanded(false);
      return;
    }
    const onWinKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onOpenChange(false);
        triggerRef.current?.focus();
      }
    };
    const onWinBlur = (): void => {
      onOpenChange(false);
    };
    window.addEventListener('keydown', onWinKeyDown);
    window.addEventListener('blur', onWinBlur);
    if (focusFirstOnOpenRef.current) {
      focusFirstOnOpenRef.current = false;
      const first = menuRef.current?.querySelector<HTMLButtonElement>(
        '[data-extension-menuitem]:not(:disabled)',
      );
      first?.focus();
    }
    return () => {
      window.removeEventListener('keydown', onWinKeyDown);
      window.removeEventListener('blur', onWinBlur);
    };
  }, [onOpenChange, open]);

  if (isMac || !model) return null;

  const focusableItems = (): HTMLButtonElement[] =>
    Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[data-extension-menuitem]:not(:disabled)',
      ) ?? [],
    );

  const handleActivate = (item: ExtensionMenuCommandItem): void => {
    if (!item.enabled) return;
    const openSnapshot = openedContext?.snapshot ?? contextSnapshot;
    onOpenChange(false);
    onSelectCommand(item, openSnapshot);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      focusFirstOnOpenRef.current = true;
      onOpenChange(true);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      onOpenChange(false);
    }
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const items = focusableItems();
    const activeIndex = items.findIndex((node) => node === document.activeElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      onOpenChange(false);
      triggerRef.current?.focus();
      return;
    }
    if (items.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const next = items[(activeIndex + 1 + items.length) % items.length];
      next?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const prev = items[(activeIndex - 1 + items.length) % items.length];
      prev?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        type="button"
        data-testid="titlebar-extensions-menu-trigger"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => onOpenChange(!open)}
        onMouseEnter={onMouseEnterTrigger}
        onKeyDown={handleTriggerKeyDown}
        className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[12px] hover:bg-hover-bg hover:text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
          open ? 'bg-surface-3 text-fg-primary' : 'text-fg-secondary'
        }`}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span>{model.label}</span>
        <ChevronDown className="h-3 w-3 text-fg-faint" strokeWidth={1.75} aria-hidden />
      </button>

      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={model.label}
          data-testid="titlebar-extensions-menu-dropdown"
          onKeyDown={handleMenuKeyDown}
          className="absolute left-0 top-full z-[70] mt-1 max-h-[70vh] w-64 overflow-y-auto rounded-lg border border-border-default bg-surface-4 py-1 shadow-2xl"
        >
          {!eligible && (
            <div className="border-b border-border-default/70 px-2.5 py-1.5 text-[11px] text-fg-muted">
              {t('extensions.menu.unavailableTarget')}
            </div>
          )}
          {renderSourceGroups(model.primarySources, handleActivate, skills, t)}
          {model.overflowSources.length > 0 && (
            <div className="mt-1 border-t border-border-default pt-1">
              <button
                type="button"
                role="menuitem"
                aria-expanded={overflowExpanded}
                data-extension-menuitem
                data-testid="titlebar-extensions-more-toggle"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setOverflowExpanded((prev) => !prev)}
                className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] font-medium text-fg-secondary hover:bg-hover-bg hover:text-fg-primary focus-visible:bg-hover-bg focus-visible:text-fg-primary focus-visible:outline-none"
              >
                <span>{model.overflowLabel}</span>
                {overflowExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 text-fg-faint" aria-hidden />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-fg-faint" aria-hidden />
                )}
              </button>
              {overflowExpanded && (
                <div className="pl-2">
                  {renderSourceGroups(model.overflowSources, handleActivate, skills, t)}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
