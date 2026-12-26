import type {
  PartnerConnectorSnapshotT,
  PartnerExpertSnapshotT,
} from '@kodax-space/space-ipc-schema';
import type { PartnerExpertBinding, PartnerExpertDraftCapture } from './partnerExpertBinding.js';
import type {
  PartnerConnectorBinding,
  PartnerConnectorDraftCapture,
} from './partnerConnectorBinding.js';

export interface PartnerSessionDraftCapture {
  readonly expertDraft: PartnerExpertDraftCapture;
  readonly connectorDraft?: PartnerConnectorDraftCapture;
}

export interface PartnerSessionDraftBridge {
  readonly captureDraft: (projectRoot: string) => PartnerSessionDraftCapture;
  readonly acceptCreatedDraft: (input: {
    readonly capture: PartnerSessionDraftCapture;
    readonly sessionId: string;
    readonly expert: PartnerExpertSnapshotT | null | undefined;
    readonly connectorSnapshots: readonly PartnerConnectorSnapshotT[];
  }) => boolean;
}

/** Validate both captures before either binding consumes the ACK. No await between check and commit. */
export function acceptPartnerCreatedDraft(input: {
  readonly experts: PartnerExpertBinding;
  readonly expertCapture: PartnerExpertDraftCapture;
  readonly connectors?: PartnerConnectorBinding;
  readonly connectorCapture?: PartnerConnectorDraftCapture;
  readonly sessionId: string;
  readonly expert: PartnerExpertSnapshotT | null | undefined;
  readonly connectorSnapshots: readonly PartnerConnectorSnapshotT[];
}): boolean {
  if (!input.experts.isCaptureCurrent(input.expertCapture)) return false;
  if (input.connectorCapture && !input.connectors?.isCaptureCurrent(input.connectorCapture))
    return false;
  input.experts.acceptCreatedSession(input.expertCapture, input.sessionId, input.expert);
  if (input.connectorCapture)
    input.connectors!.acceptCreatedSession(
      input.connectorCapture,
      input.sessionId,
      input.connectorSnapshots,
    );
  return true;
}

/** Reuses the exact BottomBar capture/accept semantics for SkillStatusProvider's Partner empty-session creation. */
export function createPartnerSessionDraftBridge(
  experts: PartnerExpertBinding,
  connectors?: PartnerConnectorBinding | null,
): PartnerSessionDraftBridge {
  return {
    captureDraft: (projectRoot) => {
      const scope = { surface: 'partner' as const, projectRoot, sessionId: null };
      const expertDraft = experts.captureDraft(scope);
      const connectorDraft = connectors?.captureDraft(scope);
      return { expertDraft, connectorDraft };
    },
    acceptCreatedDraft: ({ capture, sessionId, expert, connectorSnapshots }) =>
      acceptPartnerCreatedDraft({
        experts,
        expertCapture: capture.expertDraft,
        connectors: connectors ?? undefined,
        connectorCapture: capture.connectorDraft,
        sessionId,
        expert,
        connectorSnapshots,
      }),
  };
}
