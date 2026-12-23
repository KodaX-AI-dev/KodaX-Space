import type {
  HostCallParams,
  HostToolCallContext,
  HostToolHandler,
  KodaXHostClient,
} from '@kodax-ai/kodax/client';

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
import {
  SPACE_AUTOMATION_MARK_QUIET_TOOL,
  makeSpaceAutomationMarkQuietHandler,
  type SpaceAutomationMarkQuietDeps,
} from '../../automation/mark-quiet-tool.js';
import {
  SPACE_AUTOMATION_PROPOSE_TOOL,
  makeSpaceAutomationProposeHandler,
} from '../../automation/propose-tool.js';
import {
  SPACE_EXTENSION_PROPOSE_TOOL,
  makeSpaceExtensionProposeHandler,
} from '../../space-extensions/propose-tool.js';
import { withSessionRunContext, type SdkToolExecutionContextLike } from '../session-run-context.js';
import { buildSpaceManual } from '../space-manual-topics.js';

export type SpaceToolDefinition = {
  readonly name: string;
  readonly description: string;
  readonly sideEffect: 'readonly' | 'reads-network' | 'mutates-state';
  readonly planModeAllowed?: boolean;
  /** ADR-101 (FEATURE_330): set false for UI/window-driving tools that must not run in script cells. */
  readonly scriptCallable?: boolean;
  /** ADR-105 (FEATURE_334): defer schema from Turn 1 until requested via tool_search. */
  readonly deferLoading?: boolean;
  /** ADR-107 (FEATURE_337): optional per-tool host-tool lease timeout ceiling in milliseconds. */
  readonly timeoutMs?: number;
  /** ADR-113 (`kodax/2` rev 11): optional JSON Schema describing structured JSON outputs for typed Script `Leaf<T>`. */
  readonly outputSchema?: Readonly<Record<string, unknown>>;
  /** ADR-113 (`kodax/2` rev 11): optional stateful resource key; tools sharing a scope execute serially in both direct and script modes. */
  readonly serialScope?: string;
  readonly input_schema: Readonly<Record<string, unknown>>;
};

/** Reaches the v2 Host for Session and Run reads. */
export type HostSessionReader = () => Promise<Pick<KodaXHostClient<'local'>, 'call'>>;

export interface SpaceToolStructuredResult {
  readonly content: string;
  readonly isError?: boolean;
  /** ADR-113 (`kodax/2` rev 11): when true with isError: true on a serialScope tool, halts remaining same-scope calls. */
  readonly haltSerialScope?: boolean;
  readonly endRun?: { readonly reason?: string };
}

export type SpaceToolHandlerResult = string | SpaceToolStructuredResult;

export type SpaceToolHandler = (
  input: Record<string, unknown>,
  context?: SdkToolExecutionContextLike,
) => Promise<SpaceToolHandlerResult>;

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
    ...(definition.scriptCallable !== undefined
      ? { scriptCallable: definition.scriptCallable }
      : {}),
    ...(definition.deferLoading !== undefined ? { deferLoading: definition.deferLoading } : {}),
    ...(definition.timeoutMs !== undefined ? { timeoutMs: definition.timeoutMs } : {}),
    ...(definition.outputSchema !== undefined
      ? { outputSchema: { ...definition.outputSchema } }
      : {}),
    ...(definition.serialScope !== undefined ? { serialScope: definition.serialScope } : {}),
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
    definitions.push(
      // ADR-101: Space Control drives desktop window/UI state and must remain directly callable.
      { ...SPACE_CONTROL_INSPECT_TOOL, scriptCallable: false },
      { ...SPACE_CONTROL_APPLY_TOOL, scriptCallable: false },
    );
  }
  definitions.push(
    SPACE_EXTENSION_PROPOSE_TOOL,
    SPACE_AUTOMATION_PROPOSE_TOOL,
    SPACE_AUTOMATION_MARK_QUIET_TOOL,
  );
  return definitions.map(descriptor);
}

export interface SpaceHostToolLeaseOptions {
  readonly markQuietDeps?: SpaceAutomationMarkQuietDeps;
}

function buildHandlers(
  options?: SpaceHostToolLeaseOptions,
): Readonly<Record<string, SpaceToolHandler>> {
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
  handlers[SPACE_EXTENSION_PROPOSE_TOOL.name] = makeSpaceExtensionProposeHandler();
  handlers[SPACE_AUTOMATION_PROPOSE_TOOL.name] = makeSpaceAutomationProposeHandler();
  handlers[SPACE_AUTOMATION_MARK_QUIET_TOOL.name] = makeSpaceAutomationMarkQuietHandler(
    options?.markQuietDeps,
  );
  return handlers;
}

interface SpaceToolCall {
  readonly callId: string;
  readonly toolCallId?: string;
  readonly sessionId: string;
  readonly runId: string;
  readonly input: Record<string, unknown>;
}

type ToolImplementations = Readonly<Record<string, SpaceToolHandler>>;

function toolImplementations(
  extra: readonly (SpaceToolDefinition & { readonly handler: SpaceToolHandler })[],
  options?: SpaceHostToolLeaseOptions,
): ToolImplementations {
  return {
    ...buildHandlers(options),
    ...Object.fromEntries(extra.map((tool) => [tool.name, tool.handler])),
  };
}

/** Runs one call in the Session's own project and permission context. */
async function runSpaceTool(
  implementation: SpaceToolHandler,
  call: SpaceToolCall,
  callContext: HostToolCallContext | undefined,
  host: HostSessionReader,
  runSessionId: (runId: string) => Promise<string>,
): Promise<SpaceToolStructuredResult> {
  const signal = callContext?.signal;
  if (signal?.aborted) {
    return { content: 'Error: Space host tool call was cancelled.', isError: true };
  }
  const client = await host();
  const { sessionId } = call;
  const [{ session }, runSession, { settings }] = await Promise.all([
    client.call('session.get', { sessionId }),
    runSessionId(call.runId),
    client.call('session.settings.get', { sessionId }),
  ]);
  if (signal?.aborted) {
    return { content: 'Error: Space host tool call was cancelled.', isError: true };
  }
  if (runSession !== sessionId) {
    return { content: 'Error: Space host tool is not authorized for this run.', isError: true };
  }
  const projectRoot = session.workspaceRoot ?? session.gitRoot;
  if (!projectRoot) {
    return { content: 'Error: Coder session has no trusted project root.', isError: true };
  }
  const surface =
    session.surface === 'partner' || session.profileId === 'kodax-space.partner'
      ? 'partner'
      : 'code';
  const correlatedToolCallId = call.toolCallId ?? call.callId;
  const context = {
    sessionId,
    toolCallId: correlatedToolCallId,
    taskSurface: settings.permissionMode === 'plan' ? ('plan' as const) : ('repl' as const),
    executionCwd: session.executionCwd ?? projectRoot,
    gitRoot: session.gitRoot ?? projectRoot,
    agentProfile: { surface },
    ...(signal ? { abortSignal: signal } : {}),
  } as SdkToolExecutionContextLike;
  return withSessionRunContext(
    {
      sessionId,
      projectRoot,
      surface,
      permissionMode: settings.permissionMode,
      toolCallId: correlatedToolCallId,
      ...(signal ? { abortSignal: signal } : {}),
      taskSurface: context.taskSurface,
    },
    async () => {
      const result = await implementation({ ...call.input }, context);
      return typeof result === 'string' ? { content: result } : result;
    },
  );
}

/** One result per call id, so a call sent again is not run twice. */
function onceByCall() {
  const results = new Map<string, Promise<SpaceToolStructuredResult>>();
  return (callId: string, run: () => Promise<SpaceToolStructuredResult>) => {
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
  options?: SpaceHostToolLeaseOptions,
): { readonly tools: readonly SpaceHostToolDescriptor[]; readonly answer: HostToolHandler } {
  const implementations = toolImplementations(extra, options);
  const once = onceByCall();
  const runSessionId = async (runId: string) =>
    (await (await host()).call('run.get', { runId })).run.sessionId;
  return {
    tools: [...spaceHostToolDescriptors(), ...extra.map(descriptor)],
    answer: async (call, callContext) => {
      const implementation = implementations[call.tool];
      if (!implementation) throw new Error(`Space lends no tool named ${call.tool}.`);
      return once(call.callId, () =>
        runSpaceTool(implementation, call, callContext, host, runSessionId),
      );
    },
  };
}
