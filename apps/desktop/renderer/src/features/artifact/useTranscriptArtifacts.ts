import { useMemo } from 'react';
import { useProductToolCalls } from '../session/productTools.js';
import { collectTransientArtifacts, type TransientArtifactSnapshot } from './transientArtifact';

const ARTIFACT_TOOLS: ReadonlySet<string> = new Set(['create_artifact']);

/**
 * Transient (transcript-only) artifacts for a session, minted by its `create_artifact` tool calls.
 * The list only changes when such a call starts or ends, so streamed text does not rescan it.
 */
export function useTranscriptArtifacts(
  sessionId: string | null,
): readonly TransientArtifactSnapshot[] {
  const calls = useProductToolCalls(sessionId, 'session', ARTIFACT_TOOLS);
  return useMemo(() => collectTransientArtifacts(calls), [calls]);
}
