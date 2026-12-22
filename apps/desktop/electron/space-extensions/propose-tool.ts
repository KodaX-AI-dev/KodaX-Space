import { spaceExtensionCommandIconSchema } from '@kodax-space/space-ipc-schema';
import {
  resolveSessionRunContext,
  type SdkToolExecutionContextLike,
  type SessionRunContext,
} from '../kodax/session-run-context.js';
import type { SpaceExtensionProposalService } from './proposals.js';
import { getSpaceExtensionProposalService } from './runtime.js';

type ToolHandler = (
  input: Record<string, unknown>,
  context?: SdkToolExecutionContextLike,
) => Promise<string>;

async function resolveAuthoritativeContext(
  context: NonNullable<ReturnType<typeof resolveSessionRunContext>>,
): Promise<SessionRunContext | undefined> {
  const { kodaxHost } = await import('../kodax/host.js');
  const session = kodaxHost.get(context.sessionId);
  if (!session) return undefined;
  const normalize = (value: string): string => {
    const normalized = value.replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  };
  if (
    session.surface !== context.surface ||
    normalize(session.projectRoot) !== normalize(context.projectRoot)
  ) {
    return undefined;
  }
  return context;
}

const ICON_ENUM = [...spaceExtensionCommandIconSchema.options];

export const SPACE_EXTENSION_PROPOSE_TOOL = {
  name: 'space_extension_propose',
  description: [
    'Propose a declarative KodaX Space UI Extension (hostApiVersion 5 or 6) for live user preview and one-click installation.',
    'Use this when the user asks to add custom composer quick-action buttons, "More" menu groups, or Command Palette shortcuts in KodaX Space without editing source code.',
    'The host validates the manifest strictly, opens a trusted preview & confirmation dialog in KodaX Space, and NEVER installs or enables the extension silently — the user must click Install or Install & Enable.',
    'Rules: composer.insertText templates cannot start with "/" or "!" and are capped at 2000 chars / 6 KiB UTF-8; max 32 commands, 16 quick actions, 4 menus, 32 commandPalette entries. Use space_manual topic "space-ui-extensions" for full details.',
  ].join('\n'),
  sideEffect: 'mutates-state' as const,
  planModeAllowed: false,
  scriptCallable: false,
  deferLoading: true,
  input_schema: {
    type: 'object',
    additionalProperties: false,
    required: ['manifest'],
    properties: {
      summary: {
        type: 'string',
        maxLength: 280,
        description: 'Short user-facing summary of what UI controls this extension adds.',
      },
      manifest: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'name', 'version', 'commands', 'contributes'],
        properties: {
          formatVersion: { type: 'integer', enum: [1] },
          hostApiVersion: {
            type: 'integer',
            enum: [5, 6],
            description:
              '5 for composer.insertText quick actions; 6 when at least one command uses composer.prepareSkill.',
          },
          id: {
            type: 'string',
            pattern: '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$',
            description: 'Unique lowercase reverse-DNS extension ID (e.g. "user.sales-shortcuts").',
          },
          name: { type: 'string', minLength: 1, maxLength: 80 },
          description: { type: 'string', maxLength: 280 },
          version: {
            type: 'string',
            pattern: '^\\d+\\.\\d+\\.\\d+(?:-[0-9A-Za-z.-]+)?$',
            description: 'Semver version such as "0.1.0".',
          },
          requiredHostCapabilities: {
            type: 'array',
            items: { type: 'string', enum: ['spaceUiQuickActionsV1', 'spaceSkillDraftV1'] },
          },
          commands: {
            type: 'array',
            minItems: 1,
            maxItems: 32,
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'title', 'action'],
              properties: {
                id: { type: 'string', pattern: '^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$' },
                title: { type: 'string', minLength: 1, maxLength: 32 },
                description: { type: 'string', maxLength: 160 },
                icon: { type: 'string', enum: ICON_ENUM },
                surfaces: {
                  type: 'array',
                  minItems: 1,
                  maxItems: 2,
                  items: { type: 'string', enum: ['code', 'partner'] },
                },
                action: {
                  oneOf: [
                    {
                      type: 'object',
                      additionalProperties: false,
                      required: ['type', 'text'],
                      properties: {
                        type: { type: 'string', enum: ['composer.insertText'] },
                        text: {
                          type: 'string',
                          minLength: 1,
                          maxLength: 2000,
                          description: 'Editable prompt draft inserted into composer. Must not start with "/" or "!".',
                        },
                      },
                    },
                    {
                      type: 'object',
                      additionalProperties: false,
                      required: ['type', 'target', 'text'],
                      properties: {
                        type: { type: 'string', enum: ['composer.prepareSkill'] },
                        target: {
                          type: 'object',
                          additionalProperties: false,
                          required: ['kind', 'provider', 'key'],
                          properties: {
                            kind: { type: 'string', enum: ['skill'] },
                            provider: { type: 'string' },
                            key: { type: 'string' },
                          },
                        },
                        text: { type: 'string', minLength: 1, maxLength: 2000 },
                      },
                    },
                  ],
                },
              },
            },
          },
          contributes: {
            type: 'object',
            additionalProperties: false,
            properties: {
              composerQuickActions: {
                type: 'array',
                maxItems: 16,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['command'],
                  properties: {
                    command: { type: 'string' },
                    surfaces: {
                      type: 'array',
                      minItems: 1,
                      maxItems: 2,
                      items: { type: 'string', enum: ['code', 'partner'] },
                    },
                  },
                },
              },
              composerMenus: {
                type: 'array',
                maxItems: 4,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['id', 'title', 'commands'],
                  properties: {
                    id: { type: 'string' },
                    title: { type: 'string', minLength: 1, maxLength: 24 },
                    surfaces: {
                      type: 'array',
                      minItems: 1,
                      maxItems: 2,
                      items: { type: 'string', enum: ['code', 'partner'] },
                    },
                    commands: { type: 'array', minItems: 1, maxItems: 16, items: { type: 'string' } },
                  },
                },
              },
              commandPalette: {
                type: 'array',
                maxItems: 32,
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['command'],
                  properties: {
                    command: { type: 'string' },
                    surfaces: {
                      type: 'array',
                      minItems: 1,
                      maxItems: 2,
                      items: { type: 'string', enum: ['code', 'partner'] },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

export interface SpaceExtensionProposeHandlerDeps {
  readonly proposals?: SpaceExtensionProposalService;
  readonly resolveContext?: (
    context: NonNullable<ReturnType<typeof resolveSessionRunContext>>,
  ) => Promise<SessionRunContext | undefined>;
}

export function makeSpaceExtensionProposeHandler(
  deps: SpaceExtensionProposeHandlerDeps = {},
): ToolHandler {
  return async (input, toolContext) => {
    const runContext = resolveSessionRunContext(toolContext);
    if (!runContext) {
      return 'Error: space_extension_propose was called outside an active Space run.';
    }
    const context = await (deps.resolveContext ?? resolveAuthoritativeContext)(runContext);
    if (!context) {
      return 'Error: active Space session identity no longer matches this tool call.';
    }
    if (context.permissionMode === 'plan') {
      return 'Error: space_extension_propose is unavailable in Plan Mode. Exit Plan Mode or ask the user to confirm.';
    }
    const service = deps.proposals ?? getSpaceExtensionProposalService();
    try {
      const proposal = await service.propose({
        sessionId: context.sessionId,
        manifest: input.manifest,
        summary: typeof input.summary === 'string' ? input.summary : undefined,
      });
      return JSON.stringify({
        status: 'proposed',
        proposalId: proposal.proposalId,
        id: proposal.manifest.id,
        name: proposal.manifest.name,
        version: proposal.manifest.version,
        hostApiVersion: proposal.manifest.hostApiVersion,
        commandCount: proposal.manifest.commands.length,
        quickActionCount: proposal.manifest.contributes.composerQuickActions.length,
        menuCount: proposal.manifest.contributes.composerMenus.length,
        commandPaletteCount: proposal.manifest.contributes.commandPalette.length,
        isReplace: proposal.inspection.replace !== undefined,
        message:
          'A trusted preview and installation confirmation card is now shown in KodaX Space. Wait for the user to review and click Install or Install & Enable.',
      });
    } catch (error) {
      return `Error: ${error instanceof Error ? error.message : String(error)}`;
    }
  };
}
