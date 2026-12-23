import type { TransientArtifactSnapshot } from '../artifact/transientArtifact.js';
import type {
  PartnerFeishuBaseCreateTaskT,
  PartnerDeliveryRefT,
  PartnerExpertSnapshotT,
  SkillMeta,
  SpaceConnectorDefinitionT,
} from '@kodax-space/space-ipc-schema';
import { partnerDeliveryPreviewVersion } from '../../lib/generatedResourceRef.js';
import { normalizeWebPreviewUrl } from '@kodax-space/space-ipc-schema';
import type { SlideTemplateChoice } from '../slides/slideTemplateChoice.js';

export function partnerDetailTargetForWebPage(
  url: string,
  title?: string,
): PartnerDetailOpenTarget | null {
  const normalized = normalizeWebPreviewUrl(url);
  return normalized
    ? { kind: 'remoteResult', initialUrl: normalized, resourceKey: `web-${normalized}`, title }
    : null;
}

export type PartnerDetailTabKind =
  | 'materials'
  | 'wiki'
  | 'outputs'
  | 'fileReviews'
  | 'deliveries'
  | 'collaboration'
  | 'files'
  | 'file'
  | 'artifact'
  /** The place of a deck until there is one. */
  | 'deckStart'
  | 'baseTask'
  | 'remoteProposal'
  | 'remoteSource'
  | 'remoteResult'
  | 'expert'
  | 'skill'
  | 'connector';

export interface PartnerDetailTab {
  readonly id: string;
  /** Offered but never opened; its content is not loaded until it is. */
  readonly unvisited?: true;
  readonly kind: PartnerDetailTabKind;
  readonly title: string;
  readonly snapshot?: TransientArtifactSnapshot;
  readonly artifactId?: string;
  readonly baseTask?: PartnerFeishuBaseCreateTaskT;
  readonly proposalId?: string;
  readonly sourceId?: string;
  readonly externalUrl?: string;
  readonly resourceKey?: string;
  readonly expert?: PartnerExpertSnapshotT;
  readonly skill?: SkillMeta;
  readonly connector?: SpaceConnectorDefinitionT;
  readonly extensionId?: string;
  readonly connectionId?: string;
  readonly deckStart?: DeckStartTarget;
}

export interface PartnerDetailWorkspaceState {
  readonly tabs: readonly PartnerDetailTab[];
  readonly activeId: string | null;
}

interface DeckStartTarget {
  readonly kind: 'deckStart';
  readonly title: string | null;
  readonly template: SlideTemplateChoice | null;
}

export type PartnerDetailOpenTarget =
  | DeckStartTarget
  | { readonly kind: 'materials'; readonly openPicker?: boolean }
  | { readonly kind: 'wiki' }
  | { readonly kind: 'outputs' }
  | { readonly kind: 'fileReviews' }
  | { readonly kind: 'deliveries' }
  | { readonly kind: 'collaboration' }
  | { readonly kind: 'files' }
  | { readonly kind: 'file'; readonly snapshot: TransientArtifactSnapshot }
  | {
      readonly kind: 'artifact';
      readonly artifactId: string;
      readonly title?: string;
      readonly snapshot?: TransientArtifactSnapshot;
    }
  | { readonly kind: 'baseTask'; readonly task: PartnerFeishuBaseCreateTaskT }
  | { readonly kind: 'remoteProposal'; readonly proposalId: string; readonly title: string }
  | { readonly kind: 'remoteSource'; readonly sourceId: string; readonly title: string }
  | {
      readonly kind: 'remoteResult';
      readonly initialUrl?: string;
      readonly resourceKey?: string;
      readonly title?: string;
    }
  | { readonly kind: 'expert'; readonly expert: PartnerExpertSnapshotT }
  | { readonly kind: 'skill'; readonly skill: SkillMeta }
  | {
      readonly kind: 'connector';
      readonly extensionId: string;
      readonly connector: SpaceConnectorDefinitionT;
      readonly connectionId?: string;
    };

export interface PartnerDetailWorkspaceContext {
  readonly projectRoot: string | null;
  readonly sessionId: string | null;
}

export interface PartnerDetailOpenRequest {
  readonly revision: number;
  readonly context?: PartnerDetailWorkspaceContext;
  readonly target: PartnerDetailOpenTarget;
  /** Opened by the app, not by the user: keyboard focus stays where they are typing. */
  readonly keepFocus?: boolean;
}

export function partnerDetailTargetForDelivery(
  delivery: PartnerDeliveryRefT,
): PartnerDetailOpenTarget | null {
  if (delivery.kind !== 'file') return null;
  const version = partnerDeliveryPreviewVersion(delivery.updatedAt);
  return {
    kind: 'file',
    snapshot: {
      id: `delivery-preview-${delivery.id}`,
      kind: 'file',
      title: delivery.title,
      source: 'delivery-preview',
      version,
      path: delivery.relativePath,
      projectRoot: delivery.projectRoot,
      sessionId: delivery.sessionId,
      fileSource: 'delivery-store',
      deliveryId: delivery.id,
      versions: [
        {
          v: version,
          path: delivery.relativePath,
          fileSource: 'delivery-store',
          deliveryId: delivery.id,
        },
      ],
    },
  };
}

export type PartnerDetailWorkspaceAction =
  | { readonly type: 'open'; readonly tab: PartnerDetailTab }
  /** Offers tabs without taking the user away from the one being looked at. */
  | { readonly type: 'offer'; readonly tabs: readonly PartnerDetailTab[] }
  | { readonly type: 'select'; readonly id: string }
  | { readonly type: 'close'; readonly id: string }
  | { readonly type: 'show-launcher' };

export function createPartnerDetailWorkspaceState(): PartnerDetailWorkspaceState {
  return {
    tabs: [],
    activeId: null,
  };
}

export function createPartnerDetailTab(
  target: PartnerDetailOpenTarget,
  title: string,
  uniqueId: number,
): PartnerDetailTab {
  const staticId =
    target.kind === 'materials' ||
    target.kind === 'wiki' ||
    target.kind === 'outputs' ||
    target.kind === 'fileReviews' ||
    target.kind === 'deliveries' ||
    target.kind === 'collaboration' ||
    target.kind === 'files' ||
    target.kind === 'deckStart'
      ? `partner-detail-${target.kind}`
      : null;
  return {
    id:
      target.kind === 'connector'
        ? `partner-detail-connector-${target.extensionId}-${target.connector.id}${target.connectionId ? `-${target.connectionId}` : ''}`
        : target.kind === 'expert'
          ? `partner-detail-expert-${target.expert.extensionId}-${target.expert.expert.id}`
          : target.kind === 'skill'
            ? `partner-detail-skill-${target.skill.name}`
            : target.kind === 'artifact'
              ? `partner-detail-artifact-${target.artifactId}`
              : target.kind === 'file' && target.snapshot.deliveryId
                ? `partner-detail-delivery-${target.snapshot.deliveryId}`
                : target.kind === 'remoteSource'
                  ? `partner-detail-remote-source-${target.sourceId}`
                  : target.kind === 'remoteProposal'
                    ? `partner-detail-remote-proposal-${target.proposalId}`
                    : target.kind === 'baseTask'
                      ? `partner-detail-base-task-${target.task.id}`
                      : target.kind === 'remoteResult' && target.resourceKey
                        ? `partner-detail-${target.resourceKey}`
                        : (staticId ?? `partner-detail-${target.kind}-${uniqueId}`),
    kind: target.kind,
    title:
      target.kind === 'connector'
        ? target.connector.name
        : target.kind === 'expert'
          ? target.expert.expert.name
          : target.kind === 'skill'
            ? target.skill.name
            : target.kind === 'artifact'
              ? (target.title ?? target.snapshot?.title ?? title)
              : target.kind === 'deckStart'
                ? (target.title ?? title)
                : target.kind === 'remoteProposal' || target.kind === 'remoteSource'
                  ? target.title
                  : target.kind === 'baseTask'
                    ? target.task.baseName
                    : target.kind === 'remoteResult' && target.title
                      ? target.title
                      : target.kind === 'file'
                        ? target.snapshot.title
                        : title,
    ...(target.kind === 'file' ? { snapshot: target.snapshot } : {}),
    ...(target.kind === 'artifact'
      ? { artifactId: target.artifactId, snapshot: target.snapshot }
      : {}),
    ...(target.kind === 'deckStart' ? { deckStart: target } : {}),
    ...(target.kind === 'baseTask' ? { baseTask: target.task } : {}),
    ...(target.kind === 'remoteProposal' ? { proposalId: target.proposalId } : {}),
    ...(target.kind === 'remoteSource' ? { sourceId: target.sourceId } : {}),
    ...(target.kind === 'remoteResult'
      ? { externalUrl: target.initialUrl, resourceKey: target.resourceKey }
      : {}),
    ...(target.kind === 'expert' ? { expert: target.expert } : {}),
    ...(target.kind === 'skill' ? { skill: target.skill } : {}),
    ...(target.kind === 'connector'
      ? {
          connector: target.connector,
          extensionId: target.extensionId,
          connectionId: target.connectionId,
        }
      : {}),
  };
}

export function consumePartnerDetailOpenRequest(
  request: PartnerDetailOpenRequest | null,
  consumedRevision: number,
): PartnerDetailOpenRequest | null {
  return request?.revision === consumedRevision ? null : request;
}

export function partnerDetailRequestForContext(
  request: PartnerDetailOpenRequest | null,
  context: PartnerDetailWorkspaceContext,
): PartnerDetailOpenRequest | null {
  const requestContext = request?.context;
  if (
    !requestContext ||
    requestContext.projectRoot !== context.projectRoot ||
    requestContext.sessionId !== context.sessionId
  ) {
    return null;
  }
  return request;
}

export function partnerDetailWorkspaceContextKey(context: PartnerDetailWorkspaceContext): string {
  return JSON.stringify([context.projectRoot, context.sessionId]);
}

function visited(
  tabs: readonly PartnerDetailTab[],
  id: string | null,
): readonly PartnerDetailTab[] {
  return tabs.map((tab) =>
    tab.id === id && tab.unvisited ? { ...tab, unvisited: undefined } : tab,
  );
}

export function reducePartnerDetailWorkspace(
  state: PartnerDetailWorkspaceState,
  action: PartnerDetailWorkspaceAction,
): PartnerDetailWorkspaceState {
  switch (action.type) {
    case 'open': {
      // The work takes the place that was kept for it.
      const open =
        action.tab.kind === 'artifact'
          ? state.tabs.filter((tab) => tab.kind !== 'deckStart')
          : state.tabs;
      const existingIndex = open.findIndex((tab) => tab.id === action.tab.id);
      const tabs =
        existingIndex === -1
          ? [...open, action.tab]
          : open.map((tab, index) => (index === existingIndex ? action.tab : tab));
      return { tabs, activeId: action.tab.id };
    }
    case 'offer': {
      const known = new Set(state.tabs.map((tab) => tab.id));
      const added = action.tabs
        .filter((tab) => !known.has(tab.id))
        .map((tab) => ({ ...tab, unvisited: true as const }));
      return added.length === 0 ? state : { ...state, tabs: [...state.tabs, ...added] };
    }
    case 'select':
      return state.tabs.some((tab) => tab.id === action.id)
        ? { tabs: visited(state.tabs, action.id), activeId: action.id }
        : state;
    case 'show-launcher':
      return { ...state, activeId: null };
    case 'close': {
      const closingIndex = state.tabs.findIndex((tab) => tab.id === action.id);
      if (closingIndex === -1) return state;

      const tabs = state.tabs.filter((tab) => tab.id !== action.id);
      if (state.activeId !== action.id) return { ...state, tabs };

      const nextId = (tabs[closingIndex] ?? tabs[closingIndex - 1])?.id ?? null;
      return { tabs: visited(tabs, nextId), activeId: nextId };
    }
  }
}
