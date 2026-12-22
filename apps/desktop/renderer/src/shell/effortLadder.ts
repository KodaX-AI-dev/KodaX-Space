// Pure effort-ladder helpers shared by the picker and Runtime projections.

import {
  reasoningModeSchema,
  type ReasoningMode,
  type SessionProductView,
} from '@kodax-space/space-ipc-schema';

const UNKNOWN_CAPABILITY_ORDER: readonly ReasoningMode[] = ['auto', 'low', 'medium', 'high', 'xhigh', 'max'];

/** Preserve real SDK effort levels while accepting persisted Space aliases. */
export function sdkEffortToReasoningMode(effort: string): ReasoningMode | null {
  const normalized = reasoningModeSchema.safeParse(effort);
  if (!normalized.success) return null;
  switch (normalized.data) {
    case 'off':
    case 'none':
      return 'off';
    case 'quick':
      return 'low';
    case 'balanced':
      return 'medium';
    case 'deep':
      return 'max';
    case 'auto':
    case 'minimal':
    case 'low':
    case 'medium':
    case 'high':
    case 'xhigh':
    case 'max':
      return normalized.data;
    default:
      return normalized.data;
  }
}

/** Build an exact, provider-aware picker ladder without collapsing xhigh/max. */
export function visibleEffortLadder(
  supportedEfforts: readonly string[] | undefined,
  canDisableThinking?: boolean,
): readonly ReasoningMode[] {
  if (supportedEfforts === undefined) {
    return canDisableThinking !== false ? ['off', ...UNKNOWN_CAPABILITY_ORDER] : UNKNOWN_CAPABILITY_ORDER;
  }

  const visible: ReasoningMode[] = canDisableThinking ? ['off', 'auto'] : ['auto'];
  const seen = new Set<ReasoningMode>(visible);
  for (const effort of supportedEfforts) {
    const mode = sdkEffortToReasoningMode(effort);
    if (!mode || (mode === 'off' && !canDisableThinking) || seen.has(mode)) continue;
    seen.add(mode);
    visible.push(mode);
  }
  return visible;
}

type ReasoningResolution = NonNullable<NonNullable<SessionProductView['activity']>['reasoning']>;

/** Show the Host's last request observation only for the current provider, model and intent. */
export function matchingReasoningResolution(
  reported: ReasoningResolution | undefined, provider: string | null, model: string, intent: ReasoningMode,
): ReasoningResolution | undefined {
  return reported &&
    reported.provider.toLowerCase() === provider?.toLowerCase() &&
    reported.model === model && sdkEffortToReasoningMode(reported.requestedEffort) === intent
    ? reported : undefined;
}
