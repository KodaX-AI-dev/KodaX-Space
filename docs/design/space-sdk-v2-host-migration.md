# Space v1 → v2 Host migration map

Feature: [F152](../features/v0.2.0.md#feature_152-sdk-v2-host-migration-and-continuous-session-transcript). Status: in progress on the `KodaX-Space-next-dev` worktree, 2026-11-29.

RHA = `apps/desktop/electron/kodax/runtime-host-adapter.ts`. KX = a `KodaX-next-dev` checkout.
Authoritative refs: `KX/docs/SDK_MIGRATION.md` (section 协议 v2：v1 方法对照), `KX/src/host-protocol/*.ts` (schemas,
`methods.contract.json`), `KX/src/host-protocol/host-client.ts` (`observeSession`, `observeHost`, leases),
`KX/docs/designs/sdk-v2-remote-runtime-plan.md`. The installed `@kodax-ai/kodax@0.7.97-rc.6` is byte-identical to the
KX dist; v2 client import is `@kodax-ai/kodax/client` (`ensureKodaXHostClient`, `createRequestId`,
`HostProtocolError`). Space already has `RuntimeHostAdapter.hostClient()` (RHA ~8603) used by Memory
(`memory/memory-service.ts`).

v2 rules: errors via `HostProtocolError.code` (+ `data.reason`), never the message; commands need `requestId`
(same id + different params → `conflict`); revisions opaque, passed as `ifRevision`; cursors opaque; times are UTC ms;
unknown params rejected. Error mapping (KX/src/runtime-daemon/host-rpc.ts:64-95): revision_conflict → `conflict`
reason `revision_mismatch`; cursor_expired / observation_invalidated / data_changed / runtime_changed →
`resync_required`; execution_binding_changed → `conflict`; session_not_admitted → `invalid_state`;
daemon_upgrade_required → `method_not_found`.

## Identity hazard (found while planning)

The Host keys reverse-bridge attachments (host tools, credential requests) by stable client instance
(`KX/src/runtime-daemon/reverse-bridge.ts:896-940`): a second connection with the same instanceId+secret REPLACES the
first one's attachment. So the v2 client must NOT reuse the v1 connection's stable identity while v1 still owns leases.
The stable identity (`RuntimeClientIdentityStore`, used in `createRuntimeConnectOptions` RHA ~2526) moves to the v2
client in the same batch that moves leases (batch 5). Until then the v2 client stays anonymous (as Memory does today).

## Mapping (v1 facade call → v2)

| Space call                                                                                                                      | v2                                                                                                                                                                          | Notes                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions.create` RHA:3809,3885                                                                                                 | `session.create`                                                                                                                                                            | requestId; `project`/`projectRoot`; single `tag`; `policy` at creation                                                                                                                                                                                                        |
| `sessions.load` (RHA many; session-promotion.ts:35; space-host-tools.ts:139; partner-host-tools.ts:96)                          | `session.get`                                                                                                                                                               | `{session, phase, runId?}`; policy via `session.policy.get`; local scope adds workspaceRoot/gitRoot/executionCwd                                                                                                                                                              |
| `sessions.status` RHA:7898                                                                                                      | `session.get` (phase, runId)                                                                                                                                                |                                                                                                                                                                                                                                                                               |
| settings getVersioned/updateVersioned/get (RHA:3829,4581-4628,7670; work-mode.ts)                                               | `session.settings.get` / `update`                                                                                                                                           | `ifRevision`; mismatch = `conflict`/`revision_mismatch`; reasoningMode/agentMode/thinking → `effort` (+`planModeEffort`); new `workModeLocked`                                                                                                                                |
| `sessions.fork/rewind/recover` RHA:4351,4446,4376                                                                               | same                                                                                                                                                                        | take TurnRef `turn` or lineage `entry` + `ifActiveEntryId`                                                                                                                                                                                                                    |
| delete, compact, goal.\*, diagnostics, appendNotice                                                                             | `session.delete`, `session.compact` (`leases.credential`; returns `{compacted,tokensBefore,tokensAfter}`), `session.goal.*`, `session.diagnostics`, `session.notice.append` |                                                                                                                                                                                                                                                                               |
| `sessions.cancel` RHA:8010                                                                                                      | `session.cancel`                                                                                                                                                            | `ifRunId` required                                                                                                                                                                                                                                                            |
| promote / readPromotion (session-promotion.ts)                                                                                  | `session.promote` / `session.promotion.get`                                                                                                                                 |                                                                                                                                                                                                                                                                               |
| `sessions.confirmIdentityAlias` (`/repair-identity`)                                                                            | NONE (intentionally not in v2)                                                                                                                                              | command deleted; no auto-repair (see Decisions)                                                                                                                                                                                                                               |
| readHistory / conversationPage / EntryChunk RHA:627-889,4844                                                                    | `history.read`                                                                                                                                                              | `{items: ViewItem[], nextCursor (older), newerCursor, locatedItemId}`; `around:{itemId}`                                                                                                                                                                                      |
| readHistoryEntry / readViewItem RHA:4960,5063; runtime-view-read.ts:57                                                          | `item.read` (`part`: `text` \| `input` \| `output`, cursor); `blob.read`                                                                                                    | changed → `resync_required` item_changed; missing → `not_found` item_not_found                                                                                                                                                                                                |
| searchHistory RHA:4969                                                                                                          | `history.search`                                                                                                                                                            | real item ids                                                                                                                                                                                                                                                                 |
| resolveHistoryTurn RHA:4321                                                                                                     | `history.resolveTurn`                                                                                                                                                       | `{turn:{ref,index,excerpt,hasLaterTurn}}` or `{unavailable}`                                                                                                                                                                                                                  |
| transcriptPage / transcriptEntryChunk RHA:566,986,1017,1137                                                                     | NONE (dropped on purpose)                                                                                                                                                   | only live use: compaction-boundary reconciliation (RHA:1126,6742) → rebuild from `notice.kind:'compaction'` items + `activity.compacting` + `history.read`; delete dead transcript()/conversationHistory\*/recoverInterruptedConversationItems/listSessions/readRuntimeConfig |
| `sessions.observe` RHA:5391 + `observeView` RHA:5532                                                                            | `client.observeSession(id,{onView(view,{epoch,reset}),onClosed})`                                                                                                           | whole view each time                                                                                                                                                                                                                                                          |
| `status.snapshot` RHA:3332                                                                                                      | `client.observeHost`                                                                                                                                                        | ≤50 newest sessions, unfinished runs, interactions; ≤1 refresh/s                                                                                                                                                                                                              |
| daemon.inspect / integrations RHA:8921-8933                                                                                     | `host.get`, `host.preflight`                                                                                                                                                | counts, not lists                                                                                                                                                                                                                                                             |
| `runs.acceptInput` RHA:7545,8247                                                                                                | `input.submit`                                                                                                                                                              | requestId = input id; returns `{input:{id,state,runId?,admissionError?}}`; steer/redirect need `targetRunId`; attachments via blob.begin/write/commit or local `localAttachments`                                                                                             |
| `runs.start` (tool) RHA:7538                                                                                                    | `run.startTool {tool,input,text}`                                                                                                                                           |                                                                                                                                                                                                                                                                               |
| runs.getInput / withdrawInput                                                                                                   | `input.get` / `input.withdraw`                                                                                                                                              |                                                                                                                                                                                                                                                                               |
| `runs.await` RHA:7559,7632,8393                                                                                                 | `run.wait` loop                                                                                                                                                             | timeoutMs ≤ 60000; still running → `timeout` run_in_progress; read `RunOutcome.status`                                                                                                                                                                                        |
| runs.get / list                                                                                                                 | `run.get` / `run.list`                                                                                                                                                      |                                                                                                                                                                                                                                                                               |
| runs.abort RHA:7977                                                                                                             | `run.stop`                                                                                                                                                                  | returns `{}`; confirm via `run.get`                                                                                                                                                                                                                                           |
| runs.recover RHA:7672                                                                                                           | `run.recover`                                                                                                                                                               | uses session settings; leases via `recoveryLeases`                                                                                                                                                                                                                            |
| permissions.listPending/respond/listGrants/revokeGrant, userInputs.\*                                                           | `interaction.list`/`respond`, `permission.grant.list`/`revoke`                                                                                                              | interactions also in session view + host doc                                                                                                                                                                                                                                  |
| catalog.commands/skills/extensions/executionTools                                                                               | `command.list`, `skill.list`, `extension.list`, `tool.list`                                                                                                                 | v2 command.list lists only prompt/extension commands the user can start                                                                                                                                                                                                       |
| catalog.resolveCommand / invocations.prepareCommand RHA:8311,8313,8672                                                          | NONE (dropped) → resolve against `command.list` names/aliases + `command.readPrompt {sessionId,name,args}`                                                                  |                                                                                                                                                                                                                                                                               |
| invocations.startReview / executeCommand RHA:8383-84                                                                            | `review.start`, `command.execute`                                                                                                                                           | `leases` param                                                                                                                                                                                                                                                                |
| config.read/effective/patch/reload                                                                                              | `config.get` / `update` (`ifRevision`) / `reload`                                                                                                                           |                                                                                                                                                                                                                                                                               |
| mcp.\* RHA:8630-8644                                                                                                            | `mcp.server.list/reload`, `mcp.tool.list`, `mcp.tool.refresh`                                                                                                               |                                                                                                                                                                                                                                                                               |
| provider.custom.\*, probeReasoningEfforts, repo intel                                                                           | same names                                                                                                                                                                  | probe takes `leases`                                                                                                                                                                                                                                                          |
| statistics.read/readRequests/readTools RHA:4185-4210                                                                            | `stats.get` / `requests` / `tools`                                                                                                                                          |                                                                                                                                                                                                                                                                               |
| agents.tree/detail/output/send/interrupt/wait/events                                                                            | `actor.tree/get/output/send/interrupt/wait`                                                                                                                                 | interrupt needs turnId; send = text + requestId; wait ≤60s                                                                                                                                                                                                                    |
| agents.listDispatchable / preflight / spawn kind external RHA:8689-8830; external-agent-gateway.ts; workflow-controller.ts:1457 | `actor.agents` + `actor.spawn {agent}`                                                                                                                                      | see Decisions; needs KodaX f3888d998                                                                                                                                                                                                                                          |
| workflows.list/get/start/subscribe                                                                                              | `workflow.list {sessionId}` / `get` / `start`; session view key `workflows`                                                                                                 | no global stream                                                                                                                                                                                                                                                              |
| credentials.\* + `credential.request`                                                                                           | `lease.register {kind:'credential'}` / `resume` / `revoke` + `lease.request` (answerLeaseRequests)                                                                          | moves with input/run admission (batch 5)                                                                                                                                                                                                                                      |
| hostTools.\* + `host_tool.invoke`                                                                                               | `lease.register {kind:'host_tool'}` + `answerToolCalls`; `lease.call.get`                                                                                                   | batch 5                                                                                                                                                                                                                                                                       |
| executionBindings.register + `execution.resolve` RHA:7034                                                                       | NONE by design → `session.policy.update {agentProfile,tools,prompt,interactions,defaultSkill,leases}`                                                                       | delete runtime-input-authorization-store, RHA:6985-7192                                                                                                                                                                                                                       |
| connection.current/subscribe RHA:2762-2769                                                                                      | `client.onConnectionChange`                                                                                                                                                 |                                                                                                                                                                                                                                                                               |
| lifecycle.requestExit/readExit (runtime-client-exit.ts)                                                                         | `client.exit.request` / `get`                                                                                                                                               |                                                                                                                                                                                                                                                                               |

## Batches (sequential; app must work between batches)

- 0 Foundation: v2 error helpers (code+reason predicates), requestId usage, `onConnectionChange`. (Identity: see hazard.)
- 1 Read-only catalog/config/host: command/skill/tool/extension/MCP/provider.custom/config/repo-intel/stats/diagnostics/host.get; client-side command resolution against `command.list`. Done 2026-11-29; see "Batch 1 findings".
- 2 Session commands + settings; delete dead transcript/conversation code. Done 2026-11-29 for the calls v2 can carry; see "Batch 2 findings" for what stays on v1.
- 3+4 Continuous transcript (merged): history reads + live observation; one transcript per session replaces the two stores in `productSessionView.ts` and the "browse history" source switch. Design: [session-continuous-transcript-sdk-v2.md](session-continuous-transcript-sdk-v2.md). Checkpoint A (main process + IPC on v2) and checkpoint B (renderer transcript, ADR-010, F144, manual) done 2026-11-30. See "Batch 3+4 findings".
- 5 Leases + input/run admission + interactions + Partner policy + stable identity on v2. Partner execution becomes one `session.policy.update` preset (profile, prompt, default Skill, leases, default permission) with no separate Partner execution path ([ADR-012](../ADR/ADR-012-partner-is-a-session-policy-preset.md)). Also takes `probeReasoningEfforts`, the workflow concurrency setting and `catalog.executionTools` (they sit in the execution-binding path). Coder and Partner leases, admission, commands, recovery, interactions, settings, Session creation and identity done 2026-11-30. The live Session events (`sessions.observe`) and the Runtime profile (`status.snapshot`) stay on v1 until Space moves them; KodaX 0.7.97-rc.7 carries everything they show (see "Open upstream items").
- 6 Actors, including external agents.
- 7 Workflow.
- 8 Exit + cutover (remove v1 connect). Also takes the integration-health poll, `ensureSpaceBuiltinSkillsOnHost`, and the daemon inspect used by stop/rollback.

## Batch 1 findings (2026-11-29)

Corrections to the mapping above, found while implementing batch 1:

- `command.list` is not a drop-in for the v1 catalog: it omits REPL builtins and non-user-invocable commands and includes configuration-only extension commands. Name resolution does not need `command.readPrompt`.
- `extension.list` has no tool diagnostics, so extension command filtering and extension health stay on v1 until v2 adds them or batch 8 decides.
- `host.get` is too heavy to poll and `host.preflight` lacks the owner kind and runtime id that stop/rollback need.
- `provider.custom.remove` no longer reports whether the provider existed; Space lists first.
- The anonymous v2 link counts as a peer client in the Host exit preflight. Complete exit closes it first (`pauseStartupForCompleteExit`), with a residual race if the Host has not processed the close. Batch 8 removes this by exiting through `client.exit.*` on the same link.
- Stats cursor expiry is `resync_required`, not `conflict`. v2 sandbox facts have no `version`. Context facts drop session/run/turn ids (run and turn come from `target`). MCP tool failures are a per-server `error`, not a thrown error. `config.get` also reads the effective config.
- Projections back to the unchanged IPC shapes live in `kodax/runtime/host-catalog.ts`. The adapter refuses a v2 link whose `handshake.host.id` differs from the v1 runtime id.

## Batch 2 findings (2026-11-29)

Moved to v2: the identity read `assertHostSession` (`session.get`, all callers), `createSession` (`session.create`, then `session.settings.get` → `update {ifRevision}` for the initial work mode), `recoverSession`, `deleteSession`, `sessionGoal` (`session.goal.*`), Quick Ask promotion (`session.get` revision → `session.promotion.get` → `session.promote {ifRevision}`), and the Session/settings reads inside the Space and Partner host-tool handlers. Failures are judged with `isHostError(error, code, reason?)` in `host-catalog.ts`.

Stays on v1, and why:

- `ensureSessionUnlocked` create: it must create a Session under an id Space already holds; `session.create` derives the id from `requestId`.
- fork / rewind: Space passes a v1 history boundary (`entryId` + `sourceRevision`); a v2 `TurnRef` only comes from `history.resolveTurn` (batch 3+4).
- compact: v2 takes only a credential lease held by the calling v2 link (Space's leases are v1 until batch 5) and drops provider/model.
- cancel: v2 answers `{}`. Space needs the per-Run stop receipts for the IPC answer and the rewind-after-stop guard, and the `stale_run` denial source.
- `findActiveRunId` (`sessions.status`): `session.get` also loads the Session, which can fail `resync_required` while a Run writes.
- `updateSessionSettings` and the work-mode IPC: the strict v2 `SettingsPatch` has no `shellExecution`, `executionCwd`, `agentMode` or `thinking`/`reasoningMode`, the CAS base is the numeric revision cached from v1 observation (batch 3+4), and the renderer compares numeric revisions.
- Run-recovery `getSettings` (needs `reasoningMode`), host-tool lease registration, and `withdrawProductInput`: batch 5. The history load and `confirmPromotedViewMetadata`: view path, batch 3+4.

Corrections to the mapping above:

- `appendNotice` had no production caller (Space notices live in its own side-store); deleted, not migrated.
- `conversationTurnEndBoundary`, `transcript()`, `conversationHistory()`, `readConversationHistory`, `readTranscript`, `listSessions`, `readRuntimeConfig`, `getSessionSettingsVersioned` were dead; `recoverInterruptedHistory` became dead with them. All deleted.
- `session.policy.get` is not needed here: Space reads no Session policy.
- Every v2 command, including `session.delete` and `session.goal.*`, needs a `requestId`.
- `session.create` has no `gitRoot`; the Host defaults it to the project path, which is what Space sent.
- `session.delete` swallows `not_found`; the not-found outcome now comes from the `session.get` identity read before it.
- v2 calls have no `timeoutMs`; reads that had one pass `AbortSignal.timeout(...)`.

User-visible changes: new Session ids are Host-derived from the request id; goal `tokenBudget` is absent rather than `null` when unset; host-tool `executionCwd` comes from the Session's runtime info, not the settings override (both are the project root in practice); promotion against a Host without v2 promotion fails with the v2 error instead of `daemon_upgrade_required`; `/repair-identity` is gone.

## Batch 3+4 findings (2026-11-30)

Checkpoint A (main process + IPC) is on v2; `kodax/runtime/host-transcript.test.ts` covers the view/history
projections. Checkpoint B (the renderer transcript) is done: `productSessionView.ts` keeps one transcript
`{epoch, segments, gaps}` per Session; the "browse history messages" switch, the frozen history window,
`canOpenSavedPage` and `browsingOlder` are deleted. Gaps fill in place as the reader nears them; a search hit's
`around` page merges into the same transcript; tool groups whose turn start is unread count "at least N"; and the
bottom arrow (or "Back to results" from the bottom) reads the newest page again when the transcript ends in a gap.
The F144 window covers the whole transcript (10k sample: 10 034 rows with a 20-row live tail, ≤500 mounted,
~54 MB JS heap); no data-layer budget is set yet. Docs: ADR-010 supplement, F144 text, user manual, USAGE and
`space_manual`.

Moved to v2 (RHA = `runtime-host-adapter.ts`):

| Space call                          | v2                                                              | RHA           |
| ----------------------------------- | --------------------------------------------------------------- | ------------- |
| history page (`readProductHistory`) | `history.read {cursor \| around:{itemId}, limit}`               | ~3753         |
| item body (`readProductItem`)       | `item.read {itemId, part, cursor}`                              | ~3892         |
| image preview (`productBlobReader`) | `blob.read {blobId, cursor}`                                    | ~4009         |
| search (`searchProductHistory`)     | `history.search`                                                | ~3919         |
| `resolveHistoryTurn`                | `history.resolveTurn {turn:{kind:'item', itemId}}`              | ~3353         |
| `forkSession` / `rewindSession`     | `session.fork` / `session.rewind {turn: TurnRef}`               | ~3375 / ~3457 |
| live view (`openObservation`)       | `client.observeSession(onView(view, {epoch, reset}), onClosed)` | ~4375         |
| `confirmPromotedViewMetadata`       | `session.get`                                                   | ~3941         |

Projections live in `kodax/runtime/host-transcript.ts` (view/history item, queue, activity) and `host-image.ts`
(blob chunks). The IPC changes are in `packages/space-ipc-schema` only: the view carries `epoch`; `session.history`
takes `cursor` or `around:{itemId}` and answers `{outcome:'ready', nextCursor?, newerCursor?, locatedItemId?}` or
`data_changed`; `session.productItem` takes a `cursor` and answers `{text, total, nextCursor?} | {changed:true} | null`;
search hits drop `revision`/`entryIndex`; `historyTurn` returns `{sessionId, ref}`. Items drop `outputId`,
`textRevision`, `historyBoundary`, `taskResult` and the tool `resultRecorded`/`outputPath` (now `outputSaved`).

Deleted: the compaction reconcile (paging the transcript to place a compaction boundary), cursor capture and
newest-history recovery from topology/lock/writer_active conflicts, the view snapshot re-reads, the lost-fork
child lookup (the SDK resends under the same `requestId`), `conversationHistoryPage`, `interrupted-history.ts`,
the renderer multi-page stitching and revision continuity checks, and the task-report card.

Stays on v1, and why:

- `sessions.observe` (runs, queue, interactions, settings revision): those move with admission in batch 5.
- The queue read in `readSessionLiveSnapshot` (`readRuntimeSessionView`): an accepted input must show in the
  snapshot that follows its acceptance, and the v2 observed view can trail the v1 acceptance reply.
- `status.snapshot`: `observeHost` lists at most 50 sessions and carries no cursor Space can resume from; it did
  not fall out of this batch.

Corrections to the mapping and the design:

- v2 has no view read. The only view source is `observeSession`, so "re-read the view" paths were deleted, not ported.
- v2 items have no task result, sidecar verdict, compacted text or source turn id; `blob.read` has no width/height.
  Child-task reports now show as plain information notices.
- One id names an item in the view, in history and after compaction, so the input/output identity matching and the
  "saved boundary" turn selector are gone. A search hit now opens the located item's whole turn by position
  (neighbours up to the surrounding user items), because the Host locates one item, not a boundary.
- A settled item's text does not change within an epoch, so the body cache is fenced by state and length only.
- Legacy (non-Runtime) `session.history` never answered a ready page; only the product path does.
- Deleted as dead: the certified canonical authority in `appStore` (FEATURE_275 `decideTurnProjectionAuthority`,
  the `canonical` merge mode, the retire-on-certify path) and the `sourceRevision`/`revision`/`cursor`/
  `authoritativeNewest`/`settledRuntimeRuns` options of `prependSessionHistory`. It needed a ready legacy page, which
  Main never sent, so no production read could certify. Tests that only exercised it were deleted (红4, L, M, the
  two certified-history cases and the source-revision watermark case). `collectCrossPageTurnBoundaries` and
  `collectLeadingTurnTailBoundary` in `ipc/session.ts` were test-only and are deleted with their tests.

## Batch 5 findings (2026-11-30)

Checkpoint A (leases, admission, interactions) and the settings part of checkpoint B are on v2 for Coder Sessions.
The follow-up moved Run results, Coder Run recovery, the working-Run evidence and the Space settings copy too.
After the product owner's decisions (2026-11-30) Partner is a `session.policy.update` preset on the same v2 path, and
Sessions are made with `session.create`. RHA = `runtime-host-adapter.ts`.

| Space call                                       | v1                                                   | v2                                                                                                  | RHA                        |
| ------------------------------------------------ | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------- |
| Run credential / Space tool leases               | `credentials.registerScoped`, `hostTools.register`   | `lease.register` / `lease.resume` / `lease.revoke` (`HostLeaseBook`, `host-leases.ts`)              | ~7700-7830                 |
| start a Run (`startManagedRun`)                  | `runs.start` / `runs.acceptInput`                    | `run.startTool` / `input.submit {delivery:'immediate', leases}`                                     | ~6503                      |
| submit / queue / steer (`submitProductInput`)    | `runs.acceptInput`                                   | `input.submit {delivery, targetRunId?, localAttachments?, leases}`                                  | ~7152                      |
| withdraw a queued input                          | `runs.withdrawInput`                                 | `input.withdraw`                                                                                    | ~3524                      |
| stop (`abortSessionRun`) / `findActiveRunId`     | `runs.abort`, `sessions.cancel`, `runs.list`         | `run.stop`, `session.cancel {ifRunId}`, `run.list`, `run.get`                                       | ~6848-6905                 |
| compact                                          | `sessions.compact`                                   | `session.compact {instructions?, leases}`                                                           | ~3369                      |
| run recovery leases                              | binding re-authorization                             | `recoveryLeases` of `ensureKodaXHostClient` → recorded leases, `lease.resume`                       | ~7813                      |
| permission / question answers                    | `interactions.respond`                               | `interaction.respond`                                                                               | ~7246                      |
| queue read in `readSessionLiveSnapshot`          | `readRuntimeSessionView`                             | one-shot `observeSession` view                                                                      | ~3793                      |
| Coder `/command`, `/review`                      | `invocations.executeCommand/startReview`             | `command.execute` / `review.start {requestId=inputId, args, leases}`                                | ~7385                      |
| `updateSessionSettings`                          | `sessions.get/updateSettingsVersioned`               | `session.settings.get` + `session.settings.update {ifRevision}`, only the changed keys              | ~3675                      |
| workflow concurrency                             | `config.read` / `config.patch`                       | `config.get` / `config.update {patch:{workflow:{maxConcurrency}}}`                                  | ~6341                      |
| execution-profile tool catalog                   | `catalog.executionTools`                             | `tool.list {sessionId}`                                                                             | ~6218                      |
| Run result (`trackManagedRun`)                   | `runs.await` and a v1 reconnect loop                 | `run.wait {runId, timeoutMs: 60000}`, asked again on `timeout`/`run_in_progress`                    | ~6458-6510                 |
| Coder Run a replaced Host left `recovering`      | `runs.get` + `runs.recover {options, authorization}` | `run.get` + `run.recover {requestId, runId, leases}`                                                | ~6515                      |
| working-Run evidence (`activeRunId`)             | `run.started` / terminal events                      | Session view `runs` (`activeViewRunId`), else `run.list`                                            | ~4580                      |
| Space Session settings copy                      | observe snapshot + `session.settings.updated`        | `session.settings.get` when the view's `settings` change, once per string revision                  | ~5118-5160                 |
| unchanged-patch check in `updateSessionSettings` | v1 observed settings (`recordObservedSettings`)      | the latest view `settings`                                                                          | ~3582                      |
| Partner preset                                   | execution binding (`executionBindings.register`)     | `session.policy.update {agentProfile, prompt, defaultSkill, interactions:'wait'}` before each Run   | ~6913-6922                 |
| Partner tools                                    | binding host tools                                   | one `host_tool` lease: Space tools plus Partner and connector tools (`partner-host-tools-<digest>`) | ~6888-6898                 |
| Partner evidence                                 | binding overlay                                      | the input's own `prompt.context` (`partner-evidence`, a `reference`)                                | partner-host-tools.ts ~200 |
| Partner Run a replaced Host left `recovering`    | `resumeCheckpointedRun` (checkpoint + binding)       | `run.get` + `run.recover {leases}` (recorded input leases)                                          | ~5988-6002                 |
| create a Session                                 | `sessions.create {sessionId}`                        | `session.create {requestId, projectRoot, surface, profileId?, draft?, tag}`                         | ~3062-3118                 |
| a draft the Host lost before its first input     | `sessions.create` under Space's id                   | the same `session.create` request again (same id), work mode set again                              | ~3160-3175                 |

Leases. A Run's leases are part of its input's intent on the Host: the same `inputId` sent again with other leases
is `conflict` ("Input ID already belongs to a different intent"), and a steer under leases other than its Run's is
refused ("Steer cannot replace active-run execution authorization"). So Space records the v2 leases with each input
before sending it (the input-authorization store, keyed by the v1 client instance until batch 8), reuses them when
the input is sent again or recovered, and a steer reuses those of the Run it joins (`run.get` → `inputId`). After a
Space restart recorded leases are only resumed (`lease.resume`), never registered again, so a lease the Host revoked
stays gone and its queued input stays queued. Lease ids are deterministic and match the requestId pattern
(`space-credential-<digest>`, `space-host-tools-<digest>`, `space-compaction-<uuid>`, `space-withdraw-<digest>`).

Settings. The v2 patch has no `agentMode`, `reasoningMode`, `thinking` or `executionCwd`. `agentMode` is fixed AMA;
Space's reasoning choice already maps to `effort` (`runtimeSettingEffort`); `thinking` follows the Host's own
configuration; `executionCwd` comes from `projectRoot` at creation. The observed settings still skip a patch that
changes nothing without a Host read (the latest view `settings`); otherwise Space reads `session.settings.get`, sends only the keys that differ
(so an unchanged `shellExecution` is never written again) with `ifRevision`, and retries twice on
`conflict`/`revision_mismatch`. `probeReasoningEfforts` had no caller and is deleted with its provider-probe
authorization.

Run results. `waitForRunOutcome` asks `run.wait` with the Host's limit (60 s, `run.ts` ~225; the Host holds the
wait that long, `host-rpc.ts` ~732-745) and asks again only on `timeout`/`run_in_progress`; any other error fails the
handle as before, and the outcome maps to the `RuntimeRunResult` RealSession reads (`hostRunResult`: phase = outcome
status, `error` = outcome message). The client resends a wait over a link it restored. When the client reaches a
different `host.id`, the wait is given up and the Run is continued there first: a Run in `recovering` without a
stop or outcome, Coder or Partner, through `run.recover` with `hostRecoveryLeases` (recorded input leases, else fresh
ones; a Partner Session's fresh tool lease is its Partner one). Closing the adapter rejects every pending wait ("Runtime host closed while waiting
for a Run."). The v1 transport-loss helpers, the oversized-result settlement and the Run recovery waiters are deleted.
`run.recover` carries everything v1 `runs.recover` did for Space: the Host derives provider, model and reasoning mode
from the Session's settings (`host-rpc.ts` ~776-796), exactly what Space read and sent, and `leases` replace
`authorization`. A Partner Run continues under the policy its Session has then (ADR-012).

Observation. The v2 Session view has `runs` (`id, phase, provider, model, error`, view.ts ~91-97; non-ended Runs
plus the latest, in admission order, sdk-runtime.ts ~4839), `queue`, `interactions` and the effective `settings`
(view.ts ~226-236). The working Run (oldest neither queued nor ended) now comes from the view. The settings
revision is not in the view; it is in `session.settings.get` only (`revision: String(v1 revision)`, host-rpc.ts
~533-543, ~1412). Space copies the Session's own settings (provider, model, effort, permission mode) into its Session
when the view's settings change, one copy at a time and once per revision. The same view settings answer a patch
that changes nothing, so the v1 `recordObservedSettings` copy is deleted. The v1 `thinking`, `agentMode` and legacy
`reasoningMode` are no longer copied: the v2 Settings schema has none of them (settings.ts ~23-50) and Space no
longer writes them.

Identity. The v2 client has its own stable identity (`space/host-client-identity.json`), and a `host.id` that
differs from the v1 runtime id is still refused.

IPC and visible changes: a permission grant revision is a string; `abortSessionRun` answers a boolean;
`compactSession` answers the v2 result (no skip reason, so the "nothing to compact" reason is gone); a command that
finishes without a Run reports `success` only when the Host says so. A Run's failure text is the Host's outcome
message. Closing the adapter now fails a Run still being waited for, where the v1 wait stayed pending. The exit
pause closes the v2 link; a wait it cuts goes on over a new link if the person keeps Space open.

Partner (decided: ADR-012). A Partner Session's preset is its `session.policy.update` policy, sent before each of
its Runs and Workflows starts (`applyPartnerPolicy`); its Partner and connector tools ride one `host_tool` lease
beside the Space tools; the per-turn evidence goes with the input as `prompt.context` (8,000 characters, the
`PromptSpec` limit, session.ts ~74-79). The execution-binding resolver (`partner-business-binding.ts`), the v1
Partner admission, command and recovery paths (`resumeCheckpointedRun`, `resumeSnapshotBindings`) and the
`productExecutionProfile` admission check are deleted. Two v1 guarantees are given up by decision: a recovered
Partner Run is no longer checked against the expert and connectors it started with, and a queued Partner input
takes the policy in force when it starts.

Session creation (decided). `createSession` sends `session.create` and the Host names the Session
(`sha256("session.create:" + caller + ":" + requestId)`, sdk-runtime.ts ~9079; host-rpc.ts ~243-250); resending
the same request gives the same id on this Host or a later one. Space keeps the request of each draft with no
saved input yet, with the work mode chosen for it, and when the Host lost such a draft `ensureSession` sends the
same request again and sets the work mode again. A saved Session the Host does not have is an error
(`session_not_found`, "Space does not create an empty one in its place"); the v1 `sessions.create` under Space's
id is deleted.

IPC and visible changes (this step): a saved Session the Host lost is an error instead of a new empty Session; a
draft the Host lost is made again only while Space keeps running (the draft record is in memory, so a Space restart
and a Host restart together lose it); Partner evidence is capped at 8,000 characters (was 14,000); the work-mode
revision is a string and the `supported` flag is gone; a Partner input whose lease record cannot be written fails
before it is sent, as a Coder one does; a Partner Workflow tool lease is not resumed after a reconnect.

Stays on v1, and why:

- `sessions.observe` events (RHA ~4349): they feed the live UI projection (`CoderSessionProjectionReducer`: items,
  turns, interactions, observation retirement). Moving to the v2 view; rc.7 delivered the fields it lacked.
- `status.snapshot` + `userInputs.listPending` for the Runtime profile (RHA ~2587-2594) and
  `permissions/userInputs.listPending` on interaction events (RHA ~4816): the profile shows Run detail the Host
  document and the v2 Run lack. The 50-Session limit is not the reason (`session.list` pages with `limit` ≤ 200 and
  `cursor`, session.ts ~213-227). Moves with the `sessions.observe` item.
- Workflow credential leases (`credentials.registerScoped/resumeScoped/revoke`, RHA ~5664-6059), `workflows.*` and
  the startup `registerSpaceHostTools` lease: batch 7. Actor settlement: batch 6.

## Open upstream items

- **Terminal shell choice: resolved upstream (2026-11-30).** KodaX-next-dev `ea8f01333` lets the local-plane connection (whoever reaches the local endpoint is the owner, even anonymous) send `session.settings.update {patch:{shellExecution: contract | null}}`; `session.settings.get/update` return it only in the local result, the Session view never shows it, and other planes get `forbidden`/`param_not_allowed`. An invalid contract is `invalid_params`. Every write bumps the revision, so Space reads `session.settings.get` and writes only when the contract differs (the v1 adapter already compares). `executionCwd` stays non-writable; it comes from `projectRoot` at creation. Needed from batch 5 (settings writes), so the local KodaX pack moves from batch 6 to batch 5.
- **`session.cancel` stale-Run reason: resolved upstream (rc.7, `08b6bd816`).** `session.cancel` now fails with `conflict` and reason `stale_run`; Space refreshes only on that reason and passes other conflicts on (RHA ~6129). Original ask: v1 refuses a Stop for a Run that already ended with `sessionStopConflict(..., 'stale_run')`, which puts the reason in `data.denialSource` (sdk-runtime.ts ~14127, ~25461-25466). `hostErrorFromV1` reads only `data.conflict` and `data.reason` (host-rpc.ts ~2069-2084), so the client gets `conflict` with reason `conflict`, the same as for `session_binding` and `run_ownership` (sdk-runtime.ts ~14101-14104). Ask: `session.cancel {sessionId, ifRunId}` fails with `conflict` and a documented reason (`stale_run`) when `ifRunId` is no longer the Session's Run. Until then Space treats any `conflict` from `session.cancel {ifRunId}` as that stale Run (RHA ~6130).
- **Workflow limits: resolved upstream (rc.7, `324fb1a94`).** `config.workflow {maxConcurrency, maxAgents, tokenBudget}` (`tokenBudget` 0 = none); where config and a Run both set a limit, the lower holds. Space work stays in batch 7. Original ask: Space keeps its own global Workflow policy (`workflow-policy.ts`, `workflow-policy.json`: maxAgents, maxConcurrency, tokenBudget) and sends it with every input (RHA ~5637). That duplicates Host configuration: v2 already has the Host-wide `config.workflow.maxConcurrency` (config.ts ~63), and the KodaX workflow engine already takes `maxAgents`/`tokenBudget` caps (packages/agent/src/workflow/process.ts ~158-160). Ask: `config.workflow` also takes `maxAgents` and `tokenBudget`. Space then writes all three through `config.update` and deletes its own store.
- **`SessionPolicy` verification contract: resolved upstream (rc.7, `4c2a7ee32`, `ea2d92e24`).** `SessionPolicy.verification` takes the full `TaskVerification` contract (incl. `rubricFamily: partner-research`); Space sends the Partner rubric with the expert checks through it (partner-host-tools.ts `partnerSessionPolicy`). Original ask: v1 profiles carry `verification` (`KodaXTaskVerificationContract`, packages/coding/src/execution-profile-contract.ts ~14, ~84; daemon schema.ts ~1277, ~1351), which the task evaluator reads apart from the instructions. `SessionPolicy.agentProfile` is a strict `{id, name, version, surface, instructions}` (session.ts ~106-112), so the Partner expert contract is dropped on v2 (partner-host-tools.ts ~165). Folding it into `instructions` does not reach the evaluator. Ask: optional `verification` with the same contract, trusted only.
- **Live Session and Runtime profile (triaged 2026-11-30 from a field inventory).** Three asks, all resolved upstream in rc.7 (`08b6bd816`: `runs[].waiting`, `notice.tokensBefore/tokensAfter`, `failure.providerRequestId/httpStatus`); everything else moves to v2 in Space:
  - Ask: a Run blocked on context capacity says why. v1 `onContextCapacityBlocked` (sdk-runtime.ts ~22366) holds the Run until a person changes model or compacts, and `contextRecovery {waitingSince, requiredTokens, availableTokens}` tells them; v2 Run and view Run have only `phase`. Shape: `waiting?: {kind: "context", since, requiredTokens?, availableTokens?}` on the view Run and `run.get`.
  - Ask: the compaction notice carries its numbers. The text is built in English (session-view-notices.ts ~85-91) and the notice has only `kind` (view.ts ~77-81); Space shows a localized before/after marker. Shape: `notice: {kind, tokensBefore?, tokensAfter?}`.
  - Ask: `outcome.failure` carries `providerRequestId?` and `httpStatus?` (run.ts ~73-87). Space shows both in the failure details; v2 already exposes `providerRequestId` on `activity.reasoning`.
  - Space moves to v2 (v2 is right; Space used v1 internals): cursors, seq, `journalEpoch`, `deliverySeq`, `transcriptRevision`, `outputSegment`, terminal `revision` → view epoch/revision; `turnId` → `runId` and `ViewItem.inputIds`; interrupt `entryId`/`deliveredAt` → the user `ViewItem` (`inputIds`, `at`); `lifecycleError` → `outcome.status: unknown`; `requirements.hostTools` ("Waiting for Space") → Space is the lease holder and knows its own connection; `activeSubtaskCount` → `activity.managedTask.pendingChildren`; per-Run `workMode` → the Session setting (locked once there is history); `lastActivityAt`/`sessionActivity` → `Session.lastMessageAt` plus the Host document `runs`; queued-input delivery → Space knows what it submitted; per-tool sandbox badge → view `sandbox`; `retriable`/`action`/`retryAvailableAt` → derived from `outcome.failure` and `endedAt`.
  - Space deletes (unread or dead): `queuePosition`, `initiatedBy`, `requirements.credential`, `stop.outcome/reason/resolvedAt/requestedAt`, `effectiveConfig` (toolScope comes from the policy Space set), `connection.profile`, `notifications`, `activeTools[].progress`, unused `managedTask` fields, and `autoModeDiagnostics` on permission requests (KodaX auto review no longer asks a person, guardrail.ts ~118-130, so the panel is dead).
- **Session writable roots: resolved upstream (rc.7, `4a48c8754`, `888b0c0d9`).** The local owner sets `session.settings.update {patch:{writableRoots}}` (≤16 existing absolute directories); text writes, the shell sandbox and Accept Edits honour them. Roots inside a KodaX home are allowed only where ADR-091 lets the agent write unasked (e.g. `wikis/<id>`). Needed by F154 (v0.2.6).
- **`agentMode` / `reasoningMode` / `thinking`.** Not an upstream gap: v2 uses fixed AMA plus `effort`/`planModeEffort`. Space maps its reasoning UI to `effort` when settings writes move (batch 5).
- **Not gaps (checked 2026-11-30).** The `observeHost` 50-Session limit (`session.list` pages, session.ts ~213-227; the host document "reads the rest", view.ts ~276). `session.compact` reason and provider (`compacted:false` is "too short", a failure is `unavailable` with reason `compaction_failed`, host-rpc.ts ~291-302; the provider comes from `leases.credential`). Legacy keys from `session.settings.get` (connection.ts ~136-147 parses against the contract and strips unknown keys). Reusing the Host's credential answering (Space answers its leases itself, `host-leases.ts`).

## Decisions (2026-11-29, confirmed with user and KodaX-next-dev)

- External agents: KodaX commit f3888d998 adds `actor.agents {sessionId, readOnly?}` → `{items:[{id,name,description?,protocol,configurationRevision,control,effects,dispatch:{status,reasons,retryAfterMs?}}]}` (replaces listDispatchable + preflight) and `actor.spawn` `agent:{id, readOnly? (default true), ifRevision?}` (errors: not_found agent_not_found, conflict revision_mismatch, unavailable agent_busy/retryAfterMs, invalid_state agent_unavailable; forkTurns/capabilities/leases with agent → invalid_params agent_params). Turn metadata (owner) has agentId, readOnly, protocol, expectedConfigurationRevision. Registration management stays `agent.registration.*` (owner). NOT yet in the installed rc.6 package: needs a local KodaX build+pack (do this in the actors batch).
- `/repair-identity`: delete from Space. No v2 method and no auto-repair: the KodaX scan found 6 legacy entries in 3 sessions, all from 2026-08, so automatic repair was closed as not worth the risk.
- Not needed: provider cache diagnostic hashes, repo_intelligence.trace, run stage (finalizing/verifying labels go away). Token usage rebuilt from `stats.requests` / view `activity.usage`; repo-intel readiness from `repo.intelligence.inspect`.
