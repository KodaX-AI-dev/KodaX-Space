import { createHash } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { ChannelOutput } from '@kodax-space/space-ipc-schema';
import {
  readHostImage,
  type HostBlobReader,
} from '../../../apps/desktop/electron/kodax/runtime/host-image.js';

type ImageSummary = { width: number; height: number; sha256: string };

export function visualComparison(text: string) {
  let result: {
    matches?: unknown;
    quarters?: Record<string, { data?: unknown; image?: unknown }>;
  } | null;
  try {
    result = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { differencesCorrect: false };
  }
  const quarter = (key: string) => {
    const row = result?.quarters?.[key];
    return {
      data: typeof row?.data === 'number' ? row.data : null,
      image: typeof row?.image === 'number' ? row.image : null,
    };
  };
  const comparison = {
    matches: typeof result?.matches === 'boolean' ? result.matches : null,
    quarters: { Q1: quarter('Q1'), Q2: quarter('Q2'), Q3: quarter('Q3') },
  };
  return {
    comparison,
    differencesCorrect: isDeepStrictEqual(comparison, {
      matches: false,
      quarters: {
        Q1: { data: 42, image: 13 },
        Q2: { data: 57, image: 26 },
        Q3: { data: 68, image: 39 },
      },
    }),
  };
}
export interface VisualEvidence {
  explicitSkillRequested: boolean;
  skillInvocation?: boolean;
  skillBodyReturned?: boolean;
  configuredRequests?: boolean;
  report?: ImageSummary;
  hostImage?: ImageSummary;
  exactReportRead?: boolean;
  initialImageSha256?: string;
  differencesCorrect?: boolean;
  htmlValuesMatch?: boolean;
}

export function visualChecks(evidence: VisualEvidence) {
  const { report, hostImage } = evidence;
  return {
    skillInvocation: evidence.skillInvocation === true,
    skillBodyReturned: evidence.skillBodyReturned === true,
    configuredRequests: evidence.configuredRequests === true,
    reportSize: report?.width === 960 && report.height === 540,
    exactReportRead: evidence.exactReportRead === true,
    hostBytes:
      !!report &&
      hostImage?.sha256 === report.sha256 &&
      hostImage.width === 960 &&
      hostImage.height === 540,
    ...(evidence.explicitSkillRequested
      ? {
          unchanged: !!report && report.sha256 === evidence.initialImageSha256,
          differencesCorrect: evidence.differencesCorrect === true,
        }
      : { htmlValuesMatch: evidence.htmlValuesMatch === true }),
  };
}

type RequestFact = Extract<
  ChannelOutput<'session.executionFacts'>,
  { kind: 'requests' }
>['items'][number];

function belongsToRun(target: RequestFact['target'], runId?: string) {
  return (
    !!runId &&
    (target.kind === 'run'
      ? target.runId === runId
      : target.kind === 'actor_turn' && target.parentRunId === runId)
  );
}

export function visualRequests(
  facts: readonly Pick<
    RequestFact,
    | 'provider'
    | 'model'
    | 'fallback'
    | 'target'
    | 'state'
    | 'dispatch'
    | 'boundary'
    | 'wireObservation'
  >[],
  configured: { provider: string; model: string },
  runId?: string,
) {
  const requests = facts.map(
    ({ provider, model, fallback, target, state, dispatch, boundary, wireObservation }) => ({
      configured: provider === configured.provider && model === configured.model,
      forRun: belongsToRun(target, runId),
      fallback,
      state,
      dispatch,
      boundary,
      wireObservation,
    }),
  );
  return {
    requests,
    configuredRequests:
      requests.every((row) => row.configured && !row.fallback) &&
      requests.some(
        (row) =>
          row.forRun &&
          row.boundary === 'physical_attempt' &&
          row.dispatch === 'dispatched' &&
          row.state === 'succeeded',
      ),
    imageInRequest: 'unverified',
  };
}

// A later failed probe or cleanup must never replace the original failure.
// Only stage names are safe for persistence, including when IPC errors contain user text.
export async function collectVisualEvidence(
  evidence: { failures: string[] },
  steps: Record<string, () => Promise<void>>,
) {
  const errors: unknown[] = [];
  for (const [stage, step] of Object.entries(steps)) {
    try {
      await step();
    } catch (error) {
      evidence.failures.push(stage);
      errors.push(error);
    }
  }
  if (errors.length) throw errors[0];
}

interface HistoryCall {
  name: string;
  status: string;
  inputText?: string;
  text: string;
}

function targetsVisualReview(call: HistoryCall) {
  if (call.name !== 'skill' && call.name !== 'tool_call') return false;
  let input: unknown = JSON.parse(call.inputText ?? '{}');
  if (call.name === 'tool_call') {
    const bridge = input as Record<string, unknown> | null;
    const name = bridge?.name ?? bridge?.tool_name;
    if (typeof name !== 'string' || name.trim() !== 'skill') return false;
    input = bridge?.input ?? bridge?.arguments;
  }
  const skill = (input as { skill?: unknown } | null)?.skill;
  return typeof skill === 'string' && /^\/?(?:skill:)?visual-review$/.test(skill.trim());
}

export async function visualSkillEvidence(calls: HistoryCall[]) {
  const { getDefaultSkillPaths, loadFullSkill } = await import('@kodax-ai/kodax/skills');
  const root = path.join(getDefaultSkillPaths().builtinPath, 'visual-review');
  const skill = await loadFullSkill(root, 'builtin');
  if (!skill?.content.trim()) throw new Error('Missing visual-review builtin.');
  const body = skill.content.replaceAll('\r\n', '\n').trim();
  const attempts = calls.filter(targetsVisualReview);
  return {
    skillInvocation: attempts.length > 0,
    builtinBodySha256: createHash('sha256').update(body).digest('hex'),
    skillBodyReturned: attempts.some(({ status, text }) => {
      const result = text.replaceAll('\r\n', '\n').trim();
      return status === 'success' && ('\n' + result + '\n').includes('\n' + body + '\n');
    }),
  };
}

export async function visualReviewProvider(provider: string, optIn: string | undefined) {
  if (optIn !== '1') return;
  const { KODAX_PROVIDER_SNAPSHOTS } = await import('@kodax-ai/kodax/llm');
  return Object.entries(KODAX_PROVIDER_SNAPSHOTS).find(
    ([id, entry]) => id === provider && entry.capabilityProfile.transport !== 'cli-bridge',
  )?.[0];
}

export async function readReportPng(read: HostBlobReader, blobId: string, expectedSha256: string) {
  const image = await readHostImage(read, blobId);
  const bytes = Buffer.from(image.bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (image.mediaType !== 'image/png' || sha256 !== expectedSha256)
    throw new Error('Host image does not match the final PNG.');
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    sha256,
    bytes: bytes.length,
  };
}

export interface TranscriptImage {
  toolId: string;
  path: string;
  mediaType?: string;
  sourceKey?: string;
  readId?: string;
  sha256?: string;
}

type ToolFact = Extract<
  ChannelOutput<'session.executionFacts'>,
  { kind: 'tools' }
>['items'][number];

// A script's result belongs to the cell, but its visual observation belongs to the read leaf.
export function findReportRead(
  images: TranscriptImage[],
  tools: readonly Pick<ToolFact, 'toolId' | 'name' | 'state' | 'target' | 'result'>[],
  reportPath: string,
  sha256: string,
  runId?: string,
) {
  const succeeded = (id: string | undefined, name: string) =>
    tools.some(
      (tool) =>
        belongsToRun(tool.target, runId) &&
        tool.toolId === id &&
        tool.name === name &&
        tool.state === 'completed' &&
        tool.result === 'succeeded',
    );
  return images.findLast(
    (image) =>
      image.mediaType === 'image/png' &&
      image.sourceKey === 'read:' + reportPath &&
      image.sha256 === sha256 &&
      succeeded(image.readId, 'read') &&
      (image.toolId === image.readId || succeeded(image.toolId, 'script_exec')),
  );
}
