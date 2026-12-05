import type { HostCallParams, HostToolHandler, KodaXHostClient } from '@kodax-ai/kodax/client';

import {
  CREATE_ARTIFACT_TOOL,
  makeCreateArtifactHandler,
} from '../../artifact/create-artifact-tool.js';
import {
  CREATE_OFFICE_ARTIFACT_TOOL,
  makeCreateOfficeArtifactHandler,
} from '../../artifact/office-artifact-tool.js';
import { artifactStore } from '../../artifact/store.js';
import { pushToRenderer } from '../../ipc/push.js';
import {
  SPACE_CONTROL_APPLY_TOOL,
  SPACE_CONTROL_INSPECT_TOOL,
  isSpaceControlToolExposureEnabled,
  makeSpaceControlApplyHandler,
  makeSpaceControlInspectHandler,
} from '../../space-control/tools.js';
import { withSessionRunContext, type SdkToolExecutionContextLike } from '../session-run-context.js';
import { buildSpaceManual } from '../space-manual-topics.js';

export type SpaceToolDefinition = {
  readonly name: string;
  readonly description: string;
  readonly sideEffect: 'readonly' | 'reads-network' | 'mutates-state';
  readonly planModeAllowed?: boolean;
  readonly input_schema: Readonly<Record<string, unknown>>;
};

/** Reaches the v2 Host for Session and Run reads. */
export type HostSessionReader = () => Promise<Pick<KodaXHostClient<'local'>, 'call'>>;

export type SpaceToolHandler = (
  input: Record<string, unknown>,
  context?: SdkToolExecutionContextLike,
) => Promise<string>;

export type SpaceHostToolDescriptor = Extract<
  HostCallParams<'lease.register'>,
  { kind: 'host_tool' }
>['tools'][number];

function descriptor(definition: SpaceToolDefinition): SpaceHostToolDescriptor {
  return {
    name: definition.name,
    description: definition.description,
    inputSchema: { ...definition.input_schema },
    sideEffect:
      definition.sideEffect === 'readonly' ||
      (definition.sideEffect === 'reads-network' && definition.planModeAllowed === true)
        ? 'none'
        : 'non_idempotent',
  };
}

export function spaceHostToolDescriptors(): readonly SpaceHostToolDescriptor[] {
  const definitions: SpaceToolDefinition[] = [
    CREATE_ARTIFACT_TOOL,
    CREATE_OFFICE_ARTIFACT_TOOL,
    {
      name: 'space_manual',
      sideEffect: 'readonly',
      description:
        'Read the KodaX Space product manual. Use this for Space UI, providers, shortcuts, settings, workflows, and product usage questions; kodax_manual covers the underlying SDK/CLI.',
      input_schema: {
        type: 'object',
        properties: { topic: { type: 'string' }, query: { type: 'string' } },
      },
    },
  ];
  if (isSpaceControlToolExposureEnabled()) {
    definitions.push(SPACE_CONTROL_INSPECT_TOOL, SPACE_CONTROL_APPLY_TOOL);
  }
  return definitions.map(descriptor);
}

function buildHandlers(): Readonly<Record<string, SpaceToolHandler>> {
  const handlers: Record<string, SpaceToolHandler> = {
    space_manual: async (input) => {
      const sdk = await import('@kodax-ai/kodax/coding');
      const manual = buildSpaceManual(sdk);
      const result = sdk.resolveKodaXManual(
        {
          topic: typeof input.topic === 'string' ? input.topic : undefined,
          query: typeof input.query === 'string' ? input.query : undefined,
        },
        {
          productName: manual.productName,
          baseTopics: manual.baseTopics,
          extraTopics: manual.topics,
        },
      );
      return [
        `# ${result.title}`,
        result.content,
        result.topics.length ? `Topics: ${JSON.stringify(result.topics)}` : '',
        result.nextTopics.length ? `Related topics: ${result.nextTopics.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');
    },
    [CREATE_ARTIFACT_TOOL.name]: makeCreateArtifactHandler({
      store: artifactStore,
      notifyChanged: (payload) => pushToRenderer('artifact.changed', payload),
    }),
    [CREATE_OFFICE_ARTIFACT_TOOL.name]: makeCreateOfficeArtifactHandler({
      store: artifactStore,
      notifyChanged: (payload) => pushToRenderer('artifact.changed', payload),
    }),
  };
  if (isSpaceControlToolExposureEnabled()) {
    handlers[SPACE_CONTROL_INSPECT_TOOL.name] = makeSpaceControlInspectHandler();
    handlers[SPACE_CONTROL_APPLY_TOOL.name] = makeSpaceControlApplyHandler();
  }
  return handlers;
}

interface SpaceToolCall {
  readonly callId: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly input: Record<string, unknown>;
}

type ToolImplementations = Readonly<Record<string, SpaceToolHandler>>;

function toolImplementations(
  extra: readonly (SpaceToolDefinition & { readonly handler: SpaceToolHandler })[],
): ToolImplementations {
  return {
    ...buildHandlers(),
    ...Object.fromEntries(extra.map((tool) => [tool.name, tool.handler])),
  };
}

/** Runs one call in the Session's own project and permission context. */
async function runSpaceTool(
  implementation: SpaceToolHandler,
  call: SpaceToolCall,
  host: HostSessionReader,
  runSessionId: (runId: string) => Promise<string>,
): Promise<{ content: string }> {
  const client = await host();
  const { sessionId } = call;
  const [{ session }, runSession, { settings }] = await Promise.all([
    client.call('session.get', { sessionId }),
    runSessionId(call.runId),
    client.call('session.settings.get', { sessionId }),
  ]);
  if (runSession !== sessionId) {
    return { content: 'Error: Space host tool is not authorized for this run.' };
  }
  const projectRoot = session.workspaceRoot ?? session.gitRoot;
  if (!projectRoot) return { content: 'Error: Coder session has no trusted project root.' };
  const surface =
    session.surface === 'partner' || session.profileId === 'kodax-space.partner'
      ? 'partner'
      : 'code';
  const context = {
    sessionId,
    toolCallId: call.callId,
    taskSurface: settings.permissionMode === 'plan' ? ('plan' as const) : ('repl' as const),
    executionCwd: session.executionCwd ?? projectRoot,
    gitRoot: session.gitRoot ?? projectRoot,
    agentProfile: { surface },
  } as SdkToolExecutionContextLike;
  return withSessionRunContext(
    {
      sessionId,
      projectRoot,
      surface,
      permissionMode: settings.permissionMode,
      toolCallId: call.callId,
      taskSurface: context.taskSurface,
    },
    async () => ({ content: await implementation({ ...call.input }, context) }),
  );
}

/** One result per call id, so a call sent again is not run twice. */
function onceByCall() {
  const results = new Map<string, Promise<{ content: string }>>();
  return (callId: string, run: () => Promise<{ content: string }>) => {
    const existing = results.get(callId);
    if (existing) return existing;
    const pending = run();
    results.set(callId, pending);
    // Bound memory without compromising retry idempotency for recent calls.
    if (results.size > 1_000) results.delete(results.keys().next().value as string);
    return pending;
  };
}

/** The Space tools as a v2 host tool lease: what to register and how to answer its calls. */
export function spaceHostToolLease(
  host: HostSessionReader,
  extra: readonly (SpaceToolDefinition & { readonly handler: SpaceToolHandler })[] = [],
): { readonly tools: readonly SpaceHostToolDescriptor[]; readonly answer: HostToolHandler } {
  const implementations = toolImplementations(extra);
  const once = onceByCall();
  const runSessionId = async (runId: string) =>
    (await (await host()).call('run.get', { runId })).run.sessionId;
  return {
    tools: [...spaceHostToolDescriptors(), ...extra.map(descriptor)],
    answer: async (call) => {
      const implementation = implementations[call.tool];
      if (!implementation) throw new Error(`Space lends no tool named ${call.tool}.`);
      return once(call.callId, () => runSpaceTool(implementation, call, host, runSessionId));
    },
  };
}
