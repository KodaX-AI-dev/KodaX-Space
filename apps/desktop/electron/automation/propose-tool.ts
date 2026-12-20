// Controlled Host tool `space_automation_propose` for in-chat F097 automation drafting (T6).

import type { SpaceToolDefinition } from '../kodax/runtime/space-host-tools.js';
import {
  resolveSessionRunContext,
  type SdkToolExecutionContextLike,
} from '../kodax/session-run-context.js';
import {
  assertNoCredentialFieldsInProposal,
  type AutomationProposalService,
} from './proposals.js';

type ProposeToolHandler = (
  input: Record<string, unknown>,
  context?: SdkToolExecutionContextLike,
) => Promise<string>;

export const SPACE_AUTOMATION_PROPOSE_TOOL: SpaceToolDefinition = {
  name: 'space_automation_propose',
  description: [
    'Propose creating or updating a persistent cross-session KodaX Space Automation (F097) for explicit user review and confirmation.',
    'Supports 1-10 triggers across all 6 kinds: schedule (daily/weekdays/weekly), timer (interval with optional active window), once (one-shot ISO timestamp), watch (local directory or file_tail), feed (RSS/Atom), and data_watch (HTTP JSONPath/regex/text_lines condition).',
    'Never include credentials, API keys, tokens, cookies, or auth headers (rejected with E_NOAI_CREDENTIAL_BOUNDARY). Tier 0 cloud metadata URLs are permanently blocked; local/LAN URLs are highlighted to the user with a warning.',
    'This tool NEVER writes to storage silently — it validates the draft and opens a trusted confirmation card in KodaX Space where the user must click Confirm to apply.',
  ].join('\n'),
  sideEffect: 'mutates-state',
  planModeAllowed: false,
  scriptCallable: false,
  deferLoading: true,
  input_schema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['create', 'update'],
        description: 'Defaults to "create". Use "update" with targetDefinitionId to revise an existing automation.',
      },
      targetDefinitionId: {
        type: 'string',
        description: 'Required when action is "update".',
      },
      summary: {
        type: 'string',
        maxLength: 280,
        description: 'Short user-facing explanation of what this automation will monitor or produce.',
      },
      name: { type: 'string', minLength: 1, maxLength: 120 },
      prompt: { type: 'string', minLength: 1, maxLength: 32_000 },
      projectRoot: {
        type: 'string',
        description: 'Optional absolute project path; defaults to the active session project.',
      },
      surface: {
        type: 'string',
        enum: ['code', 'partner'],
        description: 'Optional target surface; defaults to the active session surface.',
      },
      enabled: { type: 'boolean' },
      sessionMode: { type: 'string', enum: ['isolated', 'reuse_dedicated'] },
      continuityRuns: { type: 'integer', minimum: 0, maximum: 3 },
      toolProfile: {
        type: 'string',
        enum: ['monitor_readonly', 'report_writer', 'full_automation'],
      },
      permissionMode: {
        type: 'string',
        enum: ['plan', 'accept-edits', 'auto', 'full-access'],
      },
      missedRun: { type: 'string', enum: ['skip', 'run-once'] },
      overlap: { type: 'string', enum: ['skip', 'serialize'] },
      budget: {
        type: 'object',
        description: 'Optional per-run execution limits (maxIter, maxDurationMs, maxTokens).',
        properties: {
          maxIter: { type: 'integer', minimum: 1, maximum: 200 },
          maxDurationMs: { type: 'integer', minimum: 1000, maximum: 3_600_000 },
          maxTokens: { type: 'integer', minimum: 256, maximum: 2_000_000 },
        },
        additionalProperties: false,
      },
      triggers: {
        type: 'array',
        maxItems: 10,
        description: '1-10 triggers (schedule, timer, once, watch, feed, or data_watch).',
        items: { type: 'object' },
      },
    },
  },
};

export interface SpaceAutomationProposeHandlerDeps {
  readonly proposals?: AutomationProposalService;
}

async function resolveDefaultProposalService(): Promise<AutomationProposalService> {
  const { getSharedAutomationProposalService } = await import('../ipc/automation.js');
  return getSharedAutomationProposalService();
}

export function makeSpaceAutomationProposeHandler(
  deps: SpaceAutomationProposeHandlerDeps = {},
): ProposeToolHandler {
  return async (input, toolContext) => {
    const context = resolveSessionRunContext(toolContext);
    if (!context) {
      return 'Error: space_automation_propose was called outside an active Space run.';
    }
    if (context.permissionMode === 'plan' || context.taskSurface === 'plan') {
      return 'Error: space_automation_propose is unavailable in Plan Mode. Exit Plan Mode before proposing an automation.';
    }
    try {
      assertNoCredentialFieldsInProposal(input);
      const service = deps.proposals ?? (await resolveDefaultProposalService());
      const proposal = await service.propose({
        sessionId: context.sessionId,
        surface: context.surface,
        projectRoot: context.projectRoot,
        rawInput: input,
      });
      return JSON.stringify({
        status: 'proposed',
        proposalId: proposal.proposalId,
        action: proposal.action,
        name: proposal.draft.name,
        surface: proposal.surface,
        projectRoot: proposal.projectRoot,
        toolProfile: proposal.draft.toolProfile,
        permissionMode: proposal.draft.permissionMode,
        ...(proposal.draft.budget ? { budget: proposal.draft.budget } : {}),
        triggerCount: proposal.draft.triggers.length,
        triggerSummary: proposal.triggerSummary,
        nextRuns: proposal.nextRuns,
        localOrLanUrls: proposal.localOrLanUrls,
        message:
          'A trusted automation preview and confirmation card is now shown in KodaX Space. Wait for the user to review and explicitly click Confirm before it takes effect.',
      });
    } catch (error) {
      return `Error: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
}
