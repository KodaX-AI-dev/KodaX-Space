// RealKodaXSession: the Space-side handle of one shared-Host Session.
//
// Every execution goes through the KodaX Runtime daemon. send() establishes the Runtime
// Session, then either submits a continuation to the active Run or starts a managed Run.
// The Host owns Run lifecycle, tool permissions and terminal state; Space reads them from
// the Product view. Only admission (accepted / rejected / failed) is reported here.

// SDK subpath exports only have the "import" condition, so load them lazily from CJS main.
type SdkCodingModule = typeof import('@kodax-ai/kodax/coding');
let sdkCodingCache: SdkCodingModule | null = null;
async function loadSdkCoding(): Promise<SdkCodingModule> {
  if (sdkCodingCache === null) {
    sdkCodingCache = await import('@kodax-ai/kodax/coding');
  }
  return sdkCodingCache;
}

/**
 * KodaX exposes a changed persistence boundary as a factual pre-admission conflict. Space may
 * restore the draft only while it still knows that runs.start/submitInput has not been called.
 */
function isSessionPreAdmissionDataChanged(error: unknown): boolean {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { readonly code?: unknown }).code)
      : undefined;
  return code === 'data_changed' || code === 'resync_required';
}

/**
 * KodaX Issue 428: the Host definitively rejects admission while it heals an Actor settlement.
 * FEATURE_313: past its time limit the same quarantine is `recovery_stalled`; repair still
 * retries, but a person may need to look.
 */
function sessionRecoveringRejection(
  error: unknown,
): 'session_recovering' | 'session_recovery_stalled' | undefined {
  if (!error || typeof error !== 'object' || (error as { code?: unknown }).code !== 'conflict')
    return undefined;
  const conflict = (error as { data?: { conflict?: unknown } }).data?.conflict;
  if (conflict === 'recovery_stalled') return 'session_recovery_stalled';
  return conflict === 'actor_settlement_not_persisted' || conflict === 'actor_settlement_retrying'
    ? 'session_recovering'
    : undefined;
}

function isSessionHistoryReadTimeout(error: unknown): boolean {
  if (error && typeof error === 'object' && 'code' in error && error.code === 'read_timeout') {
    return true;
  }
  // Also recognize the exact SDK message when a wrapper does not preserve the typed code.
  return (
    error instanceof Error && /^Session history read timed out after \d+ms$/.test(error.message)
  );
}

import type { KodaXShellExecutionContract } from '@kodax-ai/kodax/coding';
import type { SpaceRuntimeInput, SpaceRuntimeRunOptions } from './runtime-host-adapter.js';
import type { RuntimeToolInvocation } from './runtime-command.js';
import type {
  InputArtifact,
  ReasoningMode,
  SpaceRuntimeRunStopReceiptT,
  Surface,
} from '@kodax-space/space-ipc-schema';
import { PartnerMethodUnavailableError } from './runtime/partner-method-error.js';
import { wrapSdkError } from './sdk-errors.js';
import { resolveKodaXShellExecutionContract } from './shell-execution.js';
import { settingsStore } from '../settings/store.js';
import type {
  LocalSessionCancelOutcome,
  ManagedSession,
  SendOptions,
  SendResult,
  SessionCreateOptions,
  SessionDisposeOptions,
} from './session-adapter.js';
import { runtimeSettingEffort } from './reasoning-effort.js';
import { runtimeHostAdapter } from './runtime-host-adapter.js';
import { notAdmitted, SendNotAdmittedError } from './send-admission.js';
import type { SkillHandoff } from './skill-host.js';
import { SkillRejected } from './skill-admission.js';

type RuntimeAdmissionOutcome = 'admitted' | 'not_admitted';

interface RuntimeAdmissionState {
  readonly abort: AbortController;
  phase: 'preparing' | 'starting' | RuntimeAdmissionOutcome;
  runId?: string;
  rejectionReason?:
    | 'session_data_changed'
    | 'session_recovering'
    | 'session_recovery_stalled'
    | 'unsupported_capability';
  /** A failure that send() must surface instead of reporting acceptance. */
  failure?: Error;
  readonly promise: Promise<RuntimeAdmissionOutcome>;
  readonly resolve: (outcome: RuntimeAdmissionOutcome) => void;
}

interface ResolvedExplicitSkillReference {
  readonly name: string;
  readonly argumentsText: string;
  readonly registered: boolean;
  readonly rejectionReason?: 'skill_multiple_references';
}

function createRuntimeAdmissionState(abort: AbortController): RuntimeAdmissionState {
  let resolve!: (outcome: RuntimeAdmissionOutcome) => void;
  const promise = new Promise<RuntimeAdmissionOutcome>((settle) => {
    resolve = settle;
  });
  return { abort, phase: 'preparing', promise, resolve };
}

const PRE_ADMISSION_DATA_CHANGED_RETRY_DELAYS_MS = [25, 75] as const;

export class RealKodaXSession implements ManagedSession {
  readonly sessionId: string;
  readonly projectRoot: string;
  provider: string;
  reasoningMode: ReasoningMode;
  permissionMode: ManagedSession['permissionMode'];
  /** Space sessions use AMA. */
  agentMode: ManagedSession['agentMode'];
  /**
   * F045: 工作面归属（'code' = Coder / 'partner' = Partner）。session 创建时定死，
   * 持久化为 KodaX SDK session tag（写盘时把该值原样写进 session.tag）。
   */
  readonly surface: Surface;
  partnerExpert?: ManagedSession['partnerExpert'];
  partnerConnectors?: ManagedSession['partnerConnectors'];
  ephemeral: boolean;
  /** SDK 0.7.42 wired: 用户 /model 设的覆盖；undefined 走 provider 默认。*/
  model?: string;
  /** SDK 0.7.42 wired: 用户 /thinking 设的开关；undefined 走 KodaX 默认。*/
  thinking?: boolean;
  readonly createdAt: number;
  lastActivityAt: number;
  title: string | undefined = undefined;
  /** FEATURE_033 fork 元数据；root session 都为 undefined。*/
  parentSessionId?: string;
  forkPointTurnIdx?: number;

  private currentAbort: AbortController | null = null;
  private runtimeAdmission: RuntimeAdmissionState | null = null;
  /** Serializes the pre-admission decision for distinct sends targeting this Session. */
  private sendAdmissionTail: Promise<void> = Promise.resolve();
  /** Includes both the reservation holder and sends still waiting behind it. */
  private readonly sendAdmissionAborts = new Set<AbortController>();
  private disposed = false;
  private abortRuntimeRunOnDispose = false;
  private shellExecutionFingerprint: string | undefined;

  constructor(opts: SessionCreateOptions) {
    this.sessionId = opts.sessionId;
    this.projectRoot = opts.projectRoot;
    this.provider = opts.provider;
    this.model = opts.model;
    this.reasoningMode = opts.reasoningMode;
    this.permissionMode = opts.permissionMode;
    this.agentMode = 'ama';
    this.surface = opts.surface ?? 'code';
    this.partnerExpert = opts.partnerExpert ? structuredClone(opts.partnerExpert) : undefined;
    this.partnerConnectors = opts.partnerConnectors
      ? structuredClone(opts.partnerConnectors)
      : undefined;
    this.ephemeral = opts.ephemeral ?? false;
    this.createdAt = Date.now();
    this.lastActivityAt = this.createdAt;
    this.parentSessionId = opts.parentSessionId;
    this.forkPointTurnIdx = opts.forkPointTurnIdx;
  }

  isRunning(): boolean {
    return this.currentAbort !== null;
  }

  /**
   * A Run still being admitted, or whose Stop is unconfirmed, keeps the Session: an admitted Run
   * whose outcome wait is merely settling does not, the Host's view of active Runs decides there.
   */
  private get hasPendingLocalAdmission(): boolean {
    return (
      this.currentAbort !== null &&
      (this.runtimeAdmission?.phase !== 'admitted' || this.currentAbort.signal.aborted)
    );
  }

  private async syncRuntimeSessionSettings(
    handoff?: SkillHandoff,
  ): Promise<KodaXShellExecutionContract | undefined> {
    const { terminalShell } = await settingsStore.load();
    const shellExecution = await resolveKodaXShellExecutionContract(terminalShell, {
      cwd: this.projectRoot,
    });
    const shellExecutionFingerprint = JSON.stringify(shellExecution ?? null);
    const shellExecutionChanged = this.shellExecutionFingerprint !== shellExecutionFingerprint;
    const dispatchedPermissionMode = this.permissionMode;
    const patch = {
      provider: this.provider,
      model: this.model ?? null,
      // v2 settings know only `effort`: the Space reasoning choice maps onto it.
      effort: runtimeSettingEffort(this.reasoningMode),
      permissionMode: dispatchedPermissionMode,
      // Reconcile this at every execution boundary: the daemon session may have
      // been recreated while this Space-side object (and its fingerprint)
      // survived. `null` carries delete semantics; the adapter sends only what
      // differs from the Host's settings.
      shellExecution: shellExecution ? { ...shellExecution } : null,
      ...(this.surface === 'partner' ? { workMode: 'agent' as const } : {}),
    };
    if (handoff) await runtimeHostAdapter.prepareSkillSettings(this.sessionId, patch);
    else await runtimeHostAdapter.updateSessionSettings(this.sessionId, patch);
    // Runtime permissions are live settings: a mode selected while the daemon
    // was initializing or while the versioned update was in flight must govern
    // the next concrete tool call. The adapter serializes updates per session;
    // append a corrective write after this older full snapshot when needed so
    // the run-admission path cannot finish by restoring a stale mode.
    const currentPermissionMode = this.permissionMode;
    if (currentPermissionMode !== dispatchedPermissionMode) {
      if (handoff) throw new SkillRejected('denied');
      await runtimeHostAdapter.updateSessionSettings(this.sessionId, {
        permissionMode: currentPermissionMode,
      });
    }
    if (shellExecutionChanged) {
      this.shellExecutionFingerprint = shellExecutionFingerprint;
      if (!shellExecution) {
        console.warn(
          `[real-session ${this.sessionId}] shell-execution contract unavailable; ` +
            'the daemon falls back to its inherited command environment.',
        );
      }
    }
    return shellExecution;
  }

  /**
   * Parse only identity and source position at the main-process trust boundary. Registry
   * membership decides whether a slash token is a Skill; renderer hints never participate.
   */
  private async resolveExplicitSkillReference(
    rawUserInput: string,
  ): Promise<ResolvedExplicitSkillReference | undefined> {
    const coding = await loadSdkCoding();
    const references = [
      ...coding
        .parseInlineSkillReferences(rawUserInput)
        .map((reference) => ({ reference, unambiguous: true })),
      ...coding
        .parseBareInlineSlashReferences(rawUserInput)
        .map((reference) => ({ reference, unambiguous: reference.start === 0 })),
    ].sort(
      (left, right) =>
        left.reference.start - right.reference.start || left.reference.end - right.reference.end,
    );
    if (references.length === 0) return undefined;

    const knownSkills = new Set(
      (await runtimeHostAdapter.listRuntimeSkills(this.projectRoot)).map((skill) => skill.name),
    );
    const registeredReferences = references.filter(({ reference }) =>
      knownSkills.has(reference.name),
    );
    if (registeredReferences.length > 1) {
      return {
        name: registeredReferences.map(({ reference }) => reference.name).join(', '),
        argumentsText: '',
        registered: true,
        rejectionReason: 'skill_multiple_references',
      };
    }
    const candidate =
      registeredReferences[0] ?? references.find((reference) => reference.unambiguous);
    if (candidate === undefined) return undefined;
    const candidateIndex = references.indexOf(candidate);
    const nextReferenceStart = references[candidateIndex + 1]?.reference.start;
    return {
      name: candidate.reference.name,
      argumentsText: rawUserInput
        .slice(candidate.reference.end, nextReferenceStart ?? rawUserInput.length)
        .trim(),
      registered: knownSkills.has(candidate.reference.name),
    };
  }

  async send(
    prompt: string,
    artifacts?: readonly InputArtifact[],
    options?: SendOptions,
  ): Promise<SendResult> {
    return this.reserveAdmission(prompt, artifacts, options);
  }

  async sendSkill(text: string, operationId: string, handoff: SkillHandoff): Promise<SendResult> {
    if (this.sendAdmissionAborts.size || this.isRunning())
      return { accepted: false, reason: 'skill_requires_idle', queueMode: 'interrupt' };
    return this.reserveAdmission(text, undefined, { operationId }, handoff);
  }

  private async reserveAdmission(
    prompt: string,
    artifacts?: readonly InputArtifact[],
    options?: SendOptions,
    handoff?: SkillHandoff,
  ): Promise<SendResult> {
    const admissionAbort = new AbortController();
    this.sendAdmissionAborts.add(admissionAbort);
    const predecessor = this.sendAdmissionTail;
    let releaseReservation!: () => void;
    const reservation = new Promise<void>((resolve) => {
      releaseReservation = resolve;
    });
    this.sendAdmissionTail = predecessor.then(() => reservation);
    await predecessor;
    try {
      return await this.sendWithAdmissionReservation(
        prompt,
        artifacts,
        options,
        admissionAbort.signal,
        handoff,
      );
    } finally {
      this.sendAdmissionAborts.delete(admissionAbort);
      releaseReservation();
    }
  }

  private async sendWithAdmissionReservation(
    prompt: string,
    artifacts?: readonly InputArtifact[],
    options?: SendOptions,
    admissionSignal?: AbortSignal,
    handoff?: SkillHandoff,
  ): Promise<SendResult> {
    const queueMode = options?.queueMode ?? 'interrupt';
    if (admissionSignal?.aborted || this.disposed) {
      return { accepted: false, reason: 'cancelled_before_admission', queueMode };
    }
    const toolInvocation = handoff
      ? undefined
      : await runtimeHostAdapter.resolveToolInvocation(prompt, this.projectRoot, this.sessionId);
    const explicitSkillReference =
      handoff || toolInvocation ? undefined : await this.resolveExplicitSkillReference(prompt);
    if (admissionSignal?.aborted || this.disposed) {
      return { accepted: false, reason: 'cancelled_before_admission', queueMode };
    }
    if (explicitSkillReference?.rejectionReason !== undefined) {
      return { accepted: false, reason: explicitSkillReference.rejectionReason, queueMode };
    }
    if (explicitSkillReference !== undefined && !explicitSkillReference.registered) {
      return { accepted: false, reason: 'skill_not_found', queueMode };
    }

    let activeRunId: string | undefined;
    try {
      await runtimeHostAdapter.initialize();
      await runtimeHostAdapter.ensureSession({
        sessionId: this.sessionId,
        projectRoot: this.projectRoot,
        surface: this.surface,
        ephemeral: this.ephemeral,
      });
      await runtimeHostAdapter.ensureObserved(this.sessionId);
      activeRunId =
        runtimeHostAdapter.activeRunId(this.sessionId) ??
        (await runtimeHostAdapter.findActiveRunId(this.sessionId));
      if (admissionSignal?.aborted || this.disposed) {
        return { accepted: false, reason: 'cancelled_before_admission', queueMode };
      }
      if (this.hasPendingLocalAdmission || activeRunId) {
        if (handoff) return { accepted: false, reason: 'skill_requires_idle', queueMode };
        if (!activeRunId) {
          throw notAdmitted(
            new Error('The Coder daemon is still accepting the current run; retry shortly.'),
          );
        }
        // A daemon session may outlive Space while its local settings sidecar is
        // missing or stale. Reconcile before attaching a continuation; a fresh run
        // performs the same one-time reconciliation at its execution boundary.
        await this.syncRuntimeSessionSettings();
        if (admissionSignal?.aborted || this.disposed) {
          return { accepted: false, reason: 'cancelled_before_admission', queueMode };
        }
      }
    } catch (error: unknown) {
      // This catch deliberately ends before submitInput()/startRun(). Retrying or translating an
      // error after either Runtime admission call could duplicate a prompt whose acceptance is
      // uncertain. Here no Runtime input has been submitted, so restoring the draft is factual.
      if (isSessionPreAdmissionDataChanged(error)) {
        return { accepted: false, reason: 'session_data_changed', queueMode };
      }
      if (isSessionHistoryReadTimeout(error)) {
        return { accepted: false, reason: 'session_history_unavailable', queueMode };
      }
      throw notAdmitted(error);
    }
    if (this.hasPendingLocalAdmission || activeRunId) {
      if (toolInvocation)
        throw notAdmitted(
          new Error('Wait for the current Run to finish before executing an explicit command.'),
        );
      if (!activeRunId) {
        throw notAdmitted(
          new Error('The Coder daemon is still accepting the current run; retry shortly.'),
        );
      }
      // Preserve the delivery mode selected by the user for ordinary inputs:
      // normal Enter means interrupt while Ctrl/Cmd+Enter means after-turn, and
      // a Runtime without interruptInput rejects factually. Explicit Skills can
      // only be resolved and prepared by the Host at a fresh Run boundary
      // (`after_turn`), never inside steer, so queue them after-turn and report
      // `queueMode: 'after-turn'` factually.
      // Attachment and Partner context are business input text; Host owns system context.
      const effectiveQueueMode = explicitSkillReference !== undefined ? 'after-turn' : queueMode;
      const continuationPrompt = options?.promptOverlay
        ? `${prompt}\n\n${options.promptOverlay}`
        : prompt;
      const delivery = effectiveQueueMode === 'after-turn' ? 'after_turn' : 'interrupt';
      const result = await runtimeHostAdapter.submitInput({
        sessionId: this.sessionId,
        afterRunId: activeRunId,
        delivery,
        input: this.buildRuntimeInput(continuationPrompt, artifacts),
        ...(options?.operationId !== undefined ? { inputId: options.operationId } : {}),
      });
      if (!result.accepted) {
        return { accepted: false, reason: result.reason, queueMode: effectiveQueueMode };
      }
      if (result.delivery !== delivery) {
        throw new Error(
          `The daemon changed input delivery from ${delivery} to ${result.delivery}; ` +
            'the prompt was not accepted with altered semantics.',
        );
      }
      this.lastActivityAt = Date.now();
      return {
        accepted: true,
        queued: true,
        queueId: result.inputId,
        queueMode: effectiveQueueMode,
      };
    }
    // The Host resolves Skills, prepares dynamic context, and runs their hooks exactly once.
    if (admissionSignal?.aborted || this.disposed) {
      return { accepted: false, reason: 'cancelled_before_admission', queueMode };
    }
    const admission = this.startRun(
      prompt,
      artifacts,
      options?.promptOverlay,
      options?.operationId,
      toolInvocation,
      handoff,
    );
    if ((await admission.promise) === 'not_admitted') {
      if (admission.rejectionReason !== undefined) {
        return { accepted: false, reason: admission.rejectionReason, queueMode };
      }
      if (admission.failure !== undefined) throw admission.failure;
      return { accepted: false, reason: 'cancelled_before_admission', queueMode };
    }
    return {
      accepted: true,
      queued: false,
      ...(admission.runId !== undefined ? { runId: admission.runId } : {}),
    };
  }

  private buildRuntimeInput(
    prompt: string,
    artifacts?: readonly InputArtifact[],
  ): readonly SpaceRuntimeInput[] {
    return [
      { type: 'text', text: prompt },
      ...(artifacts ?? []).map(
        (artifact): SpaceRuntimeInput => ({
          type: artifact.kind,
          path: artifact.path,
          mediaType: artifact.mediaType,
          source: artifact.source,
        }),
      ),
    ];
  }

  private startRun(
    prompt: string,
    artifacts: readonly InputArtifact[] | undefined,
    promptOverlay: string | undefined,
    operationId: string | undefined,
    toolInvocation: RuntimeToolInvocation | undefined,
    handoff?: SkillHandoff,
  ): RuntimeAdmissionState {
    const abort = new AbortController();
    const admission = createRuntimeAdmissionState(abort);
    this.currentAbort = abort;
    this.runtimeAdmission = admission;
    this.lastActivityAt = Date.now();
    void this.runCoderDaemon(
      prompt,
      abort.signal,
      admission,
      artifacts,
      promptOverlay,
      operationId,
      toolInvocation,
      handoff,
    ).finally(() => {
      if (this.currentAbort === abort) this.currentAbort = null;
      if (this.runtimeAdmission === admission) this.runtimeAdmission = null;
    });
    return admission;
  }

  async cancel(
    runId?: string,
    requestId?: string,
    retry?: 'accepted' | 'unconfirmed',
  ): Promise<SpaceRuntimeRunStopReceiptT | LocalSessionCancelOutcome | void> {
    const hadPendingAdmission = this.sendAdmissionAborts.size > 0;
    const currentAbort = this.currentAbort;
    const admission =
      currentAbort !== null && this.runtimeAdmission?.abort === currentAbort
        ? this.runtimeAdmission
        : null;
    if (runId !== undefined && admission?.runId !== runId) {
      return runtimeHostAdapter.cancelSessionRuns(this.sessionId, runId, requestId, retry);
    }
    for (const admissionAbort of this.sendAdmissionAborts) admissionAbort.abort();
    currentAbort?.abort();
    if (currentAbort === null && hadPendingAdmission) {
      return { kind: 'local_cancelled_before_admission' };
    }
    if (admission?.phase === 'preparing') {
      this.settleRuntimeAdmission(admission, 'not_admitted');
      if (this.currentAbort === currentAbort) this.currentAbort = null;
      if (this.runtimeAdmission === admission) this.runtimeAdmission = null;
      return { kind: 'local_cancelled_before_admission' };
    }
    if (admission !== null) {
      const outcome =
        admission.phase === 'admitted' || admission.phase === 'not_admitted'
          ? admission.phase
          : await admission.promise;
      if (outcome === 'not_admitted') {
        return { kind: 'local_cancelled_before_admission' };
      }
    }
    const stop = await runtimeHostAdapter.cancelSessionRuns(
      this.sessionId,
      runId ?? admission?.runId,
      requestId,
      retry,
    );
    if (
      stop?.state === 'confirmed' &&
      ['completed', 'cancelled', 'failed', 'interrupted'].includes(stop.phase) &&
      stop.sessionId === this.sessionId &&
      stop.runId === admission?.runId
    ) {
      if (this.currentAbort === currentAbort) this.currentAbort = null;
      if (this.runtimeAdmission === admission) this.runtimeAdmission = null;
    }
    return stop;
  }

  private settleRuntimeAdmission(
    admission: RuntimeAdmissionState,
    outcome: RuntimeAdmissionOutcome,
  ): void {
    if (admission.phase === 'admitted' || admission.phase === 'not_admitted') return;
    admission.phase = outcome;
    admission.resolve(outcome);
  }

  async dispose(options?: SessionDisposeOptions): Promise<void> {
    const abortRuntimeRun = options?.abortRuntimeRun ?? true;
    const hadCurrentRun = this.currentAbort !== null;
    if (abortRuntimeRun) this.abortRuntimeRunOnDispose = true;
    this.disposed = true;
    for (const admissionAbort of this.sendAdmissionAborts) admissionAbort.abort();
    if (this.currentAbort) this.currentAbort.abort();
    if (abortRuntimeRun && hadCurrentRun) {
      // A run may already be active, in which case the immediate abort handles
      // it. If runs.start() is still being acknowledged, runCoderDaemon repeats
      // the idempotent abort after admission completes.
      await runtimeHostAdapter.abortSessionRun(this.sessionId).catch((err) => {
        console.warn(
          `[real-session ${this.sessionId}] Runtime run abort on dispose failed:`,
          err instanceof Error ? err.message : err,
        );
      });
    }
  }

  private async runCoderDaemon(
    prompt: string,
    signal: AbortSignal,
    admission: RuntimeAdmissionState,
    artifacts?: readonly InputArtifact[],
    promptOverlay?: string,
    operationId?: string,
    toolInvocation?: RuntimeToolInvocation,
    handoff?: SkillHandoff,
  ): Promise<void> {
    const sid = this.sessionId;
    let startCalled = false;
    try {
      await runtimeHostAdapter.initialize();
      // send() has already established the exact Runtime Session identity before it reports
      // acceptance. Repeating that history-grade load here races normal Session writers and can
      // turn an accepted prompt into a later topology error.
      await this.syncRuntimeSessionSettings(handoff);
      await runtimeHostAdapter.ensureObserved(sid);
      const options: SpaceRuntimeRunOptions = {
        ...(toolInvocation ? { toolInvocation } : {}),
      };
      if (signal.aborted) {
        this.settleRuntimeAdmission(admission, 'not_admitted');
        return;
      }
      admission.phase = 'starting';
      const markSubmitted = () => {
        startCalled = true;
      };
      const startInput = {
        sessionId: sid,
        input: this.buildRuntimeInput(
          promptOverlay ? `${prompt}\n\n${promptOverlay}` : prompt,
          artifacts,
        ),
        mode: 'managed_task' as const,
        handoff: handoff && { ...handoff, onSubmit: markSubmitted },
        options,
        ...(operationId !== undefined ? { inputId: operationId } : {}),
      };
      let handle: Awaited<ReturnType<typeof runtimeHostAdapter.startManagedRun>>;
      let boundaryRetry = 0;
      for (;;) {
        if (signal.aborted || this.disposed) {
          throw Object.assign(new Error('Run admission was cancelled before retry.'), {
            name: 'AbortError',
          });
        }
        try {
          // An exact Skill still needs leases and policy checks before it can reach submit.
          if (!handoff) markSubmitted();
          handle = await runtimeHostAdapter.startManagedRun(startInput);
          break;
        } catch (error) {
          const retryDelay = PRE_ADMISSION_DATA_CHANGED_RETRY_DELAYS_MS[boundaryRetry];
          if (
            handoff ||
            retryDelay === undefined ||
            signal.aborted ||
            this.disposed ||
            !isSessionPreAdmissionDataChanged(error)
          ) {
            throw error;
          }
          // startManagedRun rejected before returning a handle, and this factual error code means
          // runs.start did not cross admission. A bounded retry is therefore safe; retrying any
          // other error (or anything after a handle exists) could duplicate an accepted prompt.
          boundaryRetry += 1;
          await new Promise<void>((resolve) => setTimeout(resolve, retryDelay));
        }
      }
      admission.runId = handle.runId;
      this.settleRuntimeAdmission(admission, 'admitted');
      // Normal Space shutdown detaches from the shared daemon. dispose() marks
      // the local Session as disposed before aborting its local wait signal, so
      // do not turn that detach into a daemon run.abort while runs.start() is
      // still being acknowledged. Explicit user cancellation keeps disposed=false
      // and continues to abort the authoritative daemon run.
      if (signal.aborted && this.disposed && this.abortRuntimeRunOnDispose) {
        await runtimeHostAdapter.abortSessionRun(sid).catch(() => false);
      }
      // The Host owns the admitted Run's terminal state; the Product view shows it.
      await handle.result;
    } catch (error) {
      if (!handoff) this.recordRunFailure(admission, error, signal, startCalled);
      else if (admission.phase !== 'admitted') {
        // A transport failure after submission has no safe free-text retry or diagnostic.
        admission.failure =
          error instanceof SkillRejected
            ? error
            : startCalled
              ? new Error('Skill admission unconfirmed')
              : notAdmitted(new Error('Skill admission unavailable'));
      } else console.warn('[real-session] lost the admitted Skill Run result');
    } finally {
      this.settleRuntimeAdmission(admission, 'not_admitted');
    }
  }

  /** send() reports a failed admission; an admitted Run's failure belongs to the Host. */
  private recordRunFailure(
    admission: RuntimeAdmissionState,
    error: unknown,
    signal: AbortSignal,
    startCalled: boolean,
  ): void {
    if (admission.phase === 'admitted') {
      console.warn(
        `[real-session ${this.sessionId}] lost the admitted Run's result: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      return;
    }
    if (error instanceof PartnerMethodUnavailableError) {
      admission.rejectionReason = 'unsupported_capability';
    } else if (signal.aborted || this.disposed) {
      return;
    } else if (error instanceof SendNotAdmittedError) {
      admission.failure = error;
    } else if (isSessionPreAdmissionDataChanged(error) || sessionRecoveringRejection(error)) {
      admission.rejectionReason = sessionRecoveringRejection(error) ?? 'session_data_changed';
    } else {
      const wrapped = wrapSdkError(error);
      console.warn(
        `[real-session ${this.sessionId}] daemon run error (${wrapped.category}): ${wrapped.debugMessage}`,
      );
      const failure = new Error(wrapped.userMessage, { cause: error });
      // runs.start may have crossed admission before failing; only earlier steps are factual.
      admission.failure = startCalled ? failure : notAdmitted(failure);
    }
  }
}
