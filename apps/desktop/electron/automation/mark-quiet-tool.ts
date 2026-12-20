// Controlled Host tool for F097 automations to end a quiet run cleanly via Host native endRun.

import type { SpaceToolDefinition, SpaceToolHandler } from '../kodax/runtime/space-host-tools.js';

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

export function makeSpaceAutomationMarkQuietHandler(): SpaceToolHandler {
  return async (input) => {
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
