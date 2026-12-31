import type { SessionProductView } from '@kodax-space/space-ipc-schema';

export function productStreamingProgress(
  activity: SessionProductView['activity'],
  activeRunId?: string,
) {
  if (!activity || activity.runId !== activeRunId) return undefined;
  if (activity.providerRetry) {
    const { attempt, maxAttempts } = activity.providerRetry;
    return { status: `Retrying ${attempt}/${maxAttempts}…` };
  }
  if (!activity.streaming) return undefined;
  const streaming = activity.streaming;
  return streaming.kind === 'thinking'
    ? { status: 'Thinking…', thinkingTokens: streaming.estimatedTokenCount }
    : {
        status: 'Receiving ' + streaming.toolName + '…',
        toolInputTokens: streaming.callId ? streaming.estimatedTokenCount : undefined,
      };
}
