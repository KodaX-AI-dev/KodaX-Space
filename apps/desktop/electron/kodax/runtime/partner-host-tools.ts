import type { HostCallParams } from '@kodax-ai/kodax/client';
import { getSessionRuntimeStore } from '../session-runtime-store.js';
import { buildPartnerAgentProfile, buildPartnerSourceSummary } from '../partner-profile.js';
import { retrievePartnerEvidenceForTurn } from '../partner-context-broker.js';
import { partnerKnowledgeFeatures } from '../partner-knowledge-features.js';
import { partnerSourceStore } from '../partner-source-store.js';
import { getSpaceExpertCatalog } from '../../space-extensions/runtime.js';
import { createPartnerConnectorRunRuntime } from '../partner-connector-runtime.js';
import {
  type HostSessionReader,
  type SpaceToolDefinition,
  type SpaceToolHandler,
} from './space-host-tools.js';
import * as source from '../partner-source-tool.js';
import * as delivery from '../partner-delivery-tool.js';
import * as workspace from '../partner-workspace-file-tool.js';
import * as proposal from '../partner-file-proposal-tool.js';
import * as helper from '../partner-helper-runner-tool.js';
import { partnerDeliveryStore } from '../partner-delivery-store.js';
import { partnerCheckpointStore } from '../partner-checkpoint-store.js';
import { partnerFileProposalStore } from '../partner-file-proposal-store.js';
import { artifactStore } from '../../artifact/store.js';
import { assetStore } from '../../assets/asset-store.js';
import { templateStore } from '../../templates/template-store.js';
import { pushToRenderer } from '../../ipc/push.js';
import * as slides from '../../slides/slides-tools.js';
import * as docs from '../../docs/docs-tools.js';
import * as sheets from '../../sheets/sheets-tools.js';
import * as boards from '../../boards/boards-tools.js';

type Tool = SpaceToolDefinition & { readonly handler: SpaceToolHandler };

/** Reuse the product handlers; neither a second engine nor a local SDK registry. */
export function partnerHostToolDefinitions(): readonly Tool[] {
  const works: slides.SlideToolDeps &
    docs.DocToolDeps &
    sheets.SheetToolDeps &
    boards.BoardToolDeps = {
    store: artifactStore,
    assets: assetStore,
    templates: templateStore,
    notifyChanged: (payload) => pushToRenderer('artifact.changed', payload),
  };
  const slideHandlers = slides.makeSlideToolHandlers(works);
  const docHandlers = docs.makeDocToolHandlers(works);
  const sheetHandlers = sheets.makeSheetToolHandlers(works);
  const boardHandlers = boards.makeBoardToolHandlers(works);
  return [
    ...[
      slides.LIST_ASSETS_TOOL,
      slides.CREATE_SLIDES_TOOL,
      slides.READ_SLIDES_TOOL,
      slides.UPDATE_SLIDES_TOOL,
    ].map((tool) => ({ ...tool, handler: slideHandlers[tool.name] })),
    ...[docs.CREATE_DOC_TOOL, docs.READ_DOC_TOOL, docs.UPDATE_DOC_TOOL].map((tool) => ({
      ...tool,
      handler: docHandlers[tool.name],
    })),
    ...[sheets.CREATE_SHEET_TOOL, sheets.READ_SHEET_TOOL, sheets.UPDATE_SHEET_TOOL].map((tool) => ({
      ...tool,
      handler: sheetHandlers[tool.name],
    })),
    ...[boards.CREATE_BOARD_TOOL, boards.READ_BOARD_TOOL, boards.UPDATE_BOARD_TOOL].map((tool) => ({
      ...tool,
      handler: boardHandlers[tool.name],
    })),
    {
      ...source.PARTNER_SOURCE_READ_TOOL,
      handler: source.makePartnerSourceReadHandler({ store: partnerSourceStore }),
    },
    {
      ...delivery.WRITE_PARTNER_DELIVERABLE_TOOL,
      handler: delivery.makeWritePartnerDeliverableHandler(partnerDeliveryStore),
    },
    {
      ...workspace.WRITE_PARTNER_WORKSPACE_FILE_TOOL,
      handler: workspace.makeWritePartnerWorkspaceFileHandler(
        partnerCheckpointStore,
        partnerDeliveryStore,
      ),
    },
    {
      ...workspace.ROLLBACK_PARTNER_CHECKPOINT_TOOL,
      handler: workspace.makeRollbackPartnerCheckpointHandler(
        partnerCheckpointStore,
        partnerDeliveryStore,
      ),
    },
    {
      ...proposal.CREATE_FILE_PROPOSAL_TOOL,
      handler: proposal.makeFileProposalHandler(partnerFileProposalStore, 'create'),
    },
    {
      ...proposal.UPDATE_FILE_PROPOSAL_TOOL,
      handler: proposal.makeFileProposalHandler(partnerFileProposalStore, 'update'),
    },
    {
      ...helper.RUN_PARTNER_HELPER_TOOL,
      handler: helper.makeRunPartnerHelperHandler(partnerDeliveryStore),
    },
  ];
}

async function trustedPartnerState(host: HostSessionReader, sessionId: string) {
  const { session } = await (await host()).call('session.get', { sessionId });
  const markers = [
    session.surface,
    session.tag,
    session.profileId === 'kodax-space.partner' ? 'partner' : session.profileId,
  ];
  if (
    session.id !== sessionId ||
    !markers.includes('partner') ||
    markers.some((marker) => marker !== undefined && marker !== 'partner')
  )
    throw new Error('Partner identity changed.');
  const projectRoot = session.workspaceRoot ?? session.gitRoot;
  if (!projectRoot) throw new Error('Partner Session has no workspace identity.');
  const { kodaxHost } = await import('../host.js');
  const readSelection = async () =>
    kodaxHost.get(sessionId) ?? (await getSessionRuntimeStore().read(sessionId));
  const local = await readSelection();
  return {
    sessionId,
    projectRoot,
    expert: local?.partnerExpert,
    bindings: structuredClone(local?.partnerConnectors ?? []),
    readSelection,
    kodaxHost,
    host,
  };
}

async function connectorHostTools(
  state: Awaited<ReturnType<typeof trustedPartnerState>>,
): Promise<readonly Tool[]> {
  const { settings } = await (
    await state.host()
  ).call('session.settings.get', { sessionId: state.sessionId });
  let latestBindings = state.bindings;
  const connectorRuntime = await createPartnerConnectorRunRuntime(undefined, {
    sessionId: state.sessionId,
    projectRoot: state.projectRoot,
    surface: 'partner',
    bindings: state.bindings,
    permissionMode: settings.permissionMode ?? 'accept-edits',
    getCurrentBindings: () =>
      state.kodaxHost.get(state.sessionId)?.partnerConnectors ?? latestBindings,
  });
  return (connectorRuntime?.listRunTools?.('mcp') ?? []).map((tool) => ({
    ...tool,
    input_schema: tool.inputSchema,
    sideEffect:
      tool.sideEffect === 'readonly' || tool.sideEffect === 'reads-network'
        ? tool.sideEffect
        : 'mutates-state',
    handler: async (toolInput) => {
      latestBindings = [...((await state.readSelection())?.partnerConnectors ?? [])];
      const result = await connectorRuntime!.executeCapability!(
        'mcp',
        tool.capabilityId,
        toolInput,
      );
      return typeof result === 'string' ? result : JSON.stringify(result);
    },
  }));
}

/** The Host's limits (host-protocol/session.ts): agent profile instructions and all prompt entry text. */
const MAX_PROFILE_INSTRUCTIONS = 32_000;
const MAX_PROMPT_TEXT = 8_000;

/** Cuts at the last line that fits, so a list is never left with half an entry. */
function withinLimit(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.lastIndexOf('\n', limit);
  return text.slice(0, cut > 0 ? cut : limit);
}

export type PartnerSessionPolicy = HostCallParams<'session.policy.update'>['policy'];
export type PartnerInputPrompt = NonNullable<HostCallParams<'input.submit'>['prompt']>;

/**
 * The Partner preset as the Session policy (ADR-012): the persona of the selected expert with the
 * selected sources, its default Skill, and questions that wait for the person. Only trusted Main
 * state supplies it, never Product input. The Host reads it when a Run starts.
 */
export async function partnerSessionPolicy(
  host: HostSessionReader,
  sessionId: string,
): Promise<PartnerSessionPolicy> {
  const state = await trustedPartnerState(host, sessionId);
  if (state.expert) await getSpaceExpertCatalog().requireAvailable(state.expert);
  const { id, name, version, surface, instructions, verification } = buildPartnerAgentProfile(
    state.expert,
  );
  const sources = buildPartnerSourceSummary(await partnerSourceStore.list(sessionId));
  return {
    agentProfile: {
      id,
      name,
      version,
      surface,
      instructions: withinLimit(`${instructions}\n\n${sources}`, MAX_PROFILE_INSTRUCTIONS),
    },
    ...(state.expert?.useSkill !== false && state.expert?.expert.skillRef
      ? { defaultSkill: { name: state.expert.expert.skillRef } }
      : {}),
    interactions: 'wait',
    verification,
  };
}

/** The evidence recalled for one input, carried with that input alone. */
export async function partnerInputPrompt(
  host: HostSessionReader,
  sessionId: string,
  query: string,
): Promise<PartnerInputPrompt | undefined> {
  const state = await trustedPartnerState(host, sessionId);
  const evidence = await retrievePartnerEvidenceForTurn({
    surface: 'partner',
    automaticRecall: partnerKnowledgeFeatures.automaticRecall,
    sessionId,
    projectRoot: state.projectRoot,
    query,
    maxChars: MAX_PROMPT_TEXT,
  });
  const text = evidence?.overlay.trim();
  return text
    ? {
        context: [
          { key: 'partner-evidence', kind: 'reference', text: withinLimit(text, MAX_PROMPT_TEXT) },
        ],
      }
    : undefined;
}

/** The Partner and selected connector tools a Partner Session lends besides the Space tools. */
export async function partnerHostTools(
  host: HostSessionReader,
  sessionId: string,
): Promise<readonly Tool[]> {
  const state = await trustedPartnerState(host, sessionId);
  return [...partnerHostToolDefinitions(), ...(await connectorHostTools(state))];
}
