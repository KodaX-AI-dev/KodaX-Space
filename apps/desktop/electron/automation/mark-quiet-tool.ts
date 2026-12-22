// Controlled Host tool for F097 automations to end a quiet run cleanly via Host native endRun.

import type { AutomationSessionModeT } from '@kodax-space/space-ipc-schema';
import type { SpaceToolDefinition, SpaceToolHandler } from '../kodax/runtime/space-host-tools.js';
import { resolveSessionRunContext } from '../kodax/session-run-context.js';

export const AUTOMATION_QUIET_SIGNAL_REASON = 'automation_quiet';
const MAX_QUIET_REASON_CHARS = 512;

export const SPACE_AUTOMATION_MARK_QUIET_TOOL: SpaceToolDefinition = {
  name: 'space_automation_mark_quiet',
  sideEffect: 'readonly',
  planModeAllowed: true,
  scriptCallable: false,
  deferLoading: true,
  description:
    'Mark the current automation run as quiet (nothing actionable to report) and end the run cleanly without notifying the user.',
  input_schema: {
    type: 'object',
    properties: {
      reason: {
        type: 'string',
        description: 'Optional concise reason explaining why nothing needed attention.',
      },
    },
    additionalProperties: false,
  },
};

export interface SpaceAutomationMarkQuietDeps {
  readonly lookupAutomationSession?: (
    sessionId: string,
  ) =>
    | Promise<{ readonly sessionMode: AutomationSessionModeT } | null>
    | { readonly sessionMode: AutomationSessionModeT }
    | null;
  readonly archiveSession?: (sessionId: string) => Promise<void>;
}

async function defaultLookupAutomationSession(
  sessionId: string,
): Promise<{ readonly sessionMode: AutomationSessionModeT } | null> {
  const { lookupAutomationSessionForQuiet } = await import('../ipc/automation.js');
  return lookupAutomationSessionForQuiet(sessionId);
}

async function defaultArchiveQuietSession(sessionId: string): Promise<void> {
  const { archiveAutomationQuietSession } = await import('../ipc/automation.js');
  await archiveAutomationQuietSession(sessionId);
}

export function makeSpaceAutomationMarkQuietHandler(
  deps: SpaceAutomationMarkQuietDeps = {},
): SpaceToolHandler {
  return async (input, toolContext) => {
    const sessionId = resolveSessionRunContext(toolContext)?.sessionId ?? toolContext?.sessionId;
    if (!sessionId) {
      return {
        content: 'Error: space_automation_mark_quiet was called outside an active session.',
        isError: true,
      };
    }

    const lookup = deps.lookupAutomationSession ?? defaultLookupAutomationSession;
    const sessionInfo = await lookup(sessionId);
    if (!sessionInfo) {
      return {
        content: 'Error: space_automation_mark_quiet can only be called inside an automation session.',
        isError: true,
      };
    }

    if (sessionInfo.sessionMode === 'isolated') {
      const archive = deps.archiveSession ?? defaultArchiveQuietSession;
      try {
        await archive(sessionId);
      } catch (err) {
        console.warn(
          '[space_automation_mark_quiet] failed to archive quiet session before endRun:',
          err instanceof Error ? err.message : String(err),
        );
      }
    }

    const rawReason = typeof input.reason === 'string' ? input.reason.trim() : '';
    const reason =
      rawReason.length > MAX_QUIET_REASON_CHARS
        ? `${rawReason.slice(0, MAX_QUIET_REASON_CHARS - 1)}…`
        : rawReason;
    return {
      content: reason
        ? `Automation run marked quiet: ${reason}`
        : 'Automation run marked quiet.',
      endRun: { reason: AUTOMATION_QUIET_SIGNAL_REASON },
    };
  };
}
