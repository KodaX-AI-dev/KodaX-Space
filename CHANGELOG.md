# Changelog

All notable changes to KodaX-Space will be documented in this file.

KodaX-Space is the Electron desktop client for the [KodaX SDK](https://github.com/icetomoyo/KodaX) — Claude Desktop-style interactive surface, GUI alternative to the `kodax` REPL.

> **Historical gap note**: this file 0.1.3 / 0.1.4 / 0.1.5 / 0.1.6 没有正式 section。
> 期间 ship 的 features (F019/F020/F021/F022 + F005 sidebar overhaul / F011 / F026 / F038 等)
> 见 `docs/FEATURE_LIST.md` 真理源 + `git log v0.1.2..v0.1.7`。本 v0.1.7 起恢复正常 changelog 流程。
>
> **v0.1.7 状态**：tagged 但**release 撤回**(installer 白屏 + sessions 加载 bug)。
> v0.1.7 内容 (F011/F023/F024/F026/F038) 跟 v0.1.8 一起发。GitHub Releases 顶部仍是 v0.1.5，
> 0.1.7 这条 section 留作历史记录、git log 引用入口。

## [Unreleased]

## [0.2.0-beta.1] - 2026-12-31

Space aligns all workspaces to `0.2.0-beta.1` and upgrades to `@kodax-ai/kodax@0.8.0-beta.1` (`kodax/2` revision 13). [v0.1.47](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47) remains the stable release.

### Added

- Upgraded to published npm Registry `@kodax-ai/kodax@0.8.0-beta.1` (`kodax/2` revision 13), inheriting ADR-114 single async `run-status-index.json` locking and independent cleanup for `temporary: true` sessions, Codex CLI 0.179.0 bridging, embedded prompt tool-surface trimming, and ephemeral image compaction exit fixes.
- Display live provider retry progress (`activity.providerRetry` / `retryAt`) in the conversation activity spinner during transient provider retries.
- Align `kodax/2` rev 12/13 ephemeral media and context admission contracts (`prompt.ephemeral[].images` recovery validation plus localized `ephemeral_media_unsupported` and `ephemeral_context_unsupported` notices).
- Detect unchanged, already-ingested LLM Wiki source files via SHA-256 against `.wiki/manifest.json`, showing an **Unchanged** badge and skipping duplicate `raw/` copies and LLM runs with zero token spend.

### Fixed

- Guard `bash` probes (shell stages, redirections, environment variables, `cd` chains, glob prefixes, and inline scripts) and remaining path/code-analysis tools in `tool:before` to enforce per-session LLM Wiki mount isolation without affecting normal workspace commands or CLI sessions.
- Enforce per-session read-only protection on mounted wikis and their external manifest origin files (leaving project workspace files and writable wikis unaffected), and omit local filesystem absolute origin paths from Wiki ingest prompts and extracted sidecar headers.
- Fix activity spinner and queue projection edge cases: preserve active Run and provider retry status over lagging queued-only live snapshots, avoid `Sending` active-todo collisions and blank whitespace todo labels, and prevent UTF-16 surrogate pair splitting during queue truncation.

### Documentation

- See the [release notes](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-beta.1/docs/releases/v0.2.0-beta.1-release-readiness.md) and [中文用户手册](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-beta.1/docs/USER_MANUAL.zh-CN.md). Updated `space_manual` (`runtime-host` and `wiki` topics) alongside the bundled SDK's refreshed `kodax_manual`.

## [0.2.0-alpha.8] - 2026-12-29

Space uses `@kodax-ai/kodax@0.8.0-alpha.6` (`kodax/2` revision 11). [v0.1.47](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47) remains the stable release.

### Added

- Filter loaded projects and sessions in the sidebar. Combine a project name and title keywords, or switch to Recent to browse conversations by date. Escape restores the previous view.
- Press `Ctrl/Cmd+P` to search projects, session titles and saved messages across the current Coder or Partner workspace. Choose a message to jump to it. Use `Ctrl/Cmd+F` to continue searching within the conversation.
- A local index builds in the background. Message search matches all terms within one user or assistant message, in any order. It shows one excerpt per session for up to 50 sessions. Results may be incomplete during indexing.

### Fixed

- Sending from an older position returns to the latest message and resumes following the conversation. Scrolling up again lets you keep reading. Activity in a different session leaves your place intact.
- Search checks current history and project scope so archived sessions, deleted messages and superseded text drop out of results as the index refreshes.

### Documentation

- See the [release notes](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-alpha.8/docs/releases/v0.2.0-alpha.8-release-readiness.md) and [中文用户手册](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-alpha.8/docs/USER_MANUAL.zh-CN.md). The `sessions` topic in `space_manual` covers desktop search. The bundled SDK provides `kodax_manual` for Host and CLI behavior.

## [0.2.0-alpha.7] - 2026-12-28

Space uses `@kodax-ai/kodax@0.8.0-alpha.6` (`kodax/2` revision 11). [v0.1.47](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47) remains the stable release.

### Added

- Extension packs can contribute home cards, selectable layouts, local brand images and application menus. Organize packs separately in Coder and Partner or switch to a minimal home. Existing v5 and v6 packs remain supported.
- With no active session, choose a Skill from a home card or application menu, confirm creation of an empty session and verify the exact provider and Skill. Review the parameters before sending. Quick actions and the command palette require an existing session.

### Fixed

- Coder hides the composer while managing knowledge bases and restores the draft on return. Space checks mounts and provider permissions per session for built-in file and search tools. Unmounting leaves previous messages intact.
- Desktop packages include the PDF extraction worker. Extension fixes cover Partner session selection, duplicate creation, menu reloads and cached brand images.

### Documentation

- [Release notes and downloads](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-alpha.7/docs/releases/v0.2.0-alpha.7-release-readiness.md) · [中文用户手册](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-alpha.7/docs/USER_MANUAL.zh-CN.md). Use `space_manual` for Wiki and extension workflows and the bundled SDK's `kodax_manual` for Host behavior.

## [0.2.0-alpha.6] - 2026-12-24

This prerelease pairs Space with `@kodax-ai/kodax@0.8.0-alpha.6` (`kodax/2` revision 11). [v0.1.47](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47) remains the stable release.

### Changed

- Task Dock keeps open plan items and running child Agents visible alongside the latest three completed items and finished Agents. Expand older entries independently. Background commands also keep the latest three finished entries visible.
- Background command logs refresh while open and follow new output when scrolled to the end. Scroll up to read earlier output. The viewer refreshes once the command finishes to show its final output.
- The context gauge uses the effective auto-compaction threshold for its 70% and 90% warnings. The breakdown shows both the model window and the threshold.

### Fixed

- The updated SDK preserves copyable Unix file metadata and ACLs during trusted text replacement. Replacement files also clear inherited ACLs when the original had none. [KodaX 0.8.0-alpha.6](https://github.com/icetomoyo/KodaX/releases/tag/v0.8.0-alpha.6)

### Documentation

- Updated in-app `space_manual` topics and the Chinese user manual for Task Dock, background logs and the context gauge. The SDK supplies the refreshed `kodax_manual` and the underlying mechanism topics. [User manual](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-alpha.6/docs/USER_MANUAL.zh-CN.md) · [Release record](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-alpha.6/docs/releases/v0.2.0-alpha.6-release-readiness.md)

## [0.2.0-alpha.5] - 2026-12-24

This prerelease pairs Space with `@kodax-ai/kodax@0.8.0-alpha.5` (`kodax/2` revision 11). [v0.1.47](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47) remains the stable release.

### Added

- **Fast models by provider.** In Settings → Models & providers, search long tier lists or apply a recommendation from the provider’s catalog. Bulk apply fills empty fast tiers for configured built-in providers with a match. The composer marks fast and deep models.
- **Quick Ask** prefers the configured fast model and remembers your choice. Continue in Coder keeps the conversation and tries to restore the main model when known.
- **Automations and Wiki.** New automation forms start on the fast tier. An explicit model takes precedence at run time. Wiki ingest offers an opt-in fast model. Semantic lint uses it by default when configured.

### Changed

- Updated model context limits, provider presets and startup checks for the SDK client and media APIs. Submissions and Wiki synchronization share session settings and avoid redundant Host reads.
- Updated the in-app `space_manual` and [Chinese user guide](https://github.com/KodaX-AI-dev/KodaX-Space/blob/v0.2.0-alpha.5/docs/USER_MANUAL.zh-CN.md). The SDK supplies `kodax_manual` and the inherited mechanism topics.

### Fixed

- Clicking outside Quick Ask preserves an active or completed answer. Closing it, discarding custom provider edits and removing a saved key now ask for confirmation when appropriate.
- Provider and Partner connector rows accept clicks across the row. Menus stay open while the pointer moves, dialogs keep keyboard focus, and Enter during IME composition no longer submits affected forms. Network trigger inputs preserve edits while typing.
- Corrected fallback context limits for Kimi K3.1 Pro across provider routes. Updated regression coverage for provider editing, tier selection, confirmations and pending model changes.

## [0.2.0-alpha.4] - 2026-12-23

Prerelease of the `0.2.0` line (skipping `0.2.0-alpha.3` to align prerelease numbering with KodaX `0.8.0-alpha.4`), pinning the published npm Registry `@kodax-ai/kodax@0.8.0-alpha.4` (`kodax/2` revision 11, universal 5-platform native bundle). Latest stable remains [`v0.1.47`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47) (KodaX `0.7.97`). For the full diff since `v0.2.0-alpha.2`, compare [`v0.2.0-alpha.2...v0.2.0-alpha.4`](https://github.com/KodaX-AI-dev/KodaX-Space/compare/v0.2.0-alpha.2...v0.2.0-alpha.4); for everything since `v0.1.47`, compare [`v0.1.47...v0.2.0-alpha.4`](https://github.com/KodaX-AI-dev/KodaX-Space/compare/v0.1.47...v0.2.0-alpha.4).

### Changed & Performance

- **KodaX `0.8.0-alpha.4` (`kodax/2` revision 11, ADR-113)**:
  - Upgraded the pinned npm Registry dependency to `@kodax-ai/kodax@0.8.0-alpha.4` across root, desktop, and `package-lock.json`.
  - `spaceHostToolLease` now forwards optional rev 11 `HostTool.serialScope`, `HostTool.outputSchema`, and `HostToolResult.haltSerialScope` (so stateful Host tools can serialize across both `script` and `direct` modes and halt remaining same-scope calls with `SERIAL_SCOPE_HALTED` on fatal errors while preserving compatibility with rev 10 Hosts).
  - Inherits KodaX `0.8.0-alpha.4` Script and Host v2 improvements: typed `Promise<Leaf<T>>` Script signatures with `$defs`/`$ref`/`allOf` TypeScript aliases, capability-gated Script prompts and fail-open leaf input validation, Session-scoped warm QuickJS Worker reuse, incremental bracketed cell appends, Host v2 incremental `run-status-index` / split `HostDocument` refresh channels / identity-validated `FileSessionStorage` caches / source-stamp-cached `discoverSkills`, and hardened Windows effect Job PowerShell fallback (60 s startup budget) and same-process run-status write handling.
- **Faster Windows installation & packaging consolidation**: disabled `asar.smartUnpack` in favor of explicit native/runtime unpack rules, kept Electron-only libraries inside `app.asar`, consolidated physical pure-JS real-Node and ASRT dependencies (`yaml`, `fflate`, `jszip`, `pngjs`, `fast-xml-parser`, `pptxgenjs`, `zod`, `node-forge`, `commander`) into single-file esbuild bundles in `afterPack`, and deduplicated redundant Windows `node-pty` `build/Release/conpty` binaries when prebuilds exist (cutting `win-unpacked` from 3,227 to ~378 files and reducing Windows Defender scan overhead during NSIS extraction and Portable launch).
- **Runtime Host & Session Store performance**: `RuntimeHostAdapter` reuses authoritative `observeHost` `HostDocument` pushes instead of issuing redundant `session.list` calls on initialization, pushes, live run transitions, or background refreshes; `updateSessionSettings` skips Wiki mount synchronization when the provider did not change; and `session-store` routes reads through the singleton `SessionManager` to reuse SDK `FileSessionStorage` caches.
- **Shell startup & profile probe caching**: extended the cache TTL of passing shell startup probes and profile canary probes from 30 seconds to 10 minutes so turn-to-turn sends avoid spawning redundant shell processes, while failed probes keep retrying promptly.
- **Wiki snapshot capture performance**: `captureTrackedFiles` now reads tracked files with bounded concurrency (16) and reuses a stat-validated LRU cache (`size`/`mtimeNs`/`ctimeNs`/`ino`) outside a 2-second Git-style racy-clean margin.

### Fixed

- Pressing **Stop** on a newly submitted Run immediately after a previous Run completes no longer targets the already-ended Run ID when `observeHost` trails `observeSession` ([Issue 269](docs/KNOWN_ISSUES.md)). Previously `selectRuntimeStopIdentity` fell back to `projection.activeRun.runId` / `profileSession.activeRun.runId` without filtering `endedRunIds`, causing `session.cancel` to pass the completed Run ID (`stale_run`) and leaving the new Run running while a subsequent send queued as an interrupt waiting for a safe point.

### Documentation and qualification

- Aligned all four workspace manifests (`package.json`, `apps/desktop/package.json`, `packages/space-ipc-schema/package.json`, `packages/space-ui-kit/package.json`) and `package-lock.json` to `0.2.0-alpha.4` on Registry `@kodax-ai/kodax@0.8.0-alpha.4`.
- Updated `space_manual` (`tools` topic and inherited SDK `sdk`/`tools` mechanism topics from `0.8.0-alpha.4`; SDK's built-in `kodax_manual` remains untouched) and synchronized `README.md`, `README_CN.md`, `docs/README.md`, `docs/KODAX_CAPABILITY_LEDGER.md`, `docs/FEATURE_LIST.md`, `docs/features/v0.2.0.md`, `docs/KNOWN_ISSUES.md`, `docs/USER_MANUAL.zh-CN.md`, `docs/PRD.md`, `docs/HLD.md`, `docs/DD.md`, `docs/USAGE.md`, and `docs/BUILTIN_SKILLS.md`.
- Upgraded SDK compatibility tests (`kodax-runtime-compat.test.ts`, `partner-host-tools.test.ts`, `space-manual-topics.test.ts`) to verify `kodax/2` revision 11 contract schemas, live in-process `serialScope` / `haltSerialScope` enforcement, and `0.8.0-alpha.4` manual inheritance; canonicalized `os.tmpdir()` via `fs.realpath` in `scripts/test/consolidate-unpacked-deps.test.mjs` for macOS `/var` → `/private/var` symlinks; hardened `tests/e2e/sdk-unified-contract.spec.ts` to observe a non-terminal `activeRun` in `session.liveSnapshot` before clicking Stop; and added regression tests for packaging consolidation, Runtime Host `observeHost` reuse, shell probe TTL, Wiki snapshot caching, and `selectRuntimeStopIdentity`.
- Qualification is tracked in [0.2.0-alpha.4 readiness](docs/releases/v0.2.0-alpha.4-release-readiness.md).

### Known issues

- Issue 269 is resolved in this prerelease. Unchanged from `0.2.0-alpha.2`: on Windows, a sandboxed command shows no sandbox state in the Session statistics when the Runtime home is outside the user profile ([Issue 268](docs/KNOWN_ISSUES.md)); a permission dialog or question hides for up to about a second right after it first appears ([Issue 267](docs/KNOWN_ISSUES.md)); and the teardown of a release-script test can intermittently fail to verify its owned Host shutdown on a hosted Linux runner ([Issue 270](docs/KNOWN_ISSUES.md)).

## [0.2.0-alpha.2] - 2026-12-22

The second prerelease of the `0.2.0` line, carrying `v0.2.0-alpha.1` unchanged together with the six fixes below. The KodaX dependency stays at the published npm Registry `@kodax-ai/kodax@0.8.0-alpha.3` (`kodax/2` revision 10, universal 5-platform native bundle). Latest stable remains [`v0.1.47`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47) (KodaX `0.7.97`). For the full diff since `v0.2.0-alpha.1`, compare [`v0.2.0-alpha.1...v0.2.0-alpha.2`](https://github.com/KodaX-AI-dev/KodaX-Space/compare/v0.2.0-alpha.1...v0.2.0-alpha.2); for everything since `v0.1.47`, compare [`v0.1.47...v0.2.0-alpha.2`](https://github.com/KodaX-AI-dev/KodaX-Space/compare/v0.1.47...v0.2.0-alpha.2).

### Fixed

- Answered permission requests and questions are forgotten whenever the Runtime is replaced, including when the Runtime profile replaces `runtimeId` directly; before, only a connection push cleared them.
- Auto-follow stays off while rows are being read into a gap below the viewport on every path that syncs the follow state, by scroll, wheel, keyboard or touch, and until the reader's anchor is restored after the read. Before, a downward wheel at the bottom edge of the loaded rows jumped to the newest rows and lost the reader's row.
- A reader who reaches the newest rows while they are being read into the gap below keeps follow. The restore after the read no longer pins the view back above the rows it had just read, which happened when the rows landed while the reader scrolled to the end.
- A Skill dynamic-context command cancelled before it has left for its own process group is terminated by its PID as well. Before, such a cancellation found no group to signal and the command ran on with the descendants it went on to start.
- The Windows packaged probe compares the command's account name with the configured user without case and reads account names that contain spaces. Before, either difference made the probe report another account.
- Closing the transcript search returns to the newest rows when the search was opened before a newly opened Session had followed to them. While the app is following, the search now opens from the bottom even if the scroller is a frame behind; before, its origin was saved as the top of the list and restored there, which failed the macOS Intel packaged acceptance of this release's first attempt ([Issue 256](docs/KNOWN_ISSUES.md)).

### Documentation and qualification

- The F156 E2E case that checks a restored Skill receipt while the Host is stale dates its simulated stale connection ahead of the app's own profile refreshes. The app reasserts its connection on every refresh, by push and by snapshot reply, and the renderer keeps the newer one; on a loaded Linux runner a refresh landing between the case's stale push and its manual check made the restored draft take its automatic read and the case read the receipt twice. That failed Linux 2/2 of `ci.yml` on the `0.2.0-alpha.1` tag commit in all three attempts and passed on rerun. The `0.2.0-alpha.1` tree carries the old case; see [0.2.0-alpha.1 release verification](docs/releases/v0.2.0-alpha.1-release-verification.md).
- The E2E case that reads long task reports through a Space and Host restart brings the row under the reader's end into view, because a row the transcript window mounts after the restart can be a bounded preview that reads its whole body only once on screen; it also wheels once before it jumps to the top, so that a pending follow step cannot pull the reader back, and retries a row that remounts. That case waited 30 s for a report on the Windows E2E shard of `8e443296`, in all three attempts.
- The sandbox fallback unit cases pass a 60-second Bash command. A call's own timeout is also the budget the published SDK gives the sandbox preparation before it falls back to the host, and a cold hosted Windows runner spent more than the five seconds they passed before. That failed the Windows smoke build once, on `65d4487e`.
- The sandbox setup unit case for a child that dies without a result asserts the exit code and the child's stderr separately. With `NODE_USE_ENV_PROXY` set, Node prints an experimental warning to every child's stderr first, and the case's single pattern failed that way in the unit suite of a Linux arm64 virtual machine whose scripts set the switch for a forwarded proxy. The setup process reports the code and the stderr as designed.
- The saved-history search E2E case waits until the scroller has reached the bottom before it opens the search, the position the case is written for. Until then its precondition held only where the app follows a new Session to its end before the next key press arrives; on the Intel runner of the first release attempt the press came first. A browser unit case opens the search between the two steps with every animation frame held.

### Known issues

- The three known issues of `0.2.0-alpha.1` are unchanged: on macOS packaged builds, Stop pressed while the model stream is held can stay queued for a safe point for more than 20 seconds ([Issue 269](docs/KNOWN_ISSUES.md)); on Windows, a sandboxed command shows no sandbox state in the Session statistics when the Runtime home is outside the user profile ([Issue 268](docs/KNOWN_ISSUES.md)); and a permission dialog or question hides for up to about a second right after it first appears ([Issue 267](docs/KNOWN_ISSUES.md)).
- The teardown of a release-script test can report the shutdown of its owned Host as unverified on a hosted Linux runner and fail `build.yml`. It was seen once, on `2a1c49d8`, and passed on rerun and in eight repeats under full CPU load in a virtual machine ([Issue 270](docs/KNOWN_ISSUES.md)).

## [0.2.0-alpha.1] - 2026-12-21

The first prerelease of the `0.2.0` line, pinning the published npm Registry `@kodax-ai/kodax@0.8.0-alpha.3` (`kodax/2` revision 10, universal 5-platform native bundle). Latest stable remains [`v0.1.47`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47) (KodaX `0.7.97`). For the full diff since `v0.1.47`, compare [`v0.1.47...v0.2.0-alpha.1`](https://github.com/KodaX-AI-dev/KodaX-Space/compare/v0.1.47...v0.2.0-alpha.1).

### Added

- **F097 — Local Automations and Triggered Tasks**: a left-sidebar **Automations** workspace (Coder and Partner) holds persistent cross-session automations that the Space main process schedules and dispatches through the shared Host. One automation carries 1–10 triggers taken as a union: `schedule` (daily, weekdays or weekly at several times), `timer` (a fixed interval, optionally inside an active window), `once`, `watch` (a project directory or a log file tail), `feed` (RSS / Atom with keyword filters) and `data_watch` (an HTTP / HTTPS endpoint read by JSONPath, regex or text lines and compared with a condition), plus a manual **Run Now**. Change-gated `watch`, `feed` and `data_watch` probes are deterministic and cost 0 tokens while nothing changed: no Session, notification or badge is created, and the skip is only counted. Each real wake runs in an isolated Session that receives the last 1–3 delivered summaries, or in one dedicated Session, and a wake the model ends quietly is archived automatically. An unattended run never approves a permission request or a question and surfaces it through the notification and badge. Missed-run and overlap policies, a 30-second buffer after sleep, two-phase trigger cursors with crash recovery and four probe error classes (transient back-off, `auth` and `policy` pauses, confirmed `schema_drift`) pause an automation as **Needs Review** instead of reporting silence. Cloud metadata ranges are always blocked, a public URL can neither redirect nor resolve into the local or private network, and a local or LAN target typed into the form is allowed and labelled. In a conversation, `space_automation_propose` drafts an automation that the user confirms in an in-chat card (triggers, next runs, project, tool profile, permission and Session mode, with a prominent warning for AI-proposed local or LAN targets) before anything is saved; Plan Mode and credential fields are refused. The Task Dock **Background & schedules** section remains the home of in-session timers and background shells.
- **Fast and deep model tiers per provider**: a built-in provider gains an optional fast and deep tier model in `~/.kodax/config.json#providerModelTiers` through **Configure** on the provider row, and a custom provider carries `fastModel` / `deepModel` in its form. While the provider is active, child agent `model_hint`, side queries and session titles take the tier model in the order provider tier, global tier, active model.
- **F152 — SDK v2 Host Migration & Continuous Session Transcript**: completed full cutover from the retired v1 daemon protocol to the public `@kodax-ai/kodax/client` v2 Host protocol (`kodax/2`), unified Partner onto a `session.policy.update` preset (ADR-012), and merged live and saved history into a single continuous per-session transcript with auto-filling gaps and seamless search jumps.
- **F154 — LLM Wiki Knowledge Base** (Coder and Partner): full-cover Knowledge Base workspace reachable from the left sidebar with an LLM Wiki template launcher (`general`, `project`, `research`, `dossier`), existing-folder / Obsidian onboarding, inline project selector and explicit project mount labels, per-project multi-wiki mounts with per-mount read-only lock (`readOnlyRoots`) and provider allowlists, out-of-project Markdown viewer with `[[wikilink]]` navigation, isolated binary extraction shadows (`.wiki/extracted/`), rotating `temporary: true` maintenance sessions with optional post-batch Organize, two-layer Lint (deterministic + LLM semantic check & selective fix), per-run snapshot Diff with one-click Undo, first-party builtin `wiki` skill (bringing Space's bundled builtin skills to 18), and lossless `partner-kb.json` migration.
- **F155 / F156 & LLM-First Declarative UI Extension Authoring (`space_extension_propose`)**: pure JSON `.space-extension` manifests (v5 templates and v6 exact Skill bindings verified in packaged Space against rev 9 Hosts with receipt recovery across restarts and draining), plus `space_extension_propose` lent to the shared Host (paired with the `space-ui-extensions` topic in `space_manual`) so the assistant can draft validated v5/v6 UI extensions and present a trusted live preview & TOCTOU-bound confirmation dialog (`SpaceExtensionProposalDialog`) without editing source code or allowing silent installation; discoverable via **Settings → Extensions** ("Create with AI" / "Edit with AI"), the **Command Palette**, and active quick-action **"More"** menus.
- **Run Pause / Resume, Human Handoff (G01), and Background / Schedule Controls (G02)**: active Runs can now be paused at atomic boundaries (`session.pauseRun` → `run.pause`) and resumed (`session.resumeRun` → `run.resume`) directly from the composer toolbar without stopping background shells; Host `handoff` interactions render as amber in-stream handoff cards with instructions, optional notes, and explicit `completed` / `failed` / `cancelled` actions (`interaction.respond`); the Task Dock gains a `Background & schedules` section (plus a compact composer status bar when active) displaying `wake` hold reasons, running/ended background shells with live spinners, ticking elapsed timers, log view, and single/all stop (`session.stopBackground`), and session schedules with two-step revoke (`session.listSchedules` / `session.deleteSchedule`); and while background shells keep running after a turn ends, the top summary bar shows a live spinning "Background shell running" status with a clickable **Background N** chip (instead of green "Run complete") and the transcript tail spinner keeps the animated `RunMark`, command preview, and elapsed timer visible.
- **Orthogonal Script tool orchestration mode (`toolMode: 'script' | 'direct'`)** aligned with KodaX `FEATURE_330` (ADR-101, Host Protocol v2 revision 7): `workMode` is narrowed to `agent` / `coding` (with lazy migration for saved `workMode: 'script'`), an orthogonal **Script** toggle beside the work-mode picker and `/script [on|off]` slash command switch `toolMode` at any idle boundary even after work mode is locked (defaulting to `'script'`), and `script_exec` calls render as collapsible cards showing tool call summaries, errors, and `settledCallsNote`.
- **OpenAI Responses API, `baseProvider`, and `models[].capabilityPreset` on Custom Providers**: custom providers now support `api: 'chat-completions' | 'responses'` (native `/responses` with `store: false` and encrypted reasoning replay), `baseProvider` inheritance from built-in providers, per-model built-in capability presets (`modelCapabilityPresets` → SDK `models[].capabilityPreset` for custom relays/gateways on Chat Completions / Anthropic), and `videoInput` / `maxVideoBytes` controls across IPC schema, persistence, `~/.kodax/config.json` merge, connection probing, and the Custom Provider form.
- **Native Video Input (`FEATURE_338`, ADR-108)**: drop or pick supported video clips (`.mp4`, `.mov`, `.webm`, `.mpeg`, `.mpg`, `.avi`, `.flv`, `.wmv`, `.3gp`, `.3gpp`; `.ts`/`.mts`/`.cts` are never treated as video) directly into the composer with up-front model capability and inline size-cap warnings, main-process magic-byte validation, `video_input_unsupported` draft-restoring rejection, and clickable video chips in the transcript.
- **Host v2 `session.rename` & Thinking Duration (`FEATURE_324`)**: renaming a session syncs `session.rename` to the KodaX Host (`titleSource: 'custom'`) so automatic naming does not overwrite manual titles, and completed thinking blocks display elapsed seconds (`endedAt - at`).
- An approval for a file tool shows the change it would make: the added and removed lines, with a note when the Runtime cut a large change short. It replaces the raw edit input in the approval dialog.
- A send that a Session refuses because its recovery stalled for more than 10 minutes says so and tells you to restart the Host, instead of the message for a recovery still in progress.

### Changed

- **Provider settings redesign**: **Settings → Models & providers** lists the built-in providers as single-column rows with a status, the default model and tier chips. Clicking a row expands it in place to save or remove the key, set the fast and deep tiers, run the connection test and set the default, and an **All / Configured** filter narrows the list. Creating or editing a custom provider opens a two-column view with Connection and Models & tiers sections, a collapsed advanced area and a sticky connection-test and tier-routing sidebar. External Agents edit and create forms open inline below the edited card or next to the bottom Add button.
- **Sidebar attention bar**: the Windows taskbar overlay and tray, macOS Dock and Linux launcher badges and a new bar in the left sidebar count the same Sessions: only those you can reach from Space (in an active, collapsed or archived project, pinned, or currently open), most urgent first. The bar shows how many await confirmation, failed or finished unread, jumps to each one and marks all as read. Welcome drafts and orphan external Runs no longer inflate the badge.
- **Space and KodaX Host catalogs** now refresh per project, preserve explicit Skill picks across name collisions, and search beyond the first IPC page. Pending Skill receipts remain readable when an established Host connection is draining or no longer offers Skill submission.
- Packaged Space now uses the connected Host to verify and submit explicitly selected Skills. Older Hosts keep text templates available. [Windows x64 verification](docs/test-guides/FEATURE_156_v0.2.12_TEST_GUIDE.md#packaged-host) used a local SDK build.
- Space now pins the published npm Registry `@kodax-ai/kodax@0.8.0-alpha.3` package (`kodax/2` revision 10, universal 5-platform native bundle; supersedes local Windows-only `0.8.0-alpha.1` snapshot `f7eb1c2e`). Revision 10 adds `input.submit` `prompt.ephemeral` context entries, which reach the provider for one Run and are never written to the Session history, and `config.update` `providerModelTiers`. Runs that exhaust automatic output-limit continuations project `terminal.code: 'output_limit'` with a localized partial-answer notice (and Wiki maintenance treats limit interruptions as item failures rather than batch cancellations), info notices preserve `output_limit_continuing` / `output_limit_exhausted` `noticeCode`, live `activeTools` projections format numeric tool progress (`progressValue`/`progressTotal`) consistently with transcript cards, Host close cleanup logs sanitized warnings instead of swallowing errors, and `space_manual` aligns with `0.8.0-alpha.3` (`models[].capabilityPreset` precedence, `output_limit` recovery, structured loop-breaker terminal codes, and sandbox write masking of `notes/` and `projects/<key>/notes/`). SDK compatibility tests verify `kodax/2` rev 10+, conformance fixtures, and core rev 10/catalog methods. Package smoke checks include the search worker, script workers and protocol JSON files. The development link exposes the protocol JSON exports.
- Use `/goal update [<objective>] [--tokens N|none]` to revise a goal or remove its budget while keeping measured usage. Use `/goal resume [--tokens N]` to raise the budget when resuming. Tool progress now shows counts alongside any status text.
- Built-in SDK skill discovery covers `visual-craft` alongside `visual-review`, `HostToolHandler` threads `lease.cancel` `AbortSignal` and `toolCallId` correlation, Space Control UI tools are declared `scriptCallable: false`, and transcript projection preserves thinking `endedAt` and `notice.code`. A run stopped at the Host's time limit reports `time_limit`, and Runtime integration health can list the served Host's own `host.json`.
- Memory shows the notes KodaX keeps (KodaX FEATURE_308) and reads them over the v2 Host protocol. The Memory panel has two tabs: notes waiting for your confirmation, and all notes with their description, why, check, body and read count. Approve and forget act on the revision you saw. `/memory` takes `list`, `candidates`, `show`, `approve`, `forget`, `open` and `help`; an id present in both scopes is written `project:<id>` or `user:<id>`. To add or change a note, tell the agent in the conversation.
- Space stops the Host with `kodax host stop` and treats the renamed `stopped` result as "no Host running". The manual names `kodax host stop`.
- `/clear` starts a new conversation and leaves the cleared one in Recents, as the KodaX CLI does. The conversation comes from the Host's history, which cannot be wiped. The command palette's Clear conversation action is gone.
- Saved conversations are listed even when no provider is configured. Starting a conversation without one says so and points to Settings.

### Fixed

- A history read issued right after a Run completes no longer reports an unsent draft on macOS and Linux. The admission reply of the first input now releases the draft suppression; before, it waited for the Session observation, which the `run.wait` reply could overtake.
- The composer's execution facts stay silent during a normal Run and appear only when the Run's work mode departs from the Session setting or the reasoning effort was omitted or fell back. Live Run projections report `workMode`, `toolMode`, the active subtask count and command sandbox observations.
- An explicit Skill sent while a Run is active is queued for the after-turn boundary instead of being rejected, even when Enter was pressed. A completed Run whose outcome is still settling no longer blocks a fresh send, a steer that misses its window or targets a stale Run is reported as a not-admitted send that can be retried, a full after-turn queue no longer locks retries, and Enter queues after-turn while the Run waits on a pause or a handoff.
- A send right after a Stop whose result the Host could not confirm no longer starts a second Run while the first may still be active. New input keeps waiting while the stopped Run was cancelled locally and its Stop is unconfirmed; a Run that has completed and is only waiting for its outcome still lets a new send through.
- A permission request or question answered in Space no longer returns while the Runtime profile catches up. The profile follows the Host document, which can still list the answered interaction as pending after the Session view has moved on; a slow machine showed the same command prompt again right after **Allow once**. Projections now skip the interactions this window already answered.
- A scroll event that arrives while rows are being read into a gap below the viewport no longer makes the view jump to the newest rows once they land. The transcript took the bottom edge of the loaded rows for the end of the conversation and followed again there; on a slow machine the clamped scroll event of the gap row's loading state arrives after the read began, and the reader was pulled to the bottom when the page came in.

### Removed

- The Workflow Launcher no longer offers an external Agent override that the shared Host cannot apply. External tasks remain available separately.
- The Learned Skills section of the Task Dock, `/learn`, `/skill pending`, `/skills pending|ledger`, `/workflow pending` and `SPACE_DISABLE_LEARNING_MUTATIONS`. KodaX no longer learns Skills on its own (KodaX ADR-085); a session's lessons are saved as memory notes. A learned Skill you approved becomes an ordinary user Skill once, when the Host starts.
- The Mock provider. Every conversation runs on the KodaX Host with a configured provider.
- The Memory Inbox, Refs, Governance and Hints tabs, `/memory inbox|pending|reject|curate`, and the `memory.readRef`, `memory.curate`, `memory.pack` and proposal IPC. KodaX replaced that memory control plane with notes.

### Documentation and qualification

- Aligned all four workspace manifests (`package.json`, `apps/desktop/package.json`, `packages/space-ipc-schema/package.json`, `packages/space-ui-kit/package.json`) and `package-lock.json` to `0.2.0-alpha.1` on Registry `@kodax-ai/kodax@0.8.0-alpha.3`.
- Updated the in-app `space_manual` (`wiki` and `automations` topics added; `overview`, `runtime-host`, `ui-map`, `composer`, `custom-providers`, `providers`, `sessions`, `task-dock`, `workflow`, `external-agents`, `memory`, `permissions`, `space-ui-extensions`, `skills`, `slash-commands`, `command-system`, `image-paste`, `partner` aligned with current code; SDK's built-in `kodax_manual` remains untouched) and synchronized `README.md`, `README_CN.md`, `docs/USER_MANUAL.zh-CN.md`, `docs/README.md`, `docs/FEATURE_LIST.md`, `docs/features/v0.2.0.md`, `docs/KODAX_CAPABILITY_LEDGER.md`, `docs/USAGE.md`, `docs/PRD.md`, `docs/HLD.md`, `docs/DD.md`, `docs/BUILTIN_SKILLS.md`, and `docs/KNOWN_ISSUES.md`.
- The release workflow's Windows installer build sets `KODAX_HOME` under a folder of its own. The packaged Host probe, part of the packaging smoke since the v2 Host cutover, now creates that folder before it asks for a probe folder beside it; it stopped with `ENOENT` at the Worker probe whenever the sandbox preparation had not created the folder.
- The packaged Host probe of the Windows installer build proves the shell sandbox by the account that ran the command when the SDK's execution statistics lost the observation ([Issue 268](docs/KNOWN_ISSUES.md)). The first release run stopped at that probe: granting the sandbox account access changes the change time of the statistics journal, the SDK then records no sandbox observation for the call, although the command ran sandboxed.
- `ci.yml` gives each E2E shard 75 minutes instead of 45. The Windows shards spend 30 to 40 minutes in E2E on the hosted runners once retries land, and the 45-minute limit cancelled one in two runs before this release.
- E2E reads of the Electron main process (`readMainProcess`) repeat an evaluation that the inspector collected while the app allocates, which Playwright reports as a destroyed context. Four reads without that repeat stopped in `ci.yml` between December 18 and 21 and passed only on retry. All six upstream queue cases of [Issue 265](docs/KNOWN_ISSUES.md) pass against the published SDK.
- The E2E case that wheels a 260-turn conversation to its start after a held native scrollbar drag allows a minute for the traversal. A slow hosted runner read up to turn 77 in the 20 seconds before, which stopped the Windows shard 2/2 of `ci.yml` on `4ce4cb59` in all three attempts.
- The browser test of filling the gap below a located page also sends a scroll event after the read began. That is the order a slow machine produces, and it failed the `macos-15-intel` unit tests on `4ce4cb59`; the case reproduces here with the renderer's CPU slowed 20 times, and at full speed once that scroll event is part of the test.
- This is a prerelease on the `0.2.0` line (`prerelease=true`); latest stable remains `v0.1.47` (KodaX `0.7.97`), and F157 (Extensible Home & Menus) remains planned for the final `0.2.0` release. Qualification is tracked in [0.2.0-alpha.1 readiness](docs/releases/v0.2.0-alpha.1-release-readiness.md).

### Known issues

- On macOS packaged builds, Stop pressed while the model stream is held can stay queued for a safe point for more than 20 seconds. The send right after Stop still appears in the transcript. The case passed on Windows in both local packaged runs and was seen only on a developer Mac, in 3 of 10 attempts before and 4 of 10 after this release's transcript follow fix ([Issue 269](docs/KNOWN_ISSUES.md)).
- On Windows, a sandboxed command shows no sandbox state in the Session statistics when the Runtime home is outside the user profile, as it is on the hosted runners: the sandbox's access grant changes the change time of the SDK's statistics journal, which then records no observation for that call ([Issue 268](docs/KNOWN_ISSUES.md)).
- A permission dialog or question hides for up to about a second right after it first appears ([Issue 267](docs/KNOWN_ISSUES.md)).

---

## [0.1.47] - 2026-12-10

The first stable release of the 0.1.47 line, pinning the published stable KodaX `0.7.97`. Every capability contract and fix of the rc.1 to rc.11 candidates ships unchanged; this section lists what changed after rc.11. For the whole line since v0.1.46, compare [`v0.1.46...v0.1.47`](https://github.com/KodaX-AI-dev/KodaX-Space/compare/v0.1.46...v0.1.47).

### Added

- Custom providers can inherit a built-in provider. The Custom Provider form has an optional "Inherit built-in provider" field with a preset for each official endpoint that fills in its protocol, Base URL and default model. Set it for a second API key on an official endpoint and the provider inherits that built-in provider's model list, context and output limits, reasoning settings, prompt-cache capabilities, cost rates and wire details, when the protocol and the normalized Base URL are the official ones; with another endpoint it stays a plain custom provider. The field is carried by Space's IPC schema, the local provider config store, the SDK config sync and `provider.list`, which resolves the inherited model list for a provider that sets no list of its own and marks it `inheritedModels`, so opening the form leaves that list blank and saving does not freeze it.

### Changed

- Space uses KodaX `0.7.97` stable, which finalizes the `0.7.97` line beyond rc.11 and keeps every rc.11 client contract. It brings the fixes and hardening backported after rc.11:
  - Session-view retry, recovery, rate-limit and auto-compact notices stay ordered ahead of thinking and assistant output across live streaming, mid-stream `replace` retries, commit, and reload. Space's transcript projection is pinned to that order by a test.
  - Stable Session tool lists and cached-prefix reuse for compaction.
  - Windows shell execution hardening (`-EncodedCommand` and a fail-closed `cmd.exe`), a deterministic L1 loop circuit-breaker, and the `RUNAWAY_STREAM` repetitive-stream abort.
  - A CRLF `edit` trailing line-break fix, default reasoning inheritance on always-thinking models, and partial multi-question `ask_user` acceptance.
  - Model-level vision checks: `read` refuses local images on a text-only model.
  - Top-level KodaX state-directory matching, and sandbox credential isolation for `auth.json`, `mcp-tokens/` and `mcp-clients/`.
  - Skill symlink escape rejection, lazy extension loading on a redundant `daemon serve`, and parallel per-Session MCP startup rebuilds.
- The built-in `mimo-coding` provider speaks the OpenAI-compatible protocol, as the SDK catalog says.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, HLD, DD, doc index, feature list, version design, usage guide, user manual, known issues, capability ledger, builtin skill note) with this release: a custom provider can inherit a built-in provider, and the stable SDK's state-directory rule, sandbox credential isolation, loop circuit breaker and `RUNAWAY_STREAM`. The in-app `space_manual` `custom-providers`, `permissions` and `troubleshooting` topics and the user manual describe these rules; the SDK's own `kodax_manual` is never overwritten. The version design gets a section for SDK 0.7.97.
- This is the first stable release of the 0.1.47 line. Space v0.1.47 with KodaX 0.7.97 becomes the latest stable pair and replaces v0.1.46 / KodaX 0.7.96; Windows and Linux installations on the stable channel receive it through the in-app update, and macOS still updates by manual DMG download. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), Issue 256 and Issue 259 (below), on-machine acceptance of the Linux packages on Anolis OS 8.10 (x64 and arm64) and external account/customer-OS acceptance remain explicit limitations, not silently closed items. Issue 263 awaits confirmation on the reporting machines, Issue 264 on the customer's AppImage machine, and the customer-machine confirmations pending for Issues 257, 258 and 260 are still pending. KodaX 0.7.97 lists three open items that ship with this release (SDK Issues 480–482), described under Known issues; Space's tests do not exercise them against a live model. Qualification is tracked in the [0.1.47 readiness record](docs/releases/v0.1.47-release-readiness.md).

### Known issues

- The loop circuit breaker blocks the fifth identical tool call and the fifth round of an alternating cycle, and ends the model loop when one tool has failed eight times in a row or when three interventions in a row bring no progress. A Run it ends shows as normally finished with its last reply; the reason is in the Runner result only, so the transcript carries no notice naming the blocker (SDK Issue 480). Read the last tool results and continue with a different approach.
- A tool outside the SDK's built-in list never resets the circuit breaker's counter, whatever it changes. This includes the tools Space adds on top of the SDK tool set and tools an extension provides (SDK Issue 481). `KODAX_STALL_DETECT=0` in the environment of the Host process turns the detector off, warnings included.
- Automatic compaction sends its summary instruction only through the provider's ephemeral suffix, which a provider class registered at runtime may not lower onto the wire (SDK Issue 482). Space registers its custom providers through the SDK's own protocol implementations and registers no provider class of its own.
- On Windows, where `%LOCALAPPDATA%\KodaXNativeArtifactsV3` cannot be created, the Coder service starts, but text-tool writes fail with `[native_artifact_provision_access_denied]` until security software allows that folder or its permissions are repaired (Issue 257 follow-up). The Win10 machines that reported the rc.10 startup failure have not yet confirmed this line.
- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The SDK's file credential store does not say which step failed, and the fix is not part of this release.

## [0.1.47-rc.11] - 2026-12-07

### Changed

- Space uses KodaX `0.7.97-rc.11` (SDK Issues 476–479, ADR-104). On Windows, normal Host startup (Job supervision, SID probe, process helper, text binding and elevated setup helper) now runs the shipped, hash-checked `kodax-windows-sandbox.exe` directly from the install folder instead of copying a host-only image into `%LOCALAPPDATA%\KodaXNativeArtifactsV3`, eliminating the unsigned self-copy path for users without sandbox enabled. Only sandbox activation still writes a protected copy under `%LOCALAPPDATA%\KodaXNativeArtifactsV3`, and `kodax-windows-sandbox.exe` now carries PE version metadata and an `asInvoker` manifest.

### Fixed

- Windows native artifact and sandbox cache failures (`native_artifact_missing`, `native_artifact_removed_after_provision`, `native_artifact_provision_access_denied`, `native_artifact_cache_path_unsupported`) are treated as non-retryable on startup, keep the real helper error visible after path redaction (including install paths with spaces such as `KodaX Space`), and map to distinct localized recovery messages in both the startup banner and the Windows sandbox setup flow.
- A fresh profile no longer mistakes its own first start for an upgrade from an older version. On a slow machine the project list could be written just before Space decided whether to look for credentials stored by an older version, and the app then read the OS keyring for the rest of that launch. The decision is now made before the workspace window opens.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, HLD, DD, doc index, feature list, version design, usage guide, user manual, known issues, capability ledger, builtin skill note) with this release candidate: the Windows Host runs its native helper in place from the install folder, a native helper failure names one of four non-retryable codes, and Space shows a hint for each of them. The in-app `space_manual` troubleshooting topic and the user manual describe where the helper runs and what to do for each code, and both tell a Windows user to exit every running KodaX before an update, because a running Host keeps the helper open in the install folder; the SDK's own `kodax_manual` is never overwritten. The version design gets a section for SDK rc.11.
- This is a release-candidate prerelease on the rc.11 SDK; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), Issue 256 and Issue 259 (below), on-machine acceptance of the Linux packages on Anolis OS 8.10 (x64 and arm64) and external account/customer-OS acceptance remain explicit limitations, not silently closed items. Issue 263 awaits confirmation on the reporting machines, Issue 264 on the customer's AppImage machine, and the customer-machine confirmations pending for Issues 257, 258 and 260 are still pending. The Win10 startup failure reported on rc.10 (the Issue 257 follow-up) is not yet confirmed fixed on the reporting machines. Locally, with a fresh profile, the Host starts and a text-tool write lands without creating anything under `%LOCALAPPDATA%\KodaXNativeArtifactsV3`; where that folder cannot be created at all, the Host still starts, but the first text-tool write fails with `[native_artifact_provision_access_denied]` inside the Run. Space's tests cover how Space handles the four codes, against simulated startup and setup failures; the in-place run itself is the SDK's. Qualification is tracked in the [rc.11 readiness record](docs/releases/v0.1.47-rc.11-release-readiness.md).

### Known issues

- On Windows, where `%LOCALAPPDATA%\KodaXNativeArtifactsV3` cannot be created, the Coder service now starts, but text-tool writes fail with `[native_artifact_provision_access_denied]` until security software allows that folder or its permissions are repaired (Issue 257 follow-up). The Win10 machines that reported the rc.10 startup failure have not yet confirmed this build.
- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The SDK's file credential store does not say which step failed, and the fix is not part of this release.

## [0.1.47-rc.10] - 2026-12-04

### Changed

- Space uses KodaX `0.7.97-rc.10`. Full access now asks only before deleting an important folder: recursive deletion of the filesystem or a drive root, a top-level folder of a drive or of the home folder, the home folder, or the project or a folder above it, and a glob such as `rm *` that empties one of them, with or without `-r`. `mkfs`, `dd` to a device, fork bombs and deeper deletions outside the project run without a card. Under Full access, writes to `extensions/` and `integrations/` no longer ask; Accept edits and Auto still ask one call at a time. The Full access mode descriptions and both manuals say so.
- MiniMax Coding adds MiniMax-M4 (1M context, image input). The default stays MiniMax-M3.1 Flash. MiniMax-M3, MiniMax-M2.7 and MiniMax-M2.7-highspeed leave the list because MiniMax no longer offers them on the plan; a session or `config.json` that names one must switch to M4 or M3.1 Flash.

### Fixed

- A provider with a very short API key (such as `1`) no longer turns one streamed reply into a pile of replies that each repeat a longer prefix of the answer. KodaX's credential redaction rewrote message ids that happened to contain the key, so every streamed piece started a new message.
- The Auto reviewer model set in `~/.kodax/config.json` (`autoMode.classifierModel`) or in `KODAX_AUTO_MODE_CLASSIFIER_MODEL` is now applied by KodaX itself as each session's default; a session's own choice still wins. Space no longer copies it into session settings.
- After you approve a change to a file outside the workspace, the agent's `undo` of that change now runs instead of being refused.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, HLD, DD, doc index, feature list, version design, usage guide, user manual, known issues, capability ledger, builtin skill note) with this release candidate: the Full access ask narrowed to deleting an important folder, direct `extensions/` and `integrations/` writes under Full access, the reviewer model the Host applies from `config.json`, the MiniMax Coding catalog change and the short-key streaming fix. The in-app `space_manual` `permissions` and `providers` topics carry the same rules; the SDK's own `kodax_manual` is never overwritten. The version design gets a section for SDK rc.10.
- This is a release-candidate prerelease on the rc.10 SDK; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), Issue 256 and Issue 259 (below), on-machine acceptance of the Linux packages on Anolis OS 8.10 (x64 and arm64) and external account/customer-OS acceptance remain explicit limitations, not silently closed items. Issue 263 awaits confirmation on the reporting machines and Issue 264 on the customer's AppImage machine; the manual cases of the F151 and F152 guides and the customer-machine confirmations pending for Issues 257, 258 and 260 are still pending. The commands that Full access no longer asks about (`mkfs`, `dd` to a device, fork bombs and deeper deletions outside the project) were not run against a live model on the release build; the rules are the SDK's. A contract test against the pinned SDK checks the other half of the change on the real Runtime: Full access writes `extensions/` and `integrations/` without a permission request, and Accept edits still asks. Space's other tests cover the cards the Runtime sends. Qualification is tracked in the [rc.10 readiness record](docs/releases/v0.1.47-rc.10-release-readiness.md).
- The disaster-recovery fallback test reads the SDK's published Codex CLI default from a home without a `~/.codex/config.toml`. The SDK prefers the model configured there, so on a machine whose Codex CLI names another model the test failed although Space's fallback (`gpt-6.2-sol`) was right.

### Known issues

- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The SDK's file credential store does not say which step failed, and the fix is not part of this release.

## [0.1.47-rc.9] - 2026-12-02

### Changed

- Settings → Skills now shows "Open folder", "Install from folder…" and "Install from ZIP…" under both the user and the project skills folder. "Open folder" creates the folder when it does not exist and opens it in the file manager; copy a skill folder (the one containing `SKILL.md`) into it and it shows up the next time you type `/`, without a restart. The two install dialogs now start in Downloads instead of whatever folder Space used last.

### Fixed

- Enterprise licenses signed with the rotated production key `kai-prod-2026-q4` are accepted. Licenses already issued under `kai-prod-2026-q3` keep working.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, HLD, DD, doc index, feature list, version design, usage guide, user manual, known issues, capability ledger, builtin skill note) with this release candidate. The in-app `space_manual` `skills` topic describes the new buttons; the SDK's own `kodax_manual` is never overwritten.
- This is a release-candidate prerelease keeping the published `0.7.97-rc.7` SDK unchanged; stable remains v0.1.46. Every limitation carried by rc.8 still applies, including Issues 256 and 259 below. Qualification is tracked in the [rc.9 readiness record](docs/releases/v0.1.47-rc.9-release-readiness.md).

### Known issues

- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The fix is not part of this release.

## [0.1.47-rc.8] - 2026-12-01

### Changed

- When the selected model does not accept image input, the composer now says so as soon as an image is attached, before the message is sent. Sending is not blocked; the send-time check still refuses the images and restores the draft.

### Fixed

- Sending images to a text-only model (for example `glm-5.3`) no longer leaves the unsent message in the conversation. Space rejected the send, but its bubble stayed. After the user removed the images and sent the text again, the old bubble moved below the new answer. The send is now refused as "the selected model does not accept image input": the draft and images return to the composer, and no bubble is left behind. A send that failed for other reasons and was restored to the composer could also reappear at the bottom of a session that had loaded saved history; it now stays hidden unless the Runtime turns out to have taken it.
- An interrupt that was not delivered before the run ended, or a queued input with images that was taken back, now stays where it was sent instead of moving below every later turn. A local command notice such as `/status` shows above a message queued after it.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, HLD, DD, doc index, feature list, version design, usage guide, user manual, known issues, capability ledger, builtin skill note) with this release candidate: the upfront composer warning when attaching images with a text-only model, clean send-time refusal (`image_input_unsupported`) with draft and image restoration, live-tail persistence for ambiguous send failures once saved history is loaded, and send-time placement of undelivered interrupts, withdrawn queued inputs and local notices. The in-app `space_manual` `composer` and `image-paste` topics carry the same rules; the SDK's own `kodax_manual` is never overwritten.
- This is a release-candidate prerelease keeping the published `0.7.97-rc.7` SDK unchanged; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), Issue 256 and Issue 259 (below), on-machine acceptance of the Linux packages on Anolis OS 8.10 (x64 and arm64) and external account/customer-OS acceptance remain explicit limitations, not silently closed items. Issue 263 awaits confirmation on the reporting machines and Issue 264 on the customer's AppImage machine; the manual cases of the F151 and F152 guides and the customer-machine confirmations pending for Issues 257, 258 and 260 are still pending. Qualification is tracked in the [rc.8 readiness record](docs/releases/v0.1.47-rc.8-release-readiness.md).

### Known issues

- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The SDK's file credential store does not say which step failed, and the fix is not part of this release.

## [0.1.47-rc.7] - 2026-12-01

### Added

- Files copied in the system file manager can be pasted into the composer. They become references exactly like dragged files: project files as `@path`, outside files as file links, image files as inline images, up to 32 references. Pasting images alone still works without an open project.

### Changed

- Space uses KodaX `0.7.97-rc.7`. Full access now asks before a command nobody can undo: recursive deletion of the root, the home folder, the project or a folder above it, or anything outside the project; `mkfs`/`format`; `dd` to a device; and fork bombs. Writes to KodaX's own state (credentials, `config.json`, Exec Policy, the project `.kodax/`, `extensions/`, `integrations/`) ask in Accept edits and Auto, and in Full access for `extensions/` and `integrations/`. These cards show KodaX's reason for asking, even for a command Space rates dangerous, and allow only this one call: saved Always allow grants do not apply. Routine cleanup such as `rm -rf node_modules dist` runs without a card. The Full access mode description says so. A2A serving that cannot start (busy port, task store in use) no longer holds Host startup; Settings → Troubleshooting → integration health shows the cause and fix, and the Host retries on its own.
- Release file names now state their system. macOS and Linux used the same `KodaX-Space-<version>-<arch>` names, so the four `arm64` files differed only by extension, and the Windows files named neither system nor CPU. They are now `KodaX-Space-<version>-windows-x64-Setup.exe` / `-windows-x64-Portable.exe` (and their `.zip` fallbacks), `-macos-x64` / `-macos-arm64` `.dmg` and `.zip`, and `-linux-x86_64.AppImage`, `-linux-amd64.deb`, `-linux-arm64.AppImage` / `.deb`. In-app updates read the new names from the `latest*.yml` manifests; the first update from an older build can fall back to downloading the whole package, because electron-updater guesses the old blockmap URL from the new file name.

### Fixed

- Windows sandbox stays usable on a per-user install (Issue 263). Space starts in its install folder under `%LOCALAPPDATA%\Programs`, which the sandbox account cannot open; the KodaX readiness check ran its test command there, so a working sandbox reported "Setup required" and every Setup asked for UAC and replaced the sandbox account again, while `kodax sandbox doctor` in a terminal reported ready. KodaX 0.7.97-rc.7 runs that check in the shell's own folder (SDK Issue 456). When setup finishes but the sandbox account still cannot start a command, Settings now says so instead of "Setup stopped before it completed", and the diagnostics name a working folder the account cannot open (`0x8007010B`) separately from other launch failures.
- Linux: a slow AppImage start no longer leaves Space on the startup screen with "KodaX Space needs attention" (Issue 264). When the startup screen took longer than 1.5 s to appear, the window was shown before the app had drawn; Chromium then treated the app, hidden under the startup screen, as an occluded window and stopped drawing it, so it never reported ready and the startup screen never went away. Linux now keeps drawing occluded content, as Windows already did. The workaround on rc.6 is to start the AppImage with `--disable-backgrounding-occluded-windows`.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, HLD, DD, doc index, feature list, version design, usage guide, known issues, capability ledger, builtin skill note) with this release candidate: the rc.7 permission cards and the Full access description, an A2A failure under integration health, the per-user Windows sandbox (Issue 263), files pasted from the file manager, release file names that state their system, and the Linux startup screen (Issue 264). The in-app `space_manual` `composer` and `image-paste` topics describe pasted files; `runtime-host`, `permissions` and `troubleshooting` carry the SDK rc.7 facts; the SDK's own `kodax_manual` is never overwritten. The version design gets sections for SDK rc.7, pasted files and the file names.
- KodaX `0.7.97-rc.7` expands Windows 8.3 short names in tool paths, and the GitHub Windows runner's temp folder is `C:\Users\RUNNER~1\...`. The multimodal contract test compared the path it passed in with the SDK's echo and failed in the Windows smoke build of the SDK commit ([build 46547124022](https://github.com/KodaX-AI-dev/KodaX-Space/actions/runs/46547124022)); a first fix that resolved only the expected path failed both macOS smoke builds ([build 46570224168](https://github.com/KodaX-AI-dev/KodaX-Space/actions/runs/46570224168)), because a macOS temp folder sits under the `/var` symlink. The fixture now hands the SDK the resolved folder; both cases were reproduced locally with a short-name and with a junction-backed temp folder.
- The first run of the release workflow ([run 46580813270](https://github.com/KodaX-AI-dev/KodaX-Space/actions/runs/46580813270)) then failed in the Windows installer build: the packaging smoke (`scripts/smoke-pack.mjs`) and the zip fallback step of `release.yml` still looked for the old `Setup-<version>.exe` and `Portable-<version>.exe` names, which only the release workflow exercises. Both follow the system-named files now, with a test each, and the Windows installer build and the zip step were repeated locally before the tag moved to the corrected commit.
- This is a release-candidate prerelease on the rc.7 SDK; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), Issue 256 and Issue 259 (below), on-machine acceptance of the Linux packages on Anolis OS 8.10 (x64 and arm64) and external account/customer-OS acceptance remain explicit limitations, not silently closed items. Issue 263 awaits confirmation on the reporting machines and Issue 264 on the customer's AppImage machine; the manual cases of the F152 guide have not been run on the release build, and the customer-machine confirmations pending for Issues 257, 258 and 260 are still pending. Qualification is tracked in the [rc.7 readiness record](docs/releases/v0.1.47-rc.7-release-readiness.md).

### Known issues

- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The SDK's file credential store does not say which step failed, and the fix is not part of this release.

## [0.1.47-rc.6] - 2026-11-30

### Changed

- Archived tasks and projects moved from the bottom of the sidebar to a new "Archived" page in Settings (F152). The page groups them by project; an archived project is marked and lists all its tasks. You can search by project name or task title, filter by type (all, projects, tasks) and by project, open a task in the middle, unarchive, or delete or remove after confirming. An "Archived" entry, always shown left of Settings at the bottom of the sidebar, shows the count and an attention badge for archived tasks that need you, and opens the page. Archiving now shows a "View" button in its notice. Before, archived projects differed from active ones only by a lighter colour, and the expanded section header could scroll out of view.
- The live progress line at the end of a running turn now puts its Run mark on the timeline rail, in line with the avatars and step icons, and the rail ends there. Child-agent rows below it line up with its text and no longer have their own vertical line.
- The sidebar footer no longer clips: it drops the "KodaX Space" text, puts Archived at the start and Settings at the end, and shows only the icons (with the count and the attention mark) as soon as both labels no longer fit beside each other. The footer measures its own entries for that, because the labels need more width with the wider system fonts of Linux than with Segoe UI; the fixed sidebar width it first used left the footer clipped there. The title bar's "KodaX Space" title is larger and semibold, with "Space" in the theme's accent colour. A collapsed project's attention mark and running count no longer count pinned tasks, which show in the Pinned area; when tasks that need the user outnumber a project's first page of rows, "Show more" / "Show all" carries a mark summarising the hidden ones.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, HLD, DD, doc index, feature list, version design, usage guide, known issues, capability ledger, builtin skill note) with this release candidate: F152 (archived projects and tasks in a Settings page, reached from the sidebar footer entry and the archive notice's "View" action), the sidebar footer that keeps its icons in a narrow sidebar, the hidden-attention marks and the title bar brand, and the live Run mark on the timeline rail. The in-app `space_manual` `sessions`, `settings`, `ui-map` and `runtime-host` topics describe them, and the version design gets sections for the Run mark and the footer; the SDK's own `kodax_manual` is never overwritten. The user manual, the F152 design and its test guide came with the feature.
- This is a release-candidate prerelease on the rc.5 SDK; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), Issue 256 and Issue 259 (below), on-machine acceptance of the Linux packages on Anolis OS 8.10 (x64 and arm64) and external account/customer-OS acceptance remain explicit limitations, not silently closed items. The manual cases of the F152 guide have not been run on the release build, and the customer-machine confirmations pending for Issues 257, 258 and 260 are still pending. Qualification is tracked in the [rc.6 readiness record](docs/releases/v0.1.47-rc.6-release-readiness.md).

### Known issues

- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The SDK's file credential store does not say which step failed, and the fix is not part of this release.

## [0.1.47-rc.5] - 2026-11-29

### Added

- When a provider rejects a session's request twice in a row with the same 400, 413 or 422 (not an account or quota error), the "Run failed" card says the conversation history is the likely cause and offers "Continue in new session". The KodaX Host derives a new session from a summary of this one without a model call and Space switches to it; the original session stays unchanged and nothing happens without the click (KodaX SDK `0.7.97-rc.5`, `failureDetail.historyRejected`, SDK Issues 449/450).
- Results (成果) also lists "Files changed during this session's runs": the project files each run created or changed, including script output such as a regenerated `.pptx`, marked new or modified. Selecting one previews it in place, with open in the default app and reveal in the file manager; with no artifact, the newest file is shown. Space compares the project files (skipping `.git`, `node_modules` and `.gitignore` paths) at each run's start and end, keeps the list per session until the session is deleted, and says the list may be incomplete past 20,000 files. Only runs after this change are tracked, and Partner sessions are not (F151).
- Custom providers have an optional image pixel cap: images above it are scaled down before sending, for the default model and every listed model (KodaX default about 1.15 million pixels; GLM vision accepts 6100000). Per-model caps set in the KodaX CLI are not shown in the form and are kept when it is saved (KodaX SDK `0.7.97-rc.6` `imagePixelCap`).
- The file viewer toolbar offers open in the default app and reveal in the file manager for project files.
- Linux arm64 (aarch64) packages: `KodaX-Space-<version>-arm64.AppImage` and `KodaX-Space-<version>-arm64.deb`, with the same glibc 2.28 floor as x64 (Anolis OS 8 and other RHEL 8-family systems). They are built and accepted on the native GitHub Actions arm64 runner, and arm64 installs update through `latest-linux-arm64.yml` (F150).

### Changed

- The transcript timeline shows each row's own icon on the line instead of a coloured dot. Your messages carry your avatar on the line, and the bubble moves into the reply's column; replies carry the KodaX avatar. Thinking and tool rows show a brain or wrench, and the step that is working shows a spinning arc there (its chip shows the expand arrow). A failure is a solid red badge and an artifact a solid accent badge, so the in-row icons they repeated are gone. Boundary markers such as "Context compacted" cross the line, the line is a 2px solid line, and rows are spaced further apart.
- KodaX SDK upgraded to `0.7.97-rc.6`. The AMA work budget counts model turns of a run and its sub-agents (500, asked at 450, 500 more per approval) instead of tool calls, so a tool-heavy run is no longer asked near turn 50, and Stop on that prompt ends the run and keeps its result. Image token estimates follow the sent size and the model's pixel cap, so a GLM session with large screenshots compacts earlier. A run result no longer carries the saved session state, script call records keep a hash in place of an inline base64 image, and a daemon response over 8 MiB fails only that request instead of the whole connection (SDK Issues 451–454).
- KodaX SDK `0.7.97-rc.5`: requests scale images over 8000 px on a side (the file and the transcript keep the original), so one oversized screenshot no longer blocks every later request of a session. When a provider rejects a request, images that model never accepted are retried at 2000 px and then left out with the provider's reason, without a model call; images it already accepted keep their bytes and the prompt cache. A non-streaming Anthropic request with a large `max_tokens` is no longer refused locally, and a 4xx is no longer reported as a timeout.

### Fixed

- The composer no longer stops accepting typing and deletion after an editor error; the editor returns to its last saved state and the error is written to the diagnostics log (Issue 260).
- After a Chinese IME composition is interrupted by a send or a draft change, Enter sends again and no hidden character enters the draft; a draft restored after a failed send keeps the caret at its end (Issue 260).
- Message actions (copy, fork, rewind) are fixed 24 px icon buttons that name themselves in a tooltip instead of expanding a label under the pointer, so no button moves while the pointer travels along the row; the copy tooltip also closes after the icon turns into a check mark.
- A query with an attached file no longer shows the internal `<attached_paths>` text, including in sessions saved earlier. The file chip shows its icon and keeps the extension when a long name is shortened, and a new session title shows the file name instead of the link text (Issue 261).
- After a long run finishes, "Preparing session" no longer keeps flashing in every session. A run result too large for the daemon connection used to break that connection on every reconnect; Space now settles the finished run from its status, both when KodaX `0.7.97-rc.6` rejects only that response and when an older Host drops the connection (Issue 262).
- The auto-compaction marker no longer reads as if compaction ran late: it says "next request ~413k tokens, compacted to ~119k before sending" (the size after comes from KodaX `0.7.97-rc.6`; older SDKs show the first half), and its tooltip explains that the latest tool results pushed the next request over the threshold and the model received the compacted context.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, HLD, DD, doc index, feature list, version design, usage guide, user manual, known issues, capability ledger, builtin skill note) with this release candidate: the SDK `0.7.97-rc.5` and `0.7.97-rc.6` adoption (a rejected history can be continued in a new session, request images over 8000 px are scaled, the AMA work budget counts model turns, and an oversized Run result no longer breaks the daemon connection), the Results list of files the session's runs changed (F151), the timeline rail icons, the custom provider image pixel cap, the File Viewer toolbar actions, the composer and attached-file fixes (Issues 260 and 261) and the Linux arm64 packages (F150). The READMEs, user manual and usage guide did not describe the arm64 packages before; they and the in-app `space_manual` install topic now do, and the `space_manual` preview topic names the toolbar actions. The SDK's own `kodax_manual` is never overwritten. New human test guides cover F150 and F151.
- This is a release-candidate prerelease; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), Issue 256 and Issue 259 (below), on-machine acceptance of the Linux packages on Anolis OS 8.10 (x64 and arm64; the release workflow verifies the glibc floor statically and accepts the arm64 package on its runner) and external account/customer-OS acceptance remain explicit limitations, not silently closed items. The Results file list (F151) ships with unit and browser tests; the `.pptx` case that motivated it has not been re-checked in a real run, and its manual cases are in the F151 v0.1.47 guide. The customer-machine confirmations pending since rc.4 (Issues 257 and 258) and for Issue 260 are still pending. Qualification is tracked in the [rc.5 readiness record](docs/releases/v0.1.47-rc.5-release-readiness.md).

### Known issues

- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The SDK's file credential store does not say which step failed, and the fix is not part of this release.

## [0.1.47-rc.4] - 2026-11-28

### Added

- The File Viewer offers "Open with default app" when it cannot show a file: over the size cap, unreadable, a parse failure or an unsupported media codec. The file is handed to the OS only when it is a regular file inside an allowlisted project or the KodaX and Space data directories and its extension is on a fixed document and media allowlist (PDF, DOCX, XLSX, PPTX, images, video, audio, `txt`, `md`, `log`, `json`). Executables, shortcuts, HTML/SVG and macro-enabled Office types are refused.
- On Windows, when the command sandbox still needs setup (first install, or after an upgrade replaces the old sandbox account), a card offers it a few seconds after launch. "Set up now" starts setup directly; "Later" hides the card for good and says where to find it (Settings → Safety & sandbox), except that a setup which stopped part-way is offered again as "Finish setup". While setup runs, from the card or from settings, the card shows the elapsed time and the step setup is at: waiting for another setup (such as `kodax sandbox setup`), waiting for the UAC prompt (with a pointer to the flashing taskbar shield if the prompt stays behind), or finishing after approval. If setup does not finish, the card names the reason in the app language and offers Try again and Sandbox settings.

### Changed

- KodaX SDK upgraded to `0.7.97-rc.4` (rc.4 only changes Windows sandbox setup; see Fixed). MCP tools a server declares read-only (`readOnlyHint` without a destructive hint) run without asking in Plan and Accept edits mode, for Coder and Partner alike; other MCP tools ask in Accept edits and stay blocked in Plan, and "Always allow" covers that MCP tool for any arguments. MCP calls can be cancelled by stopping the Run and time out after 300 seconds unless the server keeps making progress; server configs accept `enabledTools` / `disabledTools`, `mcp_search` rows show each tool's arguments and `mcp_describe` accepts up to 10 ids. A failed read-only built-in tool no longer falls back to a same-named MCP tool. A request that lists several independent fixes normally runs one writer lane per fix in parallel; fixes that may touch the same files share a lane. On Windows the native sandbox helper is provisioned without PowerShell, and a helper that security software removes right after it is written fails startup once instead of retrying (Issue 257).
- Artifact tools can review MP4, MOV and WebM video (SDK `0.7.97-rc.3`) when ffmpeg is installed. Space passes ffmpeg only from fixed install locations, never from PATH or the workspace: on Windows the winget link, the Chocolatey and Scoop shims, or `Program Files\ffmpeg\bin`; on macOS Homebrew; on Linux `/usr/bin` or `/usr/local/bin`. Without ffmpeg, video stays unverified. Artifact review also samples GIF and animated WebP (decoded in Chromium, no ffmpeg needed); temporal `artifact_capture` returns PNG frames at the requested seconds, and samples never count as continuous playback.

### Removed

- Stop shipping the `huashu-design` builtin Skill. It was a pinned upstream snapshot that was no longer kept in sync, and its bundled background-music and specimen assets added about 37 MB to every installer. Users who want it can install it as a user or project Skill.

### Fixed

- The Linux x64 package runs on glibc 2.28 systems such as Anolis OS 8.10 and other RHEL 8-family distributions. The SQLite catalog (Artifacts, Partner knowledge index) and the built-in Terminal used to fail there because their native modules required glibc 2.34 or 2.42. Release builds now compile both modules in a glibc 2.28 container and fail if any shipped Linux binary needs a newer glibc or libstdc++. On these systems, use the AppImage, with `libX11-xcb` and `fuse-libs` installed.
- A long Run whose query has scrolled out of the live view no longer looks like a lone "Ran N commands" row: the saved-history boundary says the turn's query is in saved history, and the tool groups before the first query in view read "Ran at least N commands".
- Upgrading an `.mcpb` extension keeps the `enabledTools` / `disabledTools` you set on its server instead of overwriting them.
- Windows sandbox Setup no longer freezes Space. Setup used to run inside the main process for minutes after the UAC prompt, so the window stopped responding and closing it left setup half done. It now runs in a separate process. When setup does not finish, the sandbox settings and the setup card show why, in the app language, from the SDK's failure code (UAC prompt not approved within 10 minutes, another setup still running after 45 minutes, sandbox account busy, native helper missing or blocked, a step failing after approval, ACL cleanup unconfirmed), and the raw SDK error and warnings go to the diagnostics log. The setup notice says Windows shows one UAC prompt and waits up to 10 minutes for it, and to look for a flashing shield icon on the taskbar if the prompt does not come to the front.
- Windows sandbox setup survives a UAC prompt that is approved late (KodaX SDK `0.7.97-rc.4`, SDK Issue 448). Setup used to fail when the prompt only flashed in the taskbar and the user approved it after 15–60 seconds, and replacing an old sandbox account asked for consent three times. The SDK now asks once for the whole setup and waits up to 10 minutes for it, a second caller waits for a running setup instead of failing after 35 seconds, and an interrupted setup is reported as such. Space passes the SDK's progress and failure codes to the setup card, makes one setup call because the SDK itself waits for a running setup and for the UAC prompt, and keeps the setup process alive for up to 90 minutes so it never kills an SDK wait.
- Installer exclusions now apply to the app's own build output. electron-builder had moved them ahead of the `dist-electron` and `apps/desktop/dist` includes, so about 44 MB of renderer source maps shipped in `app.asar`. The renderer production build also stops emitting source maps, matching the main bundle.
- On Windows, when the Coder service cannot start because a KodaX native security component could not be prepared, the startup banner now says that security software may have blocked or quarantined `kodax-windows-sandbox.exe` and which folders to trust before retrying (Issue 257).
- Stop packaging `@napi-rs/canvas` (an optional pdfjs dependency, about 36 MB of native Skia) and the unused `pdfjs-dist/legacy` build. PDF rendering runs PDF.js inside Chromium, and PDF text extraction never draws a page. With the `huashu-design` removal, the Windows installer drops from 215 MB to 157 MB.
- In the PDF viewer, "previous page" did nothing: the jump overshot by the toolbar height and the scroll listener snapped back to the current page. Page jumps now land on the target page.

### Documentation and qualification

- Align the baseline docs (READMEs, doc index, feature list, version design, detailed design, usage, user manual, known issues, capability ledger) with this release candidate: the SDK `0.7.97-rc.4` adoption (read-only MCP tools run without asking in Plan and Accept edits, cancellable MCP calls, the Windows sandbox helper provisioned without PowerShell, video review through a fixed ffmpeg location, and Windows sandbox setup that runs in a separate process with one UAC prompt, progress phases and localized failure reasons), the setup card that offers Windows sandbox setup after launch, "Open with default app" in the File Viewer, the labels for a live view that opens mid-turn, the smaller installers without the `huashu-design` builtin Skill, and the Linux x64 package built for glibc 2.28. The in-app `space_manual` topics get the same notes; the SDK's own `kodax_manual` is never overwritten.
- This is a release-candidate prerelease; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), Issue 256 (the macOS transcript search return, below), on-machine acceptance of the Linux glibc 2.28 package on Anolis OS 8.10 (the release workflow verifies it statically) and external account/customer-OS acceptance remain explicit limitations, not silently closed items. Issue 257 ships its Space hint and the SDK provisioning change here; confirmation on a machine with the customer's security software is still pending. Issue 258 (the sandbox setup repair, SDK Issue 448) is covered by unit tests, but no automated test renders the setup card and real-UAC acceptance on the customer machine is still pending; the manual cases are in the F143 v0.1.47 guide. Qualification is tracked in the [rc.4 readiness record](docs/releases/v0.1.47-rc.4-release-readiness.md).

### Known issues

- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, can return the transcript to the top instead of the newest messages; "Return to newest messages" brings it back (Issue 256). The fix is not part of this release.
- On Windows, switching a Provider to the environment source can fail with "OAuth credential storage failed" when the machine is heavily loaded; the card reports it and the action can be retried (Issue 259). The SDK's file credential store does not say which step failed, and the fix is not part of this release.

## [0.1.47-rc.2] - 2026-11-24

### Changed

- Pin KodaX SDK `0.7.97-rc.2`. By default, RepoIntel now offers only what git can answer: under the default `auto` mode agents get `repo_overview`, `changed_scope` and `changed_diff`. The semantic tools, injected module/impact context and the index prewarm need `repoIntelligenceMode` `full` or `light`. The index moved from the workspace's `.agent/repo-intelligence/` to `<config home>/repo-intelligence/`. Switching models no longer leaks the previous model's thinking into replies (SDK Issue 441), and Gemini replays another model's tool calls as real calls (SDK Issue 442).
- For licensed users on the default `auto` mode, the Repointel chip reads "Git" with a green dot instead of "idle". `/repointel` and the chip popover now say that the git tools are on and that the semantic index is opt-in, instead of "Repo intelligence is disabled by Host settings". The status reports the configured mode (`configuredMode`).
- The fallback context limits cover `glm-5.4` (1M), matching the SDK listing.
- Compaction, model-switch and runtime status notices are markers centred on a hairline instead of generic cards. `/compact` shows "Context compacted" with the tokens before and after (for example 142k → 31.4k), a meter of how much was kept and the reduction; the exact counts are in the tooltip. `/model` and the model picker leave "Model switched" naming both models, with the provider shown only when it changes. Back-to-back switches fold into one marker, a switch back to the previous model leaves none, and a switch before the first turn is not drawn. The SDK's own compaction, wait, warning and done notices map to icons and tones, and the auto-compaction line is localized. Markers are saved with the local notices and restored from history; their text stays available for copy and search.
- In-progress labels (the activity status, live thinking and the running tool group) get a text sweep. While compacting, the spinner shows a live marker where the settled one will land instead of the Run mark. The sweep is off under the minimal visual quality and with reduced motion.
- Message footers (copy, fork, rewind and time) stay hidden until the pointer is anywhere on the message or a footer button has keyboard focus, so tool-heavy turns no longer stack a dim action row under every text segment. The newest assistant reply keeps its footer visible. Hovering the footer expands only the label under the pointer, so the time no longer shifts.
- Rewrite the in-app `space_manual` topics as a current product reference. Version and Issue history is removed, and stale facts are corrected:
  - RepoIntel modes;
  - the Models & providers path;
  - the built-in terminal does not inherit `KODAX_HOME`;
  - MCP servers are owned by the shared Host;
  - Smart Popout focuses Task Dock sections.

  A test keeps release history out of the Space-authored text. The SDK's own `kodax_manual` is not overwritten.

### Fixed

- A Stop whose receipt came back unconfirmed stayed in the composer as "Retry pending Stop request" until it was clicked, so after a restart the composer kept offering to retry a Stop for a Run that had already ended. The composer now drops the current Session's pending Stop records as soon as the Run is reported as ended.

### Documentation and qualification

- Align the baseline docs (READMEs, PRD, doc index, feature list, version design, detailed design, usage, user manual, known issues, capability ledger) with this release candidate: the rc.2 SDK adoption with the git-only default RepoIntel and the "Git" Repointel chip, the timeline markers with the live text sweep, and the message footers that appear on message hover. The in-app `space_manual` topics are rewritten as a current product reference with the SDK adoption; the SDK's own `kodax_manual` is never overwritten.
- This is a release-candidate prerelease; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), SDK Repo-intelligence Host gaps and external account/customer-OS acceptance remain explicit limitations, not silently closed items. Qualification is tracked in the [rc.2 readiness record](docs/releases/v0.1.47-rc.2-release-readiness.md).

### Known issues

- On macOS, opening the transcript search before a newly opened Session has scrolled to its newest messages, then closing it, returns the transcript to the top instead of the newest messages; "Return to newest messages" brings it back. Seen in the packaged macOS ARM acceptance of this release (Issue 256); Windows, macOS Intel and Linux passed the same case.

## [0.1.47-rc.1] - 2026-11-23

### Changed

- Pin KodaX SDK `0.7.97-rc.1` (Issue 255). A finished task no longer shows tool cards stuck on "正在运行": tool calls an extension makes internally (such as `tool_call` forwarding to `artifact_render`) no longer get cards of their own, and their progress shows on the card the model started. A Run that ends settles any card still marked running. Reopening an older Session removes such leftovers. These calls still go through permissions, the sandbox and approval, and their approval cards show the tool name and input.
- Follow the SDK rc.1 model catalog. The disaster-recovery default models are now Claude Sonnet 5.5, GPT-6.2 Sol, Qwen3.8 Max and MiMo v2.6 Pro, with a test that keeps them equal to the SDK defaults. The fallback context limits cover Claude Fable 5.2 / Opus 5 / Sonnet 5, GPT-6.x / 5.6 / 5.5 (1.05M), Qwen3.8 Flash, GLM-5.3-highspeed and DeepSeek V4.1 Flash. The custom Provider form suggests current model names.
- Archived tasks and projects now share one "Archived (N)" section at the bottom of the sidebar (F149). It is collapsed by default, hidden when nothing is archived, and shows an attention badge for its tasks while collapsed. Archived tasks are grouped under their project name. They leave the project list and the "+N more" picker, including the open task, and archiving one shows where it went. Before, a "Show archived sessions" toggle beside "Projects" had no label, looked like it did nothing when no task was archived, and kept open or attention-needing archived tasks in their project.
- Hovering an archived task or project shows "Unarchive" and a red trash button (Delete task / Remove). Both ask for confirmation first, using the existing dialog. Archived projects no longer offer the new-task button. The project menu's Remove now uses the same trash icon.
- User queries are a compact light-blue bubble aligned left, led by a small sender avatar, so they share the reply's reading column on wide panes. The separate label row and thick accent bar are gone, and the copy/time footer shows on hover or focus.
- A run you stopped shows a neutral "Stopped" notice with a localized message, a grey timeline marker and the unknown-effects warning once. Before, it showed as a red "Run failed" with the SDK's English message and the warning twice.

### Fixed

- A settled tool group's status chip no longer clips its tool tallies, labels or stats. The 30rem cap is gone: the chip fits its content up to the row width, and only the tool-name summary truncates (Issue 255).
- The "Return to newest messages" button sits on the conversation's centre line again. Its pop-in animation used to override the centring transform and push it right by half its width, which zooming made obvious.

### Documentation and qualification

- Align the baseline docs (READMEs, doc index, feature list, user manual baseline line) with this release candidate: the rc.1 SDK adoption with settled tool groups and the refreshed model catalog, the unified Archived sidebar section (F149), and the compact user query bubbles with the neutral stop notice. The in-app `space_manual` topics, the v0.1.47 design, the F149 test guide and the capability ledger already describe them with the feature commits; the SDK's own `kodax_manual` is never overwritten.
- This is a release-candidate prerelease; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), SDK Repo-intelligence Host gaps and external account/customer-OS acceptance remain explicit limitations, not silently closed items. Qualification is tracked in the [rc.1 readiness record](docs/releases/v0.1.47-rc.1-release-readiness.md).

## [0.1.47-beta.4] - 2026-11-22

### Changed

- The sidebar has a "Pinned" section above the "Projects" heading, shown only when something is pinned (F149). Pinned tasks come first, newest pin on top, and leave their project list while pinned; pinned projects follow with their task lists and can be dragged within the pinned area without changing the main list. Unpinning a task returns it to its project by time; unpinning a project returns it to its saved place. "Pin project" no longer moves the project to the top of the main list.
- The project list is one manual order saved in `projects.json`: a newly added project is placed at the top once, and opening or using a project never moves it. The first launch after upgrading saves the order the list already shows.
- Within a project, running tasks are listed first in the order they were created, so rows no longer swap while they stream; the rest follow by most recent activity. Forked tasks are listed flat like any other task, in the sidebar and in the "+N more" picker.
- Archive comes before delete. Task and project menus (and the task breadcrumb menu) offer Archive; Delete and Remove are offered only for archived tasks and projects. Hovering a task row shows Pin and Archive buttons. Archiving a pinned task or project unpins it, and unarchiving does not pin it again. Task pin and archive state is saved in `session-flags.json` and survives restarts; deleting a task clears it.
- `@` completion lists project folders alongside files under the same search and `.gitignore` rules: a folder candidate carries a trailing `/`, and a picked folder becomes a folder reference sent as `@dir/` (link locate and the Files list stay file-only; `project.fileSearch` gained `includeDirectories`). Skill and command labels drop the redundant `/` and `/skill:` prefix — the icon carries the kind — and history reads references the same as the composer: a `/name` skill is told from a command through the command catalog, file and folder references show their names, and the sent text stays in the DOM with only the prefix hidden, so find, copy and e2e text matching see it verbatim.

### Documentation and qualification

- Align the baseline docs (READMEs, doc index, PRD project-selector line, feature list, user manual, in-app `space_manual` topics, the v0.1.47 design and the F031/F149 regression guides) with this prerelease: the F149 pinned area with the manual project order and the archive-first lifecycle, and the composer `@` folder completion with references reading the same in composer and history. The SDK stays `0.7.97-beta.13`; the SDK's own `kodax_manual` is never overwritten.
- This is a prerelease; stable remains v0.1.46. Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version), SDK Repo-intelligence Host gaps and external account/customer-OS acceptance remain explicit limitations, not silently closed items.

## [0.1.47-beta.3] - 2026-11-21

### Changed

- Pin Registry KodaX SDK `0.7.97-beta.13` exactly in both SDK consumers, and require its `actorSettlementConvergence` v3 capability. Since beta.12 every Stop reaches a final result. When Runtime cannot confirm the sub-agent state was saved, the Run ends failed with `actor_settlement_not_persisted` and the Session refuses new sends while it heals in the background; such a Session no longer blocks Host stop. Failed Runs carry the redacted Provider or local error text in `failureDetail.detail`. New Session IDs are UUIDv7, and SA mode is retired (every root Run uses the managed Worker). beta.13 caches the daemon management preflight, adds a light integration-health query, reads only the first 4 KB of each Session file's first line when listing, and names why a Host recovery finished.
- Integration health (MCP, Skills, extensions) is refreshed every 2 seconds through the Host's light health query instead of the full management preflight, which had been rescanning the profile on every poll and kept the Host busy while idle. A Host without the query is read once when Space connects; automatic refresh resumes after the Host restarts. Exported diagnostics read health the same way.
- A message sent while the Host is still healing a stopped Session stays in the composer with "This session is recovering…" (`session_recovering`) instead of a generic "session data changed" notice.
- A Stop that ends with `actor_settlement_not_persisted` shows "Run stopped" with a note that the Session is recovering instead of a red "Run failed" with a Retry button; if sends are still refused after a few minutes, quitting and reopening Space restarts the Host. Failure details show the Provider's own error text as an "Error detail" row. Untitled Sessions are labelled with the last 8 characters of their ID, since the first 8 of a UUIDv7 are a timestamp shared by Sessions created together.
- `@` file search and the Files list follow the project's root `.gitignore` instead of a fixed folder list. `dist`, `build`, `out`, `target`, `coverage` and hidden folders such as `.agent` or `.vscode` are searchable unless `.gitignore` excludes them; dependency, version-control and cache folders (`node_modules`, `.git`, `__pycache__`, `.venv`, `.gradle`, …) are always skipped. A project with more than 50,000 files reports the search as truncated.

### Fixed

- Sessions that need you (waiting for a decision, failed, or finished unread) are no longer hidden in places the sidebar does not list. The inactive Coder/Partner tab and the collapsed Archived project group show the same marker and count as a collapsed project, and an archived Session that needs you, or is open, stays listed in its project until it is handled.
- Newly opened projects show at the top of the sidebar again, newest first. Since 0.1.47-beta.1 a project that had never been dragged sorted oldest-first, so the list looked reversed after upgrading, and a project opened after a drag landed at the bottom. Dragged projects keep their saved order below the new ones; recent use still never reshuffles the list.
- Settings → Skills → User/Project ZIP and folder installs accept skills with up to 32,768 files (was 4,096), so icon-heavy skills such as CyberPPT (11,685 files) install. An over-limit zip is now rejected before anything is extracted, and temporary install files are removed with retries (a Windows scanner can hold them briefly); a removal that still fails is logged instead of silently leaving `.install-tmp` behind (Issue 253).
- Partner answers link produced files in a way that opens. A bare run-output path such as `标书审查/report.xlsx` was resolved against the project root on click and showed "file not found". The Partner profile now tells every Partner run, not only Workbench tasks, to reuse the `kodax-space://partner-delivery/` link a delivery tool returns, cite files written into the project by their project-root-relative path, and never cite a bare run-output path. `write_partner_deliverable` labels that path `Run-output path (not project-relative…)` instead of `Relative path`; older results still parse. Partner profile version `2026-11-20`. A file link the agent got slightly wrong (a missing or extra folder, or a dropped separator before the file name) now opens the file by name when exactly one candidate fits best: first among this Session's Partner deliveries and the paths its tools touched, then in a fresh project search (`project.fileSearch` gains `locate`, which rescans without its 30-second cache or `.gitignore`). Same-named files that tie are listed in a warning instead of guessing one.

### Documentation and qualification

- Align the baseline docs (READMEs, doc index, PRD/HLD/DD, usage, feature list, builtin skills, capability and credential ledgers, known issues) and the user manual with SDK beta.13 and this prerelease: the Stop settlement convergence with its recovering-Session notice, the light integration-health poll, UUIDv7 Session IDs with last-8 labels, sidebar attention coverage and newest-projects-first ordering, the 32,768-file skill installs (Issue 253 released), the Partner file links, and the `.gitignore`-following file search. The in-app `space_manual` topics and the user manual already describe the steady Run mark, the per-sub-agent tokens and the refocus-safe following; the SDK's own `kodax_manual` is never overwritten.
- This is a prerelease; stable remains v0.1.46. SDK Repo-intelligence Host gaps, Issue 371 history first-read latency, Issue 254 (history paging duplicates during a Run, deferred to the next major version) and external account/customer-OS acceptance remain explicit limitations, not silently closed items.

## [0.1.47-beta.2] - 2026-11-17

### Changed

- Pin Registry KodaX SDK `0.7.97-beta.11` exactly in both SDK consumers. beta.11 keeps a failed Run's error in the conversation, reads history pages from a revision log that a live Run cannot invalidate, reports skipped questions of a partially answered multi-question ask as `unanswered`, rejects duplicate question texts in one ask, ignores Skill `allowed-tools`, and resolves builtin Skills to `app.asar.unpacked` in packaged apps.

### Fixed

- A failed Run's error (for example a wrong Provider key) now stays in the conversation after the next send and after reopening the Session, and the CLI-only "Recovery exhausted. Type continue…" notice no longer appears (Issue 252, fixed by SDK beta.11).
- On Windows, registering the Space builtin Skill extension now rides out a scanner holding `extensions.json` for up to about 1.6 seconds (backoff 25–800 ms) instead of giving up after about 150 ms, which left that Run without the builtin Skills. Only the failure path waits, and the warning now names the system error code.
- Builtin Skill scripts in the packaged app can import `yaml` and `fflate`: both are unpacked from `app.asar`, and the package smoke fails when a package a builtin Skill script imports is missing from `app.asar.unpacked`.
- Tool headers whose SDK input preview was cut off inside JSON still show the file path or bridged tool name, and a cut-off `create_artifact` card opens the stored Artifact by id instead of building a snapshot from partial content.
- Scrolling up through a Coder conversation while a Run is working no longer gets stuck on "history changed" with a disabled "Return to latest". A failed background refresh keeps the loaded older pages instead of discarding their boundary; "Return to latest" switches to the live view at once instead of waiting for a newest-page read that conflicts with the Run's writes; the 30-second and window-focus refresh of the newest page waits until the Run ends; and the Host retries a newest-page read once when the SDK reports `resync_required` with `data.reason: 'writer_active'` (a live writer crossed the read) instead of matching error text. Older pages also load during a Run with SDK beta.11, which keeps earlier cache revisions readable.
- The Run spinner follows the end of the transcript again instead of staying pinned above the composer, and its comet is replaced by the KodaX Run mark: a dot voxel block that turns a full revolution and flattens into a pixel K. The mark stays while the live tool group shows the work, so a Run waiting on sub-agents never looks stalled. Scrolled up during a Run, the "Return to newest" button carries the mark, the elapsed time and the running sub-agent count. All marks share one animation-frame loop that stops when they are offscreen, the window is hidden or no Run is active; reduced motion and the minimal visual quality show a still K. QuickAsk and the diff panel keep the comet. The user manual and `space_manual` describe the new placement. Design record: [run-mark](docs/design/run-mark/direction-approved.md).
- Each live sub-agent row under the spinner shows that sub-agent's own tokens beside its running time: ↑ input (cache included) and ↓ output summed over its finished steps. Main folds them from the child step usage the SDK already forwards, matched by the child's context agent (a workflow actor path), so no new events or IPC messages are added.
- A transcript that was following the end keeps following after the window loses and regains focus. In the background the browser's scroll anchoring could move the view and count as leaving the bottom; now only a scroll gesture stops following there, and focus catches up.

### Documentation and qualification

- Align the baseline docs (PRD/HLD/DD, usage, doc index, feature list, builtin skills, capability and credential ledgers, known issues) and the in-app `space_manual` with SDK beta.11 and this prerelease: the failed-Run error that stays in the conversation, `unanswered` partial multi-question answers, the ignored Skill `allowed-tools`, builtin Skill scripts running from `app.asar.unpacked` with their imported packages unpacked, and the Windows `extensions.json` scanner backoff. The SDK's own `kodax_manual` is never overwritten.
- This is a prerelease; stable remains v0.1.46. SDK Repo-intelligence Host gaps, Issue 371 history first-read latency and external account/customer-OS acceptance remain explicit limitations, not silently closed items.

## [0.1.47-beta.1] - 2026-11-15

### Added

- Choose where Space keeps its data in Settings → General → Data location (F148, [ADR-011](docs/ADR/ADR-011-settings-data-root.md)). Priority is test mode > the location set here > `KODAX_HOME` > `~/.kodax`; the setting is stored outside the data root (`<appData>/KodaX Space/data-root.json`) and does not change the KodaX CLI's location. "Save and restart" goes through the verified Host shutdown used for update installation and changes nothing while another KodaX client is connected or work is running. Folders are accepted when empty or already holding KodaX data; network, nested, same, unwritable, foreign and half-copied folders are refused with a reason. Optional copy to an empty folder uses the SDK `copyKodaXDataRoot` (Registry beta.9): the old location is never modified, a failed copy removes only what it wrote, a folder left by an interrupted copy is refused, absolute paths to it inside JSON/JSONL files are rewritten, and per-location client identity and input intents are not copied. An unavailable configured location (unplugged drive, damaged setting) falls back for the session and asks the user; the folder is never created automatically.

### Changed

- The tool group a Run is working in now shows that it is working: a spinner and light sweep on its label, the last three actions scrolling underneath with their targets and durations, the latest thinking line while the model decides the next call, and elapsed time and output tokens beside the label. Per tool family (read, edit, run, other, failed) the label shows an icon, a call count and total time; the running family's icon breathes and its time counts up, a new call bumps its count, and the tallies stay on the label after the Run ends. A step that only thinks shows its latest thinking line live as well. Thinking between tool calls no longer splits the live group. Motion follows the visual quality setting and reduced-motion preference. Design record: [live-work-motion](docs/design/live-work-motion/direction-approved.md).
- While the main agent waits on sub-agents, the bottom spinner adds "Agents working: N" and shows one live row per running sub-agent: its name, its latest thinking line or current tool and target, and how long it has been running. Rows disappear as each sub-agent finishes. Main folds the SDK's live child events itself (`agent.childLive.changed`) because the SDK session view keeps only the latest text chunk.
- The live work feed now fits its content and the transcript: the thinking line spans the conversation column, tool rows stay readable at about 48 characters wide, and the box is only as tall as the rows and thinking it shows (up to three rows) instead of a fixed three-row block. Live text and the expanded thinking text follow the transcript font size setting, one step smaller. Skill loads tally under their own book icon.
- The Run spinner is pinned above the composer for the whole Run instead of scrolling at the end of the transcript, so progress stays in view. While the live tool group or thinking chip is showing the work, the spinner drops its comet and its "Thinking… / Running …" text and keeps the elapsed time, step, active todo, and tokens: ↑ input (cache included) and ↓ output summed over the Run's main-agent steps, with "~" while output is still streaming. Run phases the live group cannot show (sending, queued, waiting for approval, an answer or sub-agents, compacting, stopping) bring the comet and their label back, all now translated. While the Run waits, the live group stays open but still: its clock, spinner and sweep pause. A tool waiting for approval shows a hand icon and "awaiting approval". After the Run, the tool group keeps its total time and output tokens next to its tallies.
- The sidebar's filter / group / sort menu (⇅) is replaced by one "Show archived sessions" toggle; archived rows show dimmed when it is on. Its Project, Group by and Last activity rows had no effect in the project tree, and alphabetical / created sorting detached sub-sessions from their parents and dropped pinned-first. Sessions keep pinned first, then most recent activity. Projects no longer reorder by recent use: they stay in the order they were added (new ones at the end) until dragged. The dragged order is saved in `projects.json` instead of localStorage, so dev (`localhost`) and packaged (`app://`) builds show the same order; an order left in localStorage by an older version moves there on first start.
- A long expanded query also has "Collapse query" at its end; collapsing from there scrolls the query start back into view.
- Script mode reads like direct tool use in the live tool group: a bridged `tool_call` shows and counts as the tool it calls, and a `script_exec` cell shows its first line of code and counts as a run.
- `KODAX_HOME` is the single data-root variable for Space and the SDK. `KODAX_PROFILE_DIR` is a deprecated alias (used only when `KODAX_HOME` is unset, with a logged warning) and will be removed in the next version.

- Pin Registry KodaX SDK `0.7.97-beta.10` exactly in both SDK consumers. beta.10 names every input merged into one canonical user message (`inputIds`) and stops a Host restart from re-running inputs it already merged.
- Earlier in this cycle the pin moved to `0.7.97-beta.9`. beta.9 publishes `copyKodaXDataRoot`, so the copy option in Settings → Data location is always offered for empty folders (the `copy_unavailable` gate and `copySupported` field are removed); a queued interrupt (steer) message can be taken back with its full text and attachments until the Run inserts it, reads "not delivered" when the task ends first, and is no longer withdrawn by quitting Space; a relative `KODAX_HOME` is ignored by the SDK as it already was by Space. See the [beta.9 adaptation](docs/releases/kodax-beta9-space-adaptation.md).
- Earlier in this cycle the pin moved from the temporary local candidate tarball to beta.8, covering beta.5 through beta.8. Each `KODAX_HOME` has one Host: Space no longer passes the `coder` Host profile to the launcher, owner control or exit settlement (ADR-075). User images are pinned by the Host and previewed through the authorized item reader (PNG, JPEG, WebP, GIF; pasted GIFs are sent as their first frame). Personal workflows are read from the SDK Agent home. Extension `tool:before` approvals show per-extension reasons, sandbox degradation is visible with its unreadable roots, and cold start preserves extinct Run records under `.unresolved/`. See the [beta.8](docs/releases/kodax-beta8-space-adaptation.md), [beta.7](docs/releases/kodax-beta7-space-adaptation.md) and [beta.6](docs/releases/kodax-beta6-space-adaptation.md) adaptation records.
- Align the in-app `space_manual`, the user manual, READMEs, PRD/HLD/DD, capability ledger and the Issue 245–247 records with beta.8 and beta.9: native Windows startup, slow background retry, startup-failure diagnostics, extension approval attribution and agent-home workflows. The SDK's own `kodax_manual` is never overwritten and already carries the beta.8 startup mechanism text.
- Open the selected Artifact with one click from a collapsed Coder sidebar, preserving the latest target across mounting and keeping restored File Viewer content from overriding an explicit request.
- Finish slash completion after optional help commands and terminal argument values, retain real subcommand continuation, and let ready no-match input reach normal validation while preserving discovery loading/error guards.
- Make conversation history boundaries and return destinations visible, preserve single-page access, distinguish loaded-content find from saved search, and open saved search results directly in context with an original-text fallback.
- Preview where a dragged sidebar project will land: the row follows the pointer, other projects slide aside, and it settles into place on release. Dropping at the end works, dragging down no longer lands one slot short, and Escape cancels.
- Keep very long conversations fast: only the messages near the viewport are mounted, so scrolling, loading older or newer history and jumping to the newest message stay smooth however much history is loaded. Search and question-rail jumps now scroll instantly.

### Fixed

- "Take back message" on a queued message now puts its text back into the composer (after any draft already there, separated by a blank line) and removes the bubble. Before, the text stayed in a red "Withdrawn" bubble that sat at the bottom of the transcript for the rest of the session. A message with images keeps the withdrawn bubble so the images stay visible, because they have to be added again.
- In a multi-question ask, "Skip (Esc)" skips only the current question. The questions you answered are still sent to the agent; the ask counts as skipped only when no question was answered. Before, skipping any question dropped every earlier answer and the agent continued on its own recommendations.
- A tool call that ended with an error result shows a red "failed" badge on its card instead of "done", matching the failure tally on its group.
- The "Return to newest messages" button no longer stays at the bottom of a conversation you have scrolled back down: after browsing saved history from the live view, scrolling down again at the end of the newest saved page returns to the live view.
- Queued messages the assistant answers together as one turn now show as that one merged message: no leftover queued bubble per merged message, and a Host restart during that turn no longer queues them again (SDK beta.10).
- Sending a prompt clears the whole composer again: text ending with a line break (Shift+Enter or a pasted quote) no longer stays fully or partly in the input after it was sent (Issue 249, introduced in 0.1.47-alpha.5).
- Quitting while a `kodax` CLI shares the Host works again: Space ends only its own client and leaves the Host to the CLI, instead of failing with "Client cleanup remains unverified" while the Host decided whether it could stop (Issue 250). SDK beta.9 also refuses such a stop at once while another client is attached (KodaX Issue 410). If an exit is still blocked, the error shows the real cause.
- Linux upgrades from 0.1.46 no longer stay on the "waiting for the previous assistant exit verification" page when the OS keyring is locked, does not answer, or no longer holds the legacy Runtime client secret (Issue 248, reported on Kylin V10). Without a pending exit recovery the unreadable identity is replaced by a new instance identity; a pending recovery still blocks and no temporary secret is created. Linux keyring reads are bounded at 10 s (also for provider keys), and startup blockers and complete-exit failures log their cause. Workaround for alpha.5: unlock the login keyring and relaunch.
- Coder startup failures are visible, recoverable and diagnosable (Issues 245–247, reported on Windows with a non-self-healing "reconnecting assistant" state). The summary never shows Ready while the backend is unavailable; after three failed attempts Space shows the failure with Retry startup and keeps retrying in the background (30 s, 1, 2, 4 min, then every 5 min); a manual retry resets the schedule. The diagnostic export works without a running Host and includes startup and probe evidence.
- With SDK beta.8 the Windows daemon start no longer compiles C# through PowerShell: Job proof and the Job owner are the bundled, hash-verified native helper, so antivirus scans or a loaded machine cannot stall startup. A startup that exits early reports the child's last bootstrap error instead of waiting out the full timeout, and failed starts keep their exact cleanup handles before any replacement starts. Space lengthened no timeout; the SDK's Job identity check deadline is 10 s (5 s for the old PowerShell probe; the beta.8 SDK notes said no timeout changed, corrected in beta.9). Job verification stays fail-closed. With beta.9 the error quotes only a `[Error]` line from the failed attempt, the native supervisor logs its own failures, and a cleanup failure says that retrying or restarting releases it.

### Documentation and qualification

- Align the in-app `space_manual` (runtime-host, composer, permissions, ui-map, sessions, agent-coordination), the user manual, the sidebar and conversation topics with beta.10 and this cycle's UI: merged queued inputs, live tool group and pinned Run spinner, archived toggle with projects.json ordering, queued take-back returning text to the composer, per-question skip in multi-question asks, and transcript windowing as the default. The SDK's own `kodax_manual` is never overwritten.
- This is a prerelease; stable remains v0.1.46. SDK Repo-intelligence Host gaps, Issue 371 history first-read latency and external account/customer-OS acceptance remain explicit limitations, not silently closed items.

---

## [0.1.47-alpha.5] - 2026-11-09

### Changed

- Pin Registry KodaX SDK `0.7.97-beta.4` in both SDK consumers and verify the exact installed package during packaging. Adopt history contract v2: Fork and rewind submit the SDK-resolved complete turn unchanged, stale targets use the typed `resync_required` reasons, active work is reported as busy, incomplete turns are explained, and newer saved pages follow SDK `newerCursor`. Space now requires history location and turn resolution v2 from the Host. See the [beta.4 adaptation](docs/releases/kodax-beta4-space-adaptation.md) and the earlier [beta.3](docs/releases/kodax-beta3-space-adaptation.md) / [beta.2](docs/releases/kodax-beta2-space-adaptation.md) integration records.
- Save AGENTS.md edits to the exact file that was opened. Editing `<project>/.kodax/AGENTS.md`, or creating a project file when the root AGENTS.md already existed, could overwrite `<project>/AGENTS.md`. Partner profiles declare the Host-owned Agent admission constraint, including durable recovery records; normal shell/write/child Agent permissions remain available.
- Keep instruction editing restricted to Main-proven AGENTS.md paths, retain the context collection bound, and verify Windows containment program resources during packaging. SDK beta.4 loads rule fragments separately from the AGENTS.md editor.
- Browse saved history in both directions, search the current page or the saved conversation, and return to the original reading position. Locate proven tool and thinking results with their complete source entry expanded.
- Resolve complete saved turns through the SDK for message actions, Session menus and `/fork` or `/rewind`. Preserve hidden tool results and check the confirmed revision, branch head and active Run before rewinding.
- Read long conversation bodies on demand, retain previews after read failures and offer an inline retry. Keep new Sessions selectable until their first admitted Run fixes the work mode.
- Provide the installed LibreOffice console converter to the SDK Artifact tools when available.
- Recover legacy queued input through principal-bound, idempotent Host withdrawal receipts. Preserve complete text and attachment references across lost responses; expose mode mismatches without misclassifying them as Provider errors.
- Inspect and prewarm repo intelligence in the execution Host, with Session/generation isolation and explicit uninitialized/fallback states.
- Present Workflow as an explicit single-use execution with progress, controls and a durable Session response. Retire save/revise/rename/delete/prune/rerun management actions, retain existing definitions and results, and avoid duplicate local completion notices or preview-as-original fallbacks.
- Remember the last confirmed Coder work mode in Space runtime defaults and apply it to new-conversation previews and Host draft creation. Existing Session modes, Partner Agent mode and temporary Quick Ask behavior stay independent.

### Fixed

- Keep already-read saved history pages together while browsing older or newer records within the same SDK revision. Preserve search return positions and completed bodies; use the bottom action to return to live output.
- Mark user queries with a localized sender label, a tinted background and an accent edge while preserving long-query collapse, attachments and full-text copy.
- Keep programmatic search positioning and restoration from paging to adjacent conversation history. Preserve wheel, keyboard, touch and held native scrollbar navigation under slow rendering, including platforms that emit no pointermove during scrollbar dragging. Keep page resizing from reversing a held drag or stranding it at a newer history boundary. Confirm initial native direction at the reached edge, including short pages with overlapping prefetch regions.
- Render workspace HTML registered as file artifacts through the isolated project web preview, and allow Save As for validated workspace files. Expose shared save, reveal and copy actions across artifact cards, panels and standalone windows, always bound to the selected version. Absolute workspace paths resolve correctly on Linux and macOS instead of being re-rooted under the project, with the same containment checks on every platform.
- Restore standalone Artifact rendering by allowing client-side routes on the packaged renderer document while retaining query, asset-fragment and traversal rejection.
- Avoid duplicated slash-command receipts in the conversation — the durable Space receipt is the single owner — and restore composer reference styling.
- Save sidebar project and Session renames once on Enter or focus loss, preserve IME composition and Escape cancellation, and report rejected saves without changing the displayed title.
- Replace the Partner home draft after a successful scenario selection instead of accumulating templates; failed or stale selections preserve the draft and never send automatically.
- Fill the Partner Artifact detail panel with its Markdown/HTML preview below the toolbar, including resizing and version or tab changes.
- Retry failed Partner conversation connector verification without disconnecting accounts, losing saved resource scopes or misreporting component failures as changed identities.
- Preserve the new-conversation dashboard during work-mode changes and ignore stale work-mode reconcile reads (Issue 238).
- Restore finite composer focus feedback for the Lexical editor, including existing quality, reduced-motion, background and streaming pause guards.
- Suppress unchanged queue publications and retain the selected idle Session observation. Prevent recursive history refreshes and stale foreground reads without weakening SDK revision checks or replaying inputs.
- Verify local HTTP readiness before opening MCP OAuth authorization. Rebind browser-restricted random ports with a bounded attempt count; preserve cancellation, PKCE/state validation and ordinary network failures. Apply the same startup check to isolated SDK test Providers.

### Documentation and qualification

- Align READMEs, PRD/HLD/DD, usage docs, capability/credentials records, user manual and the in-app `space_manual` with alpha.5 / beta.4: grouped settings navigation, remembered Coder work mode, workspace-file artifact actions, continuous saved history and query emphasis. The SDK's own `kodax_manual` is never overwritten.
- Qualify the exact source SHA, all four platform packages, native signatures/hashes and packaged consumer UI before publishing. This is a prerelease; stable remains v0.1.46. SDK Repo-intelligence Host gaps, Issue 371 history first-read latency and external account/customer-OS acceptance remain explicit limitations, not silently closed items.

See [alpha.5 release qualification](docs/releases/v0.1.47-alpha.5-release-readiness.md), [beta.4 adaptation](docs/releases/kodax-beta4-space-adaptation.md) and [beta.3 acceptance](docs/releases/kodax-beta3-space-adaptation.md).

## [0.1.47-alpha.4] - 2026-11-04

### Changed

- Pin Registry KodaX SDK `0.7.97-beta.1` exactly. Coder and Partner use the shared Host; Coder defaults to Coding with independent Agent / experimental Script selection, while Partner uses Agent injection and keeps normal shell, write and subagent capabilities. Host-owned expert Skills, consumption-time business bindings and same-Session Quick Ask promotion are integrated.
- Use SDK permission-protected `auth.json` for Provider and stable client credentials without requiring Keychain. Preserve explicit credential sources, account identity, revision checks and atomic rename; expose environment adoption and original-source retry safely.
- Consume SDK token estimates, statistics, saved full tool originals and structured task reports. Keep skipped/non-interactive outcomes distinct and ordinary questions pending without a client default-answer timeout. Retire Space SA selection in favor of AMA.
- Refine builtin Skills for natural-language selection and task-sized delivery, reuse provided context and honor direct work/file-format requests. Update reviewed upstream Huashu Design, copywriting, customer research and call preparation while retaining Space adaptations.

### Fixed

- Restore macOS notification compatibility with ad-hoc bundle signing; confirm actual native delivery events, offer a settings test notification and refresh Dock badges after permission, including late authorization. OS permission, Focus, banner and sound settings still apply.
- Make updates user initiated in Settings with separate version-bound download and install confirmations. Disable automatic startup/download/install-on-quit behavior and prevent stable builds from selecting prereleases. Add Linux custom window controls for desktops such as Kylin.
- Fix cold-history React 185, neutral child-task reports and bidirectional history browsing with one return-to-latest action. Preserve complete bodies, public SDK cursor revisions and newer selected windows.
- Register builtin Skills in the independent Host, retain typed local policy failures, and reconcile fresh exit-recovery evidence without rewriting historical unknown outcomes or replaying inputs.
- Restore Partner file review/checkpoint rollback and queued-input recovery after reload. Preserve Host goals, cleared model overrides, actual Quick Ask completion, work-mode selector synchronization and safe Workflow observation.
- Harden Provider/settings failure handling, integration credential persistence, user-owned MCP protection, Host grant/agent error visibility and repo-intelligence entitlement. Keep file search across settings/navigation changes and reject stale asynchronous picker, history and Workflow responses.

### Documentation and qualification

- Align READMEs, PRD/HLD/DD, current SDK capability/credential records, user manual and in-app `space_manual` with alpha.4 / beta.1. Preserve historical release evidence and the SDK's own `kodax_manual` mechanisms.
- Qualify the exact source SHA, all four platform packages, native signatures/hashes and packaged consumer UI before publishing. This is a prerelease; stable remains v0.1.46. SDK Repo-intelligence Host gaps, durable queue/promotion seams, Issue 371 history latency and external account/model-quality or customer-OS acceptance remain explicit limitations, not silently closed items.

See [alpha.4 release qualification](docs/releases/v0.1.47-alpha.4-release-readiness.md), [full beta.1 acceptance](docs/releases/kodax-beta1-full-acceptance.md) and [follow-up fixes](docs/releases/kodax-beta1-claude-followup.md).

## [0.1.47-alpha.3] - 2026-10-20

Third alpha of the 0.1.47 line: shared-Host recovery and the remaining migration-gap closures.

### Changed

- Pin published Registry KodaX `0.7.97-alpha.9` in root/Desktop and the lockfile, advancing through alpha.7 and alpha.8. alpha.7 brings shared-storage Host discovery with startup cancellation and typed startup failures. alpha.8 keeps the Artifact subpaths and their physical workers inside the main package. alpha.9 repairs Session admission to read canonical identity metadata without touching damaged historical bodies, while initialized Actor controllers supply their existing admission behind the durable owner fence, so live writes preserve other clients' `protected` exit classification. Published-package fault-injection regressions cover body EIO, active work and unreadable metadata. See the [alpha.9](docs/releases/kodax-0.7.97-alpha.9-integration.md), [alpha.8](docs/releases/kodax-0.7.97-alpha.8-integration.md) and [alpha.7](docs/releases/kodax-0.7.97-alpha.7-integration.md) integration records.
- Issue 222: discover the actual Host owning shared Session storage before starting Coder, including a competing owner that wins during startup. Reuse compatible Hosts; replace a verified idle older Host through SDK managed shutdown. New Hosts request the SDK interactive lifecycle; compatible retained Hosts keep their existing lifecycle. Protect active work, report its owner/capability/blockers, and retry until the selected history can recover without refreshing. Follow-up: automatically use SDK guarded startup after an established Host exits or connection/readiness temporarily times out; handle typed startup failures and stop retrying permanent incompatibility. See the [recovery audit](docs/releases/issue-222-self-healing-audit.md) and [verification](docs/releases/issue-222-recovery-verification.md).
- Close the shared-Host migration gaps from the [alignment audit](docs/research/kodax-space-sdk-alignment-audit-2026-10-18.md): Workflow launches start through a Host owner with Host-managed run directories; permission requests carry the SDK's full finalized plan (bounded to the daemon frame, never a shortened preview) and stay single-review in batching; MCP panels read server status through the shared Runtime and per-server stop is refused there; memory proposals gain revision-guarded approve/reject with Host curate/pack capabilities; a host-image module reads tool image attachments through paged Host reads with SHA-256 verification; the builtin Skill path registers inside the shared Host through a packaged resource; run projections expose typed terminal facts.
- Keep the Session observer across queued/interrupt admission and the handoff to the SDK's canonical view. Reconcile batched inputs and dropped steering by exact input identity; an unknown acknowledgement is not rejection. Publish asynchronous image projections before releasing observation demand. Ordinary idle history reads add no input-state RPC, and no input is resubmitted.
- Release matching local Run admission hints after an SDK-confirmed terminal Stop, even while its old result stream remains open. Preserve protection for unknown Stop results and prevent late old results or Stop replies from clearing a successor Run.
- Keep the attached Host profile through passive reconnect, complete exit and durable exit recovery. Show connection failures while history is waiting instead of presenting an empty conversation.
- Issue 221: preserve Session deletion errors and restore local state after failure; show the busy warning only for an SDK `session_running` result.

### Documentation

- Align READMEs, the document index, PRD/HLD/DD, user manual, capability ledger, feature list, version design and the in-app manual with the alpha.3 candidate and the SDK alpha.9 baseline. Record the upstream alpha.7 change inventory, input-authority and Host-domain audits, builtin-skill Host probes and the Artifact publication path audit; preserve the task-companion design exploration as unimplemented material.

See [release readiness](docs/releases/v0.1.47-alpha.3-release-readiness.md) and the [SDK migration record](docs/features/SDK_0.7.97_MIGRATION.md).

---

## [0.1.47-alpha.2] - 2026-10-15

Prerelease candidate; publication and cross-platform installer qualification are pending.

### Changed

- Pin the published KodaX `0.7.97-alpha.6` in root/Desktop manifests and the lockfile. Use SDK current-view replacement and independent history browsing/search for shared Coder output; preserve long bodies, user images, tool and Artifact identities, and revision-bound Fork/Rewind actions.
- Create ordinary Coder sessions as SDK drafts and require `sessionDrafts:1`. Hide old unnamed empty records only after complete history confirms they contain no recoverable state; preserve their files and use localized blank-title names.
- Order sessions by the SDK's real `lastMessageAt`, including resumed and profile records. Metadata writes no longer override message recency, while newly sent local inputs retain their activity time during canonical refresh.
- Display local SDK startup stages and waiting reasons through Runtime connection status. Retire live Sidecar Verifier callbacks/configuration and `/verifier-log`; retain Stall logging and historical records, with tool/render evidence and `visual-review` for result checks.

### Fixed

- Prevent duplicated live/history turns and stale snapshot overwrites; preserve repeated identical inputs by SDK identity.
- Include the SDK's `relationship_scan.depth` integer-range fix for Gemini-compatible gateways, preserving numeric inputs and stream completion validation.
- Preserve tool-call identity in live visual-evidence acceptance so transcript and Host image evidence can be associated correctly.

### Documentation

- Align current READMEs, document index, PRD/HLD/DD, user/developer guides, capability ledger, feature notes and in-app self-manual with the alpha.2 candidate. Space product questions use `space_manual`; `kodax_manual` retains the underlying SDK/CLI manual. Preserve historical release evidence and existing Partner acceptance boundaries.

See [release readiness](docs/releases/v0.1.47-alpha.2-release-readiness.md), [published SDK integration](docs/releases/kodax-0.7.97-alpha.6-integration.md) and [SDK migration](docs/features/SDK_0.7.97_MIGRATION.md).

---

## [0.1.47-alpha.1] - 2026-10-11

First alpha of the 0.1.47 line.

### Changed

- Upgrade the installed SDK to `0.7.97-alpha.3` and migrate Space to the unified public contracts: stable Product input and captured Main authorization, Host-owned Workflow policy, canonical history/current views, execution statistics, and recoverable client exit. Keep the existing Main connection and Partner execution boundary. See the [migration and acceptance record](docs/features/SDK_0.7.97_MIGRATION.md).

### Fixed

- Recover interrupted thinking and text across separate Host view items, preserve repeated tool execution identity, and restore queued inputs and original authorization after Main reconnect. Client exit protects other online clients and retains unknown receipts for recovery.
- Keep the Session observer attached while a new Run is being admitted, so a send after Stop receives its live output instead of remaining at “Sending”.

### Tests

- Run Windows E2E on an isolated desktop, preserving normal product window behavior and real Playwright input without covering the user's current desktop. Own the test process tree through cancellation, cancel unexpected native dialogs, and clean both test identity credentials after exit rotation.
- Exercise the published SDK through Space UI and public IPC in source and packaged builds; replace retired journal/exit smoke checks with canonical history and verified lifecycle receipts. Include generated file-preview samples instead of depending on personal Downloads.

---

## [0.1.46] - 2026-10-06

The first stable release of the 0.1.46 line, pinning the published stable
KodaX `0.7.96`. Every rc.6 capability contract and fix ships unchanged; the
stable SDK is a fresh build of the rc.14 source with release bookkeeping only.

### Changed

- Pin the published stable KodaX `0.7.96` in both workspaces, refresh the lockfile and current manual baselines, and rebuild the Windows directory app. Runtime behavior and public contracts retain the rc.14 implementation. See the [integration verification](docs/releases/kodax-0.7.96-integration.md).

---

## [0.1.46-rc.6] - 2026-09-28

### Changed

- Upgrade the exact KodaX dependency to `0.7.96-rc.14`: restore provable legacy histories and pass bounded, unconfirmed interrupted-Run summaries to managed/coding requests without rewriting saved conversation. Accept the new partial-history diagnostic without blocking continued use, and clarify recovery notices. See the [integration audit](docs/releases/kodax-0.7.96-rc.14-integration.md).

- Upgrade the exact KodaX dependency to `0.7.96-rc.13`: Runtime-managed assistant messages and tool results survive interruption at committed boundaries. Keep bounded partial-output recovery and host-owned persistence unchanged; add published-package regression coverage. See the [integration audit](docs/releases/kodax-0.7.96-rc.13-integration.md).

### Fixed

- Restore interrupted assistant progress, unfinished thinking and tool receipts from
  the SDK journal when durable history is incomplete. Verify the complete turn prefix,
  preserve retry replacement and branch boundaries, and label unfinished tools interrupted.
  History lookback and replay share a bounded deadline; recovery failure preserves
  saved history and does not fence sending or queued work.

- Recover queued-input identity and completed tool calls after reload, merge matching
  Runtime and durable history without duplicating whole answers, and retain output event times.
  Uses the existing SDK replay API; no SDK upgrade is required (Issue 218).

- Show unconfirmed Runtime state in the task dock and root Agent, allow queued
  messages while Stop settles, and keep Stop notifications above
  the composer so they cannot cover Stop / Send.
- Integrate KodaX `0.7.96-rc.12`: deferred Shell cleanup no longer fences later
  tasks. Recovered terminal Runs override stale plans and root Agent snapshots,
  while new turns keep their own activity state. Verify repeated recovery and
  subsequent tool execution against the packaged daemon.
- Check SDK compatibility and current manual versions against the dependency
  declaration, removing stale rc.11 expectations after the rc.12 upgrade.
- Restore Root Agent iteration display from Runtime snapshots and live events; show
  each Agent's actual Runner limit in the sidebar, task panel and activity UI.
  Unbounded runs show only the current iteration. Child iteration exhaustion is
  labelled explicitly, and Runner iteration ratios no longer consume the overall
  work-budget estimate. Both workspace and desktop dependencies now use the published
  KodaX SDK `0.7.96-rc.12` for structured iteration and termination telemetry.

- **Issue 216 follow-up — Runtime credential self-heal, uninstall-safe
  AppData, terminal history errors**: Field investigation of a Windows
  rc.5 machine (`docs/research/runtime-credential-decryption-2026-09-28.md`)
  confirmed the ciphertext lives in `.kodax/space` while the Electron
  `safeStorage` encryption key lives in AppData, so an NSIS uninstall that
  deleted AppData kept undecryptable ciphertext behind. NSIS now preserves
  AppData on uninstall (`deleteAppDataOnUninstall: false`), keeping the Local
  State key and any existing credentials across reinstall.
- When an existing Windows Runtime identity secret fails to decrypt, Space
  now attempts a narrowly scoped self-heal: it reads the legacy Credential
  Manager candidate for the same account and verifies it against the SDK
  host-tool-invocations journal v1 (one fingerprint per `instanceId`, exact
  SHA-256 match, symlink/hardlink/size-guarded read). A verified candidate is
  re-encrypted with the current safeStorage, the original vault bytes are
  backed up to `.before-recovery.json`, and the new ciphertext is installed
  atomically; delete/save races and backup or verification failures abandon
  the recovery without touching the old vault. Unverified candidates, wrong
  `instanceId`, multiple fingerprints, unknown journal versions, and missing
  or corrupt evidence all fail closed — no replacement secret is ever minted.
  Provider API keys and machines without recovery material keep the explicit
  failure.
- Session history paging no longer waits forever on a terminal failure: when
  the Runtime reports unavailable and the connection is `incompatible`, the
  pending history workflow shows the failure reason immediately, marks
  in-flight workflows pending, and stops retry polling; readiness still
  triggers the normal automatic reload.

---

## [0.1.46-rc.5] - 2026-09-24

### Changed

- **F022 auto-update: disabled on macOS, silent NSIS install on Windows**: macOS
  builds are unsigned (`mac.identity: null`, FEATURE_027 signing dropped
  2026-06-05). Squirrel.Mac validates the code signature before replacing the
  app, so on macOS the update always downloaded fine but the final swap failed
  asynchronously and silently — the banner button stuck at "Installing..."
  forever. `initAutoUpdater` and the `updater.check` channel now no-op on darwin
  (state stays `idle`, the update banner never appears) until signing is
  restored; macOS users update via the GitHub Releases DMG. On Windows,
  `updater.install` now calls `quitAndInstall(true, true)` — the `/S` silent
  install reuses the recorded install directory and `--force-run` relaunches the
  app, so the full NSIS setup wizard no longer pops up on every update. Linux
  keeps auto-update (AppImage replaces the file directly; deb downloads then
  prompts for sudo via pkexec). Windows flow verified end-to-end with the new
  `e2e/auto-update-packaged.mjs` (real NSIS install → local generic feed →
  banner → click → silent install → relaunch → auto-uninstall).

---

## [0.1.46-rc.4] - 2026-09-23

### Fixed

- **Issue 217 — background Git queries no longer trigger the macOS
  developer-tools installer; KodaX rc.11 integration**: Pin the published SDK
  to 0.7.96-rc.11. On macOS without command-line developer tools, the system
  Git executable is a launcher that shows Apple's install dialog before normal
  failure handling; background project queries and workspace `git init`
  repeatedly re-raised it. Space now guards both spawn sites with the SDK's
  shared Darwin-only check (executes only for `/usr/bin/git`; an
  `xcode-select -p` exit code 2 blocks the call, uncertain probe failures
  preserve the original Git attempt, 5-second cache, recovery on later
  refresh) while Windows and Linux behavior is untouched. The SDK adds the
  shared check plus repo-intelligence recovery to Git-backed analysis from
  unborn repositories.

---

## [0.1.46-rc.3] - 2026-09-23

### Changed

- Pin published KodaX `0.7.96-rc.10` in both workspaces and the npm lockfile.
  Inherit Runtime shutdown draining for owned maintenance/memory work and the
  Edits-mode canonical-target fix. Align SDK compatibility checks, live acceptance
  and the built-in manual; retain the existing public capability gates.

### Fixed

- **Compaction telemetry**: Accept finite, bounded fractional durations for
  `elapsedMs`/`commitMs` in `compact_stats` — SDK `performance.now()` measurements
  are fractional, and the previous integer-only schema silently discarded
  compaction statistics after otherwise successful compactions. Count and revision
  constraints are unchanged.

---

## [0.1.46-rc.2] - 2026-09-22

### Fixed

- **Issue 216 — Windows credential restoration, Shell usability and packaged
  diagnostics; KodaX rc.9 integration**: Pin the published SDK to 0.7.96-rc.9.
  Windows credentials now use the Electron safeStorage/DPAPI-encrypted v1 vault
  first (no native keyring load required to restore), migrating legacy keyring
  accounts per known Provider with deletion-race and stale-read protection.
  Existing Runtime identities keep their clientId/instanceId/secret; persistent
  read/write failures propagate instead of minting a replacement secret.
  Windows Auto shell resolution probes a no-profile startup and may pick CMD,
  shared consistently by the Agent contract, environment hydration and the PTY.
  The packaged updater gains the missing `electron-updater` production
  dependency plus a CommonJS default-export loading fix and a packaged smoke
  guard. Structured diagnostics redact cause chains, child-process details and
  SDK payloads without logging credentials, environments or command payloads.
  rc.9 adds the approved Windows probe diagnostics and the separately authorized
  daemon-state atomic-rename contention repair.

---

## [0.1.46-rc.1] - 2026-09-17

### Fixed

- **KodaX rc.8 reasoning integration**: Pin the published SDK to 0.7.96-rc.8.
  Keep requested effort in chat, shared Runtime settings and workflows; delegate
  fallback and rejection caching to the SDK. Unknown models allow Off and all
  standard effort attempts. Show the last sent effort and fallback reason without
  claiming the strength took effect.
- **Provider timeout reporting**: Recognize native and cause-wrapped
  TimeoutError/AbortError, including numeric DOMException codes.
- **Local HTML animation previews**: Allow nested pages from the same preview
  directory in both network modes, fixing blank iframe-based animation players.
  Remote frames remain blocked and local file access stays capability-scoped.

---

## [0.1.46-beta.5] - 2026-09-16

### Fixed

- **KodaX 0.7.96-rc.7 integration**: Pin the exact published Registry package in
  both manifests and the lockfile. rc.7 returns eligible file outputs from
  successful writes over A2A in both coding and managed execution — independently
  of conversation compaction and the memory artifact ledger — and recognizes
  HTML/HTM outputs as `text/html`, while every rc.6 capability contract is
  retained: no Space capability gate moves and the existing bounded artifact
  projection is unchanged.

---

## [0.1.46-beta.4] - 2026-09-14

### Fixed

- **Windows Coder Runtime startup**: Align the SDK integration with KodaX
  0.7.96-rc.6, whose shared process cleanup avoids repeated expensive queries for
  definitively absent historical targets while preserving unresolved Run evidence.
  The packaged boot regression now includes 122 historical child records, checks
  Runtime readiness within the existing budget, and verifies the records remain
  unchanged. This covers the startup timeout that left all Coder sessions waiting
  for Runtime history in beta.4.
- **Coder/Partner integration compatibility**: Keep ordinary web links in the system
  browser and remove the Partner embedded browser. Preserve file previews, saved source
  snapshots and result cards. Correct connector permission changes when another binding
  is removed, and allow the existing library frame to switch back from connectors to experts.
- **Optional connector components**: Development startup no longer downloads Feishu.
  Settings provides explicit component preparation separately from account authorization;
  installed components retain their version/integrity checks and work after restart.
- **Issue 215 — pasted-image fallback validation**: Use the optional new SDK media
  validator before saving attachments. Reject confirmed corrupt images with a recovery
  instruction, preserve valid WebP when normalization lacks its codec, and retain the
  existing fallback with older SDKs or an unavailable validator.
- **KodaX 0.7.96-rc.5 integration**: Pin the official Registry package in both manifests
  and the lockfile. SDK image admission and evidence-backed text recovery now reach Space
  through the existing Runtime; retain all rc.4 capability requirements. Release checks
  exercise the actual packaged image decoder, including its Worker and WASM dependency,
  and verify repaired image files can be read again without changing original history.
- Keep the bundled-Partner browser suites and Feishu document-service probes green on
  shared CI runners: their 3-5s action budgets and ~500ms task poll were contention-fragile
  beside the full unit suite; every assertion stays strict while the waits become bounded
  and CI-tolerant. Two real-browser Partner flows that stall only on shared macOS runners
  (observed as whole-file hangs with orphaned Chrome/esbuild children) skip on darwin CI
  and stay active locally and on Windows/Linux CI; unit runs also gain a 300s per-test
  timeout, --test-force-exit for post-suite lingering handles, and 45-minute CI job
  ceilings so any residual hang fails with logs instead of stalling the runner.

### Notes

- v0.1.46-beta.3 was a transitional release: it bundled the Partner library (PR #5) without
  the rc.5/Issue 215 work in this section, and its CI needed reruns for shared-runner Partner
  test flakes. Its GitHub release was withdrawn at maintainer decision (the tag remains as
  history); beta.4 is the first published release carrying both the Partner integration and
  the KodaX rc line through 0.7.96-rc.6.

---

## [0.1.46-beta.3] - 2026-09-14

Originally published as a prerelease on 2026-09-14. Transitional release; tag retained as history, GitHub release withdrawn in favor of
v0.1.46-beta.4. Readiness record: [release readiness](https://github.com/KodaX-AI-dev/KodaX-Space/blob/main/docs/releases/v0.1.46-beta.3-release-readiness.md).

### Added

- Bundle the Partner library with Space so a fresh installation can open its expert and connector directory without manually installing an extension. Expert methods and session bindings use the existing trusted desktop host; external services still require the user's account connection and resource authorization.

### Fixed

- Preserve existing installations and users' disable/uninstall choices when provisioning the bundled Partner library. Forward SDK extension ownership, pinned contributions, and lifecycle hooks through the Partner runtime adapter.
- Restore the Partner home materials panel when its auto-hidden layout is reopened, and ensure packaged macOS terminal helpers remain executable for prebuilt and source-built node-pty installations.
- Serialize connector record reads with atomic writes so saving a task cannot interrupt a simultaneous refresh or briefly appear as an empty database. Use xz for Linux AppImage and maximum macOS compression; ship only the target node-pty prebuilds while retaining the complete SDK native bundle and the 200 MiB package limit.
- Deduplicate the identical macOS esbuild CLI binary with a relative link while retaining both executable entry points; packaged checks exercise version reporting and TypeScript transformation through each path.

### Changed

- Point repository metadata and packaged update feeds to `KodaX-AI-dev/KodaX-Space`. Keep KodaX pinned to `0.7.96-rc.4`. Coder sharing of Partner experts and connectors remains a separate follow-up.
- Synchronize the user manual and in-app help with expert selection, session binding, connector authorization, and disable/uninstall behavior. Publish through the organization as a beta; the stable download remains unchanged.

---

## [0.1.46-beta.2] - 2026-09-13

### Fixed

- **KodaX 0.7.96-rc.4 integration** — Pin the exact published candidate. rc.4 initializes new
  Session event journals at sequence zero instead of scanning unrelated Run logs, removing the
  synchronous startup stall that could push concurrent Session history reads past their
  15-second timeout (Issue 214); binds cached event-sequence floors to their journal epoch so
  missing or corrupt sequence files recover the durable log maximum without duplicating
  sequences or losing replay progress (SDK Issue 334); and populates Full RepoIntel routing and
  preturn caches during startup prewarm from one worker result. Every rc.3 contract is retained.

- **Issue 211 — retry after a pre-admission history timeout** — A strict-history timeout before
  Run admission now returns `accepted: false` with the new `session_history_unavailable`
  rejection reason instead of a generic uncertain handler error. The main composer restores the
  exact draft; retrying unchanged text reuses the same Session with a new operation ID and
  produces exactly one visible user query. Quick Ask restores its prompt and enables another
  attempt.

- **Issue 211 — new Session admission without historical lookup** — In rc.3 both `sessions.load`
  and `sessions.create({sessionId})` locate an existing Session, so a missing locally allocated
  ID triggered a global history scan. Real Coder sessions now ask the Runtime to allocate and
  persist the Session and construct the Space host Session from the returned daemon-generated
  ID; the adapter supplies project identity, the `space-desktop` surface and the existing tag,
  never a `sessionId`, and validates the returned project and surface. Partner, embedded Coder,
  mock providers and forced-mock runs keep local SDK ID allocation; resume, fork and existing
  Session admission keep persisted ownership and identity checks.

- **Issue 212 — honest pending-send spinner** — The pending-send spinner reset its elapsed time
  on every rerender and attributed local preparation (credential binding, history admission) to
  the model. The active phase keeps its own start time across rerenders, and the
  local-preparation phase is labeled as preparation in the main composer and Quick Ask.

---

## [0.1.46-beta.1] - 2026-09-13

### Fixed

- Pin KodaX `0.7.96-rc.3` and require daemon `sessionCancellation:1` with a durable
  frontier plus `toolInvocation:1`. Published-package daemon tests verify explicit
  write/bash execution, current and queued Run cancellation, accepted-request
  replay, stale first-request rejection, and successor survival. Space recognizes
  structured stale errors under daemon `error.data` and removes the rc.2 Run-only
  Session Stop fallback. SDK connection fencing owns safe stale-owner replacement;
  no Space recovery manager is added. rc.3 packaged Runtime, boot, exit and live control paths pass; blue-PNG color recognition remains inconsistent.

- Fix duplicate/out-of-order explicit command messages before a renderer reload.
  Explicit tool Runs legally omit a model turn ID; match their single completed
  tool invocation to the unique canonical input by the existing tool-call ID.
  Keep ambiguous inputs and unrelated late events visible, and reuse the existing
  history merge without new SDK interfaces or retirement authority.

- Earlier rc.2 packaged live DeepSeek acceptance exercises Stop/retry, successor survival,
  two native PNG-reading child agents, and renderer reload. Fix Space's incorrect
  assumption that daemon lifecycle receipts imply explicit tool-invocation support;
  require the actual capability before admitting an explicit command.

- The preceding KodaX `0.7.96-rc.2` verification confirmed stale first Session Stop requests reject without
  cancelling successor Runs. Delegate accepted-request replay to the owner, remove
  obsolete client acceptance bookkeeping, and settle exact-Run daemon retries from
  terminal receipts. That daemon fallback was narrower than Session queue Stop
  and is superseded by the rc.3 integration above.

---

## [0.1.46-alpha.11] - 2026-09-13

### Changed

- **KodaX 0.7.96-rc.1 permission integration** — Pin the exact published SDK candidate in
  root/Desktop manifests, the lockfile, installed bytes, and packaged smoke, and require
  Runtime permission authority v6 (`runtimeAutoModeGuardrail:6`) at startup, daemon
  negotiation, and packaging. Embedded runs pass their bound permission mode to SDK text
  authority and model context, aligning Runtime and direct-SDK text writes. Real SDK
  regressions cover approved Auto writes outside the workspace, direct Full Access writes,
  denial isolation, and live mode changes. Other public capability versions are unchanged
  (`sandboxRuntime:11`, `sharedSessionSettings:2`, `effectiveConfig:1`,
  `providerCredentialBroker:2`).
- **KodaX rc.1 Session Stop frontiers and runtime controls** — One stop cancels the owner's
  existing queue up to a durable frontier while later Runs survive; result-unknown stops keep
  the retry entry with the original Session/Run/requestId identity, and retries are refused
  when no owner receipt ever arrived and the original Run is terminal. Managed extension
  commands and explicit `!command` Runs execute through the normal Run path; configuration-only
  extension commands stay with the CLI owner because rc.1 has no remote execution endpoint.
  `/repair-identity` submits only user-verified identity mappings and delivery credentials for
  explicit audited history identity repair. Add owner-level cancellation regression coverage
  and F274 acceptance guidance. Published rc.1 daemon transports negotiate the Stop protocol
  surface as `runLifecycleControl` and cannot yet serve the embedded facade's frontier
  operation to daemon clients, so Space stops the exact bound Run through `runs.abort` on
  daemon owners while frontier retry bookkeeping stays on embedded owners.
- **Multimodal SDK regression coverage** — Verify the installed KodaX release through
  direct and managed image reads, `tool_call`, allowing guardrails, native child
  execution, capacity spill and local failure propagation. PNG blocks reach the
  next model request intact; child failures retain their local error identity.
  Current source documentation now matches the rc.1 dependency and permission v6 gate.
- **KodaX 0.7.96-beta.8 legacy input aliases** — Space consumes confirmed legacy input
  aliases after history reload; the SDK preserves their audit records across saves and
  restart. Unconfirmed old identities are not automatically inferred or merged by the client.

### Fixed

- Packaged boot checks retain restart-stable Runtime client credentials in an
  isolated test keyring namespace while Provider test credentials stay in memory.
  Test teardown removes only the owning profile's Runtime credential.
- Preserve readable history when the SDK reports `identity_repair_invalid`, and
  retain structured `local_execution` failures without suggesting provider setup
  or automatic retry for local execution errors.
- **FEATURE_275 transcript ownership** — Canonical history pages and the live tail now feed a
  derived view with explicit input/output ownership. Settling one input no longer deletes other
  inputs in the same Run. Exact retirement receipts reject known journal replay and snapshot
  sidecars without treating a larger cursor as proof that unknown inputs were seen. Receipts and
  overlapping newest pages remain bounded; expired evidence falls back to preserving content.
  History eviction, delayed attachment updates, fork, and rewind preserve the source
  distinction. Delivery/canonical entry identity conflicts still require an authoritative SDK
  alias and are never merged by text or time.

---

## [0.1.46-alpha.10] - 2026-09-11

### Changed

- **KodaX 0.7.96-beta.6 integration** — Root/Desktop manifests and the lockfile pin the exact
  published prerelease (beta.5 + beta.6 retained). Every public capability version is unchanged:
  the SDK startup gate still requires `sandboxRuntime:11`, `runtimeAutoModeGuardrail:5`,
  `sharedSessionSettings:2`, and `effectiveConfig:1`, with `providerCredentialBroker:2` verified
  at daemon admission and after connection.
- **DeepSeek moves to the official Anthropic-compatible wire (beta.5)** — the built-in `deepseek`
  alias now speaks `api.deepseek.com/anthropic`; the SDK default model is `deepseek-flash`
  (DeepSeek-V4.1-Flash, 1M context, 384,000 max output tokens, native image input,
  `deepseek-v4-anthropic` reasoning preset), text-only `deepseek-v4-pro` stays selectable via
  `/model`, and the vision-only `deepseek-v4-flash-vision-exp` experiment leaves the SDK catalog.
  Space's provider catalog override follows the SDK truth: the DeepSeek protocol metadata becomes
  `anthropic` and the disaster-fallback default model becomes `deepseek-flash`.
- **Windows sandbox setup generation 11 (beta.5, Issue 333)** — profile and SSH dependency ACL
  exclusions now match Codex semantics on read and write roots; generation-10 SSH ACE cleanup is
  setup-only and preserves the old SID/nonce/roots across interrupted retries. Wire protocol 10,
  public capability versions, and Space's doctor/setup host boundary are unchanged.
- **Prompt-cache diagnostics mirror the provider wire (beta.6)** — diagnostic hashes now describe
  the messages actually sent: retained orphan `tool_use` calls are answered with the shared
  interrupted-tool marker inside their pairing scope, real non-adjacent answers are hoisted, and
  foreign or duplicate results are dropped. SDK-internal; no Space surface changes.
- **Restored-session replay repair (beta.5)** — replayed histories no longer 400 on strict
  endpoints: orphaned `tool_use` calls are answered with the explicit interrupted-tool marker
  instead of being dropped, and typed `AbortError` cancellation takes precedence over provider
  message matching. No Space control path changes.

---

## [0.1.46-alpha.9] - 2026-09-08

### Fixed

- **Composer clears at submit during slash commands (v0.1.45 regression)** — `/compact` and
  other slash commands now clear the input box at submit time instead of after the command
  finishes, so the command text no longer lingers across the whole compaction. Attachment
  cleanup uses a submit-time snapshot, so images or file refs attached while a slow command
  runs belong to the next submission and are not wiped.
- **Compacting spinner stays centered in the context gauge** — the liquid gauge's
  `display:block` rule overrode Tailwind flex centering and pinned the spinner to the top-left;
  the spinner now uses an absolutely positioned wrapper consistent with the gauge's
  fill/surface/wave layers.

### Changed

- **KodaX 0.7.96-beta.4 integration** — Root/Desktop manifests and the lockfile pin the exact
  published prerelease. Manual and automatic compaction share one `compaction.reasoning` summary
  policy, independent of the main turn's effort: the Runtime persists it through shared Session
  settings, and Space keeps the SDK default without adding a new control. `provider-capabilities.json`
  is byte-identical to beta.3 and public capability versions are unchanged.
- **Bounded compaction summary telemetry** — successful compactions now surface the physical
  summary-request count and the durable commit duration through Space's `compact_stats`
  contract (Runtime `context.compaction.finished` events and the embedded manual-compact path).
  The context gauge shows the request count when map/reduce fans out into multiple summary
  calls; per-request provider/model/timing detail stays SDK-owned and never crosses IPC.

---

## [0.1.46-alpha.8] - 2026-09-08

### Fixed

- **Compaction echo ordering (Issue 210)** — Manual `/compact` now waits for its local echo and
  outstanding notice retries to finish persistence before the Session preflight reads history.
  The command remains visible immediately; Session identity and permission checks remain in place.
- **KodaX 0.7.96-beta.3 integration** — Root/Desktop and the lockfile pin the published SDK. Its
  superseded credential-connection fix enables Space's existing disconnect/reconnect recovery.
  Public capability versions are unchanged. Provider timeout causes remain unclassified.
- **Packaged Windows sandbox repair** — Physical ASRT resources and their dependencies now come from
  the SDK's bundled dependency tree, preserving beta.3's WFP probe port-allocation fix even after
  an `--ignore-scripts` install. Packaging smoke rejects nested ASRT code inside ASAR and compares
  the physical WFP probe byte-for-byte against the locked SDK copy.

---

## [0.1.46-alpha.7] - 2026-09-07

### Changed

- **KodaX 0.7.96-beta.2 compaction credential fix** - Root and Desktop pin the exact published
  prerelease and Registry integrity. The Issue 199 scoped-credential resolution had shipped with an
  incomplete daemon-side half: the compaction summarizer resolved its Provider key through the
  environment-variable path, which returns nothing inside a credential lease scope, so keychain-only
  Providers failed manual `/compact` and run-internal managed compaction with `<ENV> not set` while
  the registered broker was never consulted (Issue 209). KodaX 0.7.96-beta.2 routes the summarizer's
  Provider request through the compaction-purpose lease acquire. Verified end to end against a live
  beta.2 daemon: the Space-side broker receives exactly one `purpose='compaction'` operation-target
  request whose `operationId` matches the compact envelope, the keychain key reaches the provider
  call, and a real OpenAI-compatible provider completes the compaction (`compacted: true`, 88409 →
  39071 tokens). The SDK capability contract is unchanged.

## [0.1.46-alpha.6] - 2026-09-05

### Fixed

- **Ghost duplicate of a settled user query can no longer be minted below its
  own answer (Issue 207)** - A second customer disorder report (session
  `20260905_100939_ct9f3d224aaf44`): after sending a new query, the previous
  turn's query bubble reappeared below its own final answer and above the new
  query; Ctrl+R healed. Root cause: when a queued-prompt boundary event
  arrived after its delivery had already canonicalized, the no-match promotion
  branch minted a fresh visible user owner with a self-resolved ordinal
  (max+1 over all messages) and wall-clock `sentAt`, which compose then sorted
  below the answer. The daemon stamps legal boundary events with an explicit
  `turnUserOrdinal`; its absence is now treated as a replay signal — when an
  identical-content owner for the same `turnId` already exists (live or
  canonical), the boundary binds to it instead of minting. Explicit ordinals
  are untouched, so legal same-text interrupts still mint fresh owners. A
  same-revision idempotence guard on the newest-history read also stops the
  Issue 206 foreground tick from re-running the fold ~30x per minute on an
  unchanged page. Acceptance: a 12-case regression suite over the customer's
  real lineage (`transcript-order-real-lineage-repro.test.ts`), with case J as
  the on-HEAD symptom proof. The structural fix — retiring the live/canonical
  dual-role buffer that produced this class — is scoped as
  [FEATURE_275](docs/features/v0.1.46.md) and lands before v0.1.46 final, with
  the full record in [Issue 207](docs/ISSUES_ARCHIVED.md).

## [0.1.46-alpha.5] - 2026-09-04

### Fixed

- **Foreground convergence guarantee for the transcript (Issue 206)** - A
  customer report on alpha.4 showed the Agent running with nothing painted and
  the answer appearing only after Ctrl+R, while their session artifacts prove
  persistence and the canonical projection were complete and healthy
  (`resolved`, all four entries carrying their turn identity). Root cause:
  converging the painted transcript to canonical was 100% event-driven — every
  self-heal path was downstream of a prior notification, so losing the one
  relevant push (occlusion transport drop, reconnect gap) stalled the session
  until a manual reload. The 30s visibility tick and every focus/visibility
  edge now revalidate the current Session's newest canonical page through the
  generation-fenced, certification-preserving read, so a missed push can only
  delay convergence by one tick instead of requiring a refresh. Probes added:
  r7 (turn 2 fully minimized after a 78s gap) and r8 (main process drops every
  renderer push for the session — deterministic missed-notification).
  Decision record: [ADR-009](docs/ADR/ADR-009-settlement-certification-identity.md)
  (foreground-convergence addendum) and
  [Issue 206](docs/ISSUES_ARCHIVED.md).

## [0.1.46-alpha.4] - 2026-09-04

### Changed

- **Terminal-run certification anchors on identity evidence (FEATURE_274,
  ADR-009)** - The Issue 202/204 family all traced to one root: settlement
  certification guessed from timing and generation counters, so every new race
  was a new way to guess wrong. A terminal evidence Run now settles only when
  the terminal-scoped newest page actually contains the Run's turn rows
  (`turnId` presence on a non-user history item); when rows are absent, two
  consecutive identical `page.revision` reads prove the source settled and the
  turn legitimately persisted nothing (failed runs), taking the structural
  exit; everything else stays pending on the existing bounded retry ladder.
  The Issue 204 empty-durable guard remains as an independent last-resort
  invariant, and every undecided case fails open to the previous behavior.
  The alternative cross-domain revision equality fence was rejected on
  measured evidence (the three revision domains never compare equal) — see
  [ADR-009](docs/ADR/ADR-009-settlement-certification-identity.md) and
  [FEATURE_274](docs/features/v0.1.46.md). Covered by five identity-gate
  decision tests in `session-history-paging.test.ts` and evidence plumbing
  tests in `runtime-terminal-evidence.test.ts`.
- **KodaX 0.7.96-beta.1 baseline** - Root and Desktop now pin the exact
  published beta.1 Registry package (lockfile, installed bytes, and the
  capability ledger SRI move together). The first beta of the 0.7.96 line
  retains the full alpha.7 feature set and every capability contract —
  `sandboxRuntime:11`, `runtimeAutoModeGuardrail:5`, and
  `sharedSessionSettings:2` are unchanged — and only restores Linux glibc 2.28
  compatibility for the native text authority (upstream Issue 328). No Space
  capability gate, permission profile, or Windows runtime path moves.
- **Exec-policy boundary documented, Full Access e2e added** - The capability
  ledger now records the measured boundary that a repo-level
  `.kodax/exec-policy.jsonc` stays inert without `createKodaXRuntime`'s
  `execPolicy.trustedProjectRoots` (Space connects via `connectKodaXRuntime`,
  which does not expose it); the user-level `~/.kodax/exec-policy.jsonc`
  remains effective. `tests/e2e/full-access-mode.spec.ts` covers the four
  canonical permission profiles end to end in mock mode.

### Fixed

- **A raced terminal reconciliation can no longer drop a settled live answer
  (Issue 204)** - After a completed answer, the terminal-scoped newest-page
  read could race persistence and return only the follow-up's user boundary.
  Certifying that page replaced the complete live turn, so the transcript kept
  showing the query without its answer until Ctrl+R.
  `decideTurnProjectionAuthority` now withholds certification when the live
  turn carries assistant content and the certified page's segment is empty;
  the closed-causal adoption keeps the live content under the canonical owner.
  Covered by a deterministic regression test in
  `history-replay-no-popout.test.ts`.
- **`Session not found` no longer escapes persisted-session readers
  (Issue 205)** - Sessions with no persisted record yet (fresh daemon Session
  whose first Run failed, mock sessions) made `session.history`,
  `session.liveSnapshot`, and surface resolution fail with handler errors and
  uncaught renderer rejections. The SDK's not-found throw now maps to the
  existing `null` result across `loadPersistedSession`,
  `loadPersistedSessionFresh`, the conversation reader, and the transcript
  fallback, and the Coder runtime adapter maps the daemon's not-found on a
  paged conversation read to an empty window. Observing a never-persisted
  Session keeps its typed `LIVE_SNAPSHOT_UNAVAILABLE` failure with bounded
  retries — observing must not create daemon Sessions. Found by the new
  `tests/e2e/ui-elements-sweep.spec.ts` availability sweep.
- **Cross-project Session open now persists the project selection
  (Issue 203)** - Opening another project's Session switches the working
  context in memory, but the selection was never written to
  `localStorage['kodax-space.currentProjectPath']`, so reload or restart
  restored the previous project. `setCurrentSession` now persists the target
  project on an actual cross-project switch; same-project opens keep the
  untouched fast path. Covered by
  `apps/desktop/renderer/src/store/appStoreProjectPersistence.test.ts` and
  [Issue 203 regression guide](docs/test-guides/ISSUE_203_v0.1.46_REGRESSION_GUIDE.md).

## [0.1.46-alpha.3] - 2026-09-03

### Changed

- **KodaX 0.7.96-alpha.7 and sandbox Runtime v11** - Root and Desktop now pin
  the exact published alpha.7 Registry package. SDK startup, daemon admission,
  connected Runtime checks, IPC projection, compatibility tests, and release
  smoke require `sandboxRuntime:11`. Space keeps the alpha.4 permission contract:
  Plan, Edits, Auto[LLM], and Full Access remain unchanged.
- **Windows sandbox readiness follows the alpha.6/alpha.7 control plane** - Space
  documents and validates protected-cache/setup generation 10, verify-only
  ordinary admission, setup-owned ACL convergence, a 64-port native proxy range
  for up to 32 exact network authorities, per-command private temporary leaves,
  stronger broker/portable-Bash cleanup, and exact terminal evidence. Explicit
  doctor and Setup/onboarding prove a no-side-effect target start/exit before
  reporting ready; Settings runs these operations at the host boundary and does
  not tunnel doctor through model Bash or add an automatic elevation path.

### Fixed

- **Canonical history no longer duplicates settled parallel-tool turns
  (Issue 202)** - The history paging boundary preserves the exact settled
  Runtime witness. A resolved authoritative newest read can therefore keep
  canonical transcript and tool presentation order even when live Runtime
  chronology differs, while retaining the exact terminal event and Runtime-only
  diagnostics. Stale, partial, ambiguous, foreign-Run, and identity-conflict
  cases continue to fail open.

## [0.1.46-alpha.2] - 2026-09-01

### Changed

- **KodaX 0.7.96-alpha.5 permission and sandbox alignment** - Root and Desktop
  now pin the exact published alpha.5 Registry package and require
  `sandboxRuntime:9`, `runtimeAutoModeGuardrail:5`, and
  `sharedSessionSettings:2`. Space exposes Plan, Edits, Auto[LLM], and Full
  Access across IPC, persistence, slash commands, Runtime projection, and the
  renderer. Legacy Auto Rules/engine/timing and `sandbox.envPass` controls are
  removed or normalized away. Auto is sandbox-first; Full Access runs directly
  on the host while remaining subject to Exec Policy. Startup, daemon admission,
  compatibility probes, and packaged smoke now verify the alpha.5 Windows
  concurrency, native self-healing, and version-safe daemon boundary.
- **Credential and transcript boundaries** - Provider credential discovery now
  lives below IPC, keeping the explicit OpenAI/Codex CLI keychain-sharing
  policy in the credential domain and removing Provider-to-IPC dependency
  cycles. Runtime Run and compaction brokers share one envelope-fencing helper
  while retaining their distinct authorization policies. Transcript duplicate
  folding now delegates merge-strategy selection to a tested pure module instead
  of a six-level nested conditional.
- **Focused AskUser components** - Guardrail and question presentation are split
  from the stateful inline-card coordinator, and reasoning action validation is
  carried by its descriptor rather than special-cased in the catalog dispatcher.

### Fixed

- **Cross-platform release packaging keeps the KodaX native bundle complete** -
  electron-builder prunes `*.exe`/`*.dll` from node_modules on non-Windows
  targets, which silently dropped the manifest-pinned Windows sandbox
  executable from macOS/Linux packages. A unified afterPack hook restores any
  pruned native artifact from the exact locked install before distributables
  are produced, the packaged smoke asserts the alpha.5 sandbox facade v9
  contract it verifies, and the packaged daemon Shell probe gets a generous
  cold-start budget and workspaces disjoint from the Runtime home so slow
  admission and darwin's protected-native-state read guard cannot masquerade
  as a contract failure.
- **Safe, accessible AskUser keyboard interaction** - Enter on a focused option
  or action button now activates that control instead of submitting the card's
  existing answer. Dock recall focuses the guardrail Allow action rather than
  visually focusing Block while Enter allowed. Text inputs expose truthful
  Ctrl/Command+Enter and Escape shortcuts; selection roles, checked state,
  descriptions, and errors are announced to assistive technology. A missing
  renderer bridge now produces an actionable error instead of silently ignoring
  the reply.

## [0.1.46-alpha.1] - 2026-08-30

### Changed

- **Truthful agent limits and SDK-driven reasoning efforts** - The Task Dock no
  longer presents KodaX mixed work-unit telemetry as a `200`-round user limit;
  real Runtime approval requests remain actionable. Reasoning efforts now pass
  through bounded SDK/provider strings across IPC, persistence, slash, semantic
  controls, and the model picker. Unsupported ordered efforts fall back to the
  nearest lower supported rung before the SDK default, and profiles that use
  `none` to disable thinking correctly expose the Off choice.
- **KodaX 0.7.96-alpha.3 scoped Runtime integration** - Root and Desktop pin
  the exact published prerelease and Registry integrity. Space now requires
  the v2 scoped Provider credential broker and effective-config API. Manual
  Runtime `/compact` binds and revokes an operation-scoped keychain lease;
  managed Runs and continuations allow known Provider identities and resolve credentials lazily
  for fallback, classifier, sidecar, Agent, and Workflow work while enforcing
  the originating Session and Run lineage. Partner/legacy embedded Runs use the
  same lazy allowlist, and independently started Workflows keep an explicitly
  derived lease only until their managed handle settles. Runtime settings status
  reads the daemon's effective value and source instead of inferring from Electron state.
  SDK startup, daemon admission, connected Runtime checks, and packaged smoke require
  `sandboxRuntime:6` plus its trusted-text/native-Windows authority markers.
  Release packaging unpacks the complete cross-platform `dist/native` bundle;
  the dependency gate requires every native target, and packaged smoke verifies
  the manifest-pinned hashes before exercising the real command sandbox.
  Alpha.3 retains the alpha.2 Windows lifecycle PowerShell resolver fix.
- **KodaX 0.7.96 multimodal provider alignment** - Surface DeepSeek's vision-only
  `deepseek-v4-flash-vision-exp` route and `glm-5.3-flash` on `zhipu`,
  `zhipu-coding`, and `zai-coding`, keeping the latter's 1M-token renderer
  fallback consistent with the SDK catalog. Custom OpenAI/Anthropic-compatible
  providers can now explicitly opt into KodaX image routing with `imageInput`;
  the setting is validated over IPC, persisted, editable, and synchronized into
  the live Runtime catalog.
- **Structured Runtime failure diagnostics** - Preserve KodaX 0.7.96
  credential-safe `failureDetail` across daemon events, live Run projections,
  Space IPC, and conversation notices. Error notices now expose the stable
  KodaX code and bounded support metadata, including context-token
  `required / available` counts. Space displays the SDK `safeMessage`, keeps a
  forward-compatible unknown-code path, enforces the SDK's safe identifier
  character set, and logs only event/run identity plus schema paths when a
  malformed detail is sanitized. Live and cold-start projections preserve the
  same recovery action and stable retry deadline as terminal events, while a
  terminal `context_capacity_exceeded` result never offers blind retry. The
  SDK's capacity-debt recovery now runs before that terminal outcome, so Space
  no longer invents a local context-threshold failure around completed tool
  results.

### Fixed

- **Reliable packaged Windows sandbox smoke** - The packaged daemon Shell probe
  now reserves 180 seconds for sandbox authorization, command execution, and
  Job-drain attestation instead of inheriting the SDK's 60-second interactive
  command default. Slow or contended restricted-user startup no longer causes a
  false packaging failure after the probe command has already executed.

## [0.1.45] - 2026-08-24

### Changed

- **FEATURE_032 v2 inline ask-user cards** - `ask_user_question` and guardrail
  prompts now render as focused cards in the conversation stream (composer
  dock recall strip with count + jump-to-card, keyboard 1-9/Enter/Esc on the
  head card with overlay-aware yielding) instead of a full-screen modal.
  Pure renderer change: reply IPC, askUserBroker persistence, and timeout
  semantics are unchanged; validation rules moved to a tested pure module.
  The full-screen AskUserModal is removed.

### Fixed

- **Issue 193 causal transcript recovery** - Canonical/live folding preserves
  thinking, tools, text, and notices in causal order across bounded or mid-turn
  history pages. Live Sidecar notices and accepted queued interrupts survive
  renderer reload, and delivery promotes an interrupt into one user boundary
  without hiding or duplicating it.

- **KodaX 0.7.95 Registry alignment** - Root and Desktop now pin the exact
  published package and integrity. Space recognizes typed daemon disconnect
  facts for exact-`runId` recovery, and
  preserves credential-safe Run `failureKind` through Runtime projections and
  actionable error recovery. Enabled Skills remain explicitly invocable;
  `disable-model-invocation` now gates only model discovery and model tool use.
  Explicit `/<skill>` execution now enters through one idempotent `session.send`:
  renderer sends the exact ordinary input and attachments without a second
  Skill intent; main recognizes trusted head or middle references, preserves
  their exact argument suffix, and owns registry policy and lifecycle once.
  Runtime receives structured `skillInvocation` without renderer-supplied
  paths, policy, or hook commands. Cancellation terminates dynamic-context
  process trees, and failed/cancelled Runtime results reach Skill finalization.
  Busy Sessions, unsupported fork-context Skills, and requests containing more
  than one registered Skill reference are rejected factually before expansion
  or hooks instead of silently running an arbitrary expanded body. Space
  supplies `rawUserInput`, and 0.7.95 persists that original query for durable
  display while keeping the prepared model prompt execution-only. Space also
  requires `runtimeExitSettlement:2` and `sandboxRuntime:5`, continuously
  retries self-healing same-boot owner recovery, and accepts no stale v4 daemon.
- **Recover admitted Runs after daemon reconnect** - Once Space has a `runId`,
  a reconnect now queries and awaits that exact Run on the replacement Runtime.
  It never calls `runs.start()` again, so a recoverable transport loss no longer
  ends the conversation or risks replaying provider/tool effects. A second
  attachment swap after the exact Run read continues the same recovery loop
  instead of converting transport loss into a permanent generic error.
- **One bubble per idempotent send** - Exact retries now reuse the renderer
  bubble already owned by the same `session.send` operation, even when the
  Session crosses between idle and running while the acknowledgement is
  uncertain. Per-operation attempt fencing keeps an older callback from
  touching a newer retry without blocking failure cleanup for an unrelated
  send. Ambiguous transport failures retain the idempotent owner, while a
  factual Runtime rejection removes it. A late callback from an older attempt
  cannot release the idempotency key retained by its newer retry. Authoritative
  queued and delivered projections migrate that same exact owner across the
  renderer's ordinary/queued buckets instead of appending a second row; its
  attachment capability and attempt fence move with it. Proven canonical folds
  preserve the renderer operation identity, so a history refresh cannot make
  the same retry append another bubble. Once Runtime has settled that owner, a
  deliberate later send of the same payload receives a fresh operation rather
  than replaying the prior admission. An accepted response also settles the
  exact owner before releasing its retry key even when the backend has no
  Runtime Run ID. Distinct operations with identical text remain distinct.
- **Topology-safe history negotiation** - Space now requires
  `conversationHistory:2`, preventing a new renderer from silently attaching
  to a stale daemon that predates managed-context transparency and direct clone
  provenance. The legacy ambiguity banner now reports an exceptional persisted
  history integrity failure instead of presenting ambiguity as normal history.
- **Stable live history replacement** - Runtime-ready revalidation retains a
  previously loaded canonical prefix even when the newest bounded page has no
  truncation marker or begins with an assistant/tool entry. Exact entry/index
  overlap splices the page at its owning turn, while queued-delivery recovery
  keeps each query and reply in causal order. No text or timestamp heuristic is
  introduced, and Ctrl+R is no longer required to restore the painted history.
- **Truthful Session activity feedback** - History reads now show a loading or
  retry state instead of presenting temporary omission as permanent loss.
  Session activity and terminals are fenced to the current Runtime identity,
  so a replaced Runtime cannot leave the sidebar spinner or Stop affordance
  active. Exact terminal `runId` facts also close lagging profile activity
  without comparing the independent Session-journal and aggregate-profile
  sequence domains; a later terminal for another Run cannot hide that fence.
  A new Session journal epoch may reset its sequence and still settle the exact
  pending send, so reconnect cannot leave a local admission spinner behind.
  Compaction uses an indeterminate meter and hides stale token readings until a
  new factual snapshot arrives.
- **Bounded build and shutdown recovery** - Registry verification honors proxy
  environment through a scoped dispatcher, rejects unsafe URLs, and destroys
  failed connections after the bounded timeout. App shutdown now aborts any
  automatic Runtime-recovery delay and fences late reconciliation or dialogs.
- **Run-recovery reconnect timers stay scheduled** - A pending admitted-Run
  recovery wait now keeps its reconnect timer refed, so the host event loop can
  no longer drain while a waiter still depends on the timer firing. Without
  Electron's native loop this previously left the recovery wait unresolved and
  cancelled unrelated pending tests; production timing is unchanged.

---

## [0.1.44] - 2026-08-20

### Added

- **F145 cross-platform native attention badge** - Unread results and pending
  permission/AskUser interactions are counted once per Session. Windows uses
  the taskbar overlay and matching tray badge; macOS and supported Linux
  launchers use the native application badge. Unsupported Linux desktops
  degrade without affecting Session work.

### Changed

- **KodaX 0.7.93 Registry alignment** - Root and Desktop manifests, the tracked
  npm lockfile, installed bytes, and release validation use the exact audited
  npm Registry package and SRI. KodaX retains the v0.1.43 exit/sandbox/runtime
  contracts and adds fail-closed recovery for a wholly canonical
  previous-boot Windows ACL marker set.
- **Live activity surfaces** - Task Dock keeps current Agent/Workflow activity
  aligned with live Runtime facts, and Runtime repo-intelligence traces now
  reach the Repointel status chip without creating a second state owner.

### Fixed

- **Actionable Windows ACL recovery** - Runtime startup still blocks before
  owner reconciliation when SDK settlement is unresolved, but foreign Windows
  sandbox ACL diagnostics now produce localized restart/support steps and a
  reachable diagnostics-folder action without exposing raw marker text. Space
  never invokes Setup or elevation from startup. Published KodaX 0.7.93 now owns
  verified previous-boot recovery inside settlement, and both Space manifests
  plus the lockfile pin its audited Registry package and integrity.
- **Responsive background complete exit** - After visible admission passes,
  Windows hides to the tray while the same SDK settlement continues. Reopening
  shows the same elapsed progress; failures restore the window and actionable
  diagnostics instead of leaving an unresponsive foreground overlay.
- **Quiet ordinary safe exit** - Successful clean/recovered complete exit no
  longer emits a prominent Windows system notification. States that require
  user action still restore the visible Space surface.
- **Canonical page-head stability** - Older live turns no longer displace the
  newest canonical page head while history and live projections converge.
- **Persisted external-task states** - A historical Session with no external
  tasks renders the normal empty state; real list failures remain retryable and
  do not turn the completed main Run into a failure.

### Documentation

- README files, Chinese user manual, usage guide, docs hub, PRD/HLD, Feature
  List, capability ledger, Known Issues, v0.1.44 design/readiness, F145 and
  Issue 189-192 guides, and the in-app `kodax_manual` now describe the same
  v0.1.44 / KodaX 0.7.93 boundary.

---

## [0.1.43] - 2026-08-19

### Changed

- **KodaX 0.7.92 Registry alignment** - Root and Desktop pin the same published
  npm Registry URL and integrity; the local candidate tarball is removed. Space
  now requires SDK and daemon `sandboxRuntime:4` plus
  `crashOutcomeModel:2`; an idle stale daemon is replaced through the existing
  fenced upgrade flow, while busy or multi-client daemons fail closed.
- **KodaX 0.7.91 exit settlement retained** - `runtimeExitSettlement:1` gives
  complete exit an SDK-owned, crash-resumable exact-owner ticket and resumes it
  before Space reconciles or starts a daemon. The package also retains the
  0.7.89 `runBoundHostTools:2` materialization of lease-bound host tools into the
  per-run model-visible tool table and the managed-context topology-transparency
  fix. Old or unverifiable daemon ownership remains fail-closed.

### Fixed

- **Filesystem-effect lock convergence** - Space consumes the SDK-owned
  same-daemon operation-lease recovery and terminal-commit ordering without
  adding a host lock cleaner, native-shell bypass, force-idle timer, or second
  Stop state machine. Ordinary-permission fallback remains available only
  inside KodaX and still acquires the shared filesystem-effect fence.

- **Packaged macOS lifecycle home** - The packaged Runtime lifecycle probe now
  creates its isolated `KODAX_HOME` on the real `/private/tmp` path. KodaX
  0.7.91+ exit settlement rejects a directory whose ancestors include a
  symbolic link, and Darwin `/tmp` is such an alias.
- **Packaged Electron SDK loading** - The CommonJS main bundle now loads KodaX's
  ESM-only SDK subpaths through dynamic import before Runtime projection work.
  A release regression test rejects static imports, re-exports, and direct
  `require()` calls that would make a packaged Space process hang before its
  diagnostics or window could initialize.
- **SDK-owned provider output replacement** - Coder now consumes KodaX
  `liveOutputSegments:1` with logical response, physical provider-request, and
  append/replace identity. Abandoned retry/fallback text remains available in
  the Runtime audit journal but is removed from the effective live projection;
  max-token continuation still appends. Reconnect and snapshot hydration use
  that projection directly, with no Space checkpoint replay or text-equality
  deduplication state machine.
- **Fenced incompatible-daemon replacement** - Space delegates capability
  replacement entirely to the KodaX SDK. An idle incompatible daemon is
  replaced only after exact owner/process identity, client/work quiescence,
  durable owner-policy transition, and verified shutdown pass. A daemon used
  by another KodaX client or carrying governed work is preserved and the new
  client fails closed; Space performs no protocol downgrade or second stop.
- **Run-scoped terminal folding** - A Runtime terminal event that omits `turnId` no longer
  blocks live/canonical folding when its `runtimeEvent.runId` matches the owner bound by
  `bindUserMessageRuntimeRun`. Previously one turnId-less terminal left its live copy in the
  baseline forever; window rebuilds then appended the stale segment at the transcript bottom
  (the "second-to-last answer + newest query sink to the bottom" shape, repaired by Ctrl+R).
- **Ambiguous history dedupe** - When `session.history` reports `conversation.status:'ambiguous'`,
  restored rows that share a `logicalId` (KodaX compaction double-books a retained suffix as both
  a re-created main entry and an archived island entry) now render exactly once instead of being
  conservatively duplicated across reloads. Resolved pages are never deduped.
- **Ambiguous dedupe prefers the canonical copy** - When both duplicate candidates of an
  ambiguous page carry `canonicalIndex`, the renderer keeps the copy with the smaller
  canonical index even if the archived duplicate arrives first; candidates without a
  canonical index keep the previous first-seen behavior. The ambiguous-history banner now
  states that proven duplicates render once instead of claiming all candidates are kept.
- **Runtime-unavailable transcript notice** - When the Coder Runtime is unavailable and the
  bounded history retry budget is exhausted (`page.outcome:'runtime_unavailable'`), the
  transcript empty state now explains that the Runtime is temporarily unavailable and the
  history file is intact, instead of showing an indefinite restore skeleton that looked like
  a broken or corrupted session. Normal daemon startup still shows the skeleton until ready.

### Documentation

- Synchronized the README files, docs hub, PRD, HLD, Feature List, capability
  ledger, known issues, usage/user manual, release design, regression guides,
  changelog, and in-app `kodax_manual` for v0.1.43.

### Verification

- The release preparation keeps system business logic unchanged; any CI
  hardening remains limited to tests, smoke probes, workflow configuration, or
  release documentation.

---

## [0.1.42] - 2026-08-16

### Changed

- **KodaX 0.7.88 Registry alignment** - Root and Desktop pin the npm `latest`
  package exactly, including `actorSettlementConvergence:2`, the phased
  canonical Actor settlement contract, and the published GLM-5.3 coding
  defaults.
- **Permission observability** - Auto[LLM] approval prompts surface a bounded,
  sanitized classifier reason without exposing prompts, full responses, or
  credentials.
- **Session lifecycle feedback** - Session deletion now shows an in-flight
  state, prevents duplicate actions, and removes the row only after the
  backend confirms deletion.

### Fixed

- **Causal transcript ordering** - Renderer reconciliation now keeps Runtime
  events attached to their exact Session/Run/Turn owner across live snapshots,
  canonical history, delayed terminals, and continued Runs; older output can
  no longer close or reorder a newer query.
- **Create-time model continuity** - An explicitly selected model remains bound
  through daemon admission instead of being replaced by a later shared default.
- **Canonical/live folding** - Leading-page recovery, terminal owner binding,
  and completion notifications preserve exact query/answer ownership without
  timestamp sorting or content-based deduplication.

### Documentation

- Synchronized the README files, docs hub, PRD, HLD, Feature List, capability
  ledger, known issues, usage/user manual, release design, regression guides,
  changelog, and in-app `kodax_manual` for v0.1.42.

### Verification

- The release preparation keeps system business logic unchanged; any CI
  hardening remains limited to tests, smoke probes, workflow configuration, or
  release documentation.

---

## [0.1.41] - 2026-08-14

### Changed

- Root and Desktop now resolve the latest npm `@kodax-ai/kodax` release,
  currently exact `0.7.87`, including the GLM-5.3 Zhipu Coding Plan defaults
  and effort mapping. The lockfile records the Registry tarball and SRI.

### Fixed

- Provider recovery no longer leaves an abandoned assistant/thinking attempt
  joined to its replacement in daemon conversations. Space now consumes the
  existing ordered recovery event in live rendering, history reconciliation,
  and active observation replay, so the transcript is identical before and
  after Ctrl+R without content-based deduplication or new SDK requirements.

### Documentation

- Synchronized the README files, PRD, HLD, Feature List, capability ledger,
  known issues, usage/user manuals, release design, regression guide, and the
  in-app `kodax_manual` for v0.1.41.

---

## [0.1.40] - 2026-08-14

### Changed

- Root and Desktop now resolve the exact npm-published
  `@kodax-ai/kodax@0.7.86` package. Coder startup requires both the SDK and the
  connected Runtime to advertise `sandboxRuntime:3`; an idle older daemon is
  retired only through KodaX's verified capability-upgrade path.
- Space's sandbox startup probe, Settings status schema, capability ledger, and
  packaged Electron smoke now consume standalone sandbox facade v3. The smoke
  executes a real contained command when doctor reports ready and independently
  verifies daemon-side sandbox v3 negotiation.
- Auto LLM compatibility coverage follows KodaX 0.7.86 sandbox-first semantics:
  unavailable containment uses the existing normal permission policy without
  replaying a command or issuing a second classifier decision.

### Fixed

- KodaX 0.7.86 repairs the packaged Electron/ASAR Windows Shell chain tracked by
  Issue 128, including staged sandbox runners, Electron Node-bootstrap
  isolation, machine-wide policy ownership, termination proof, and surfaced
  lifecycle cleanup failures.
- Daemon startup now delegates an `inline` owner fence to the SDK's atomic
  daemon-enable reconciliation instead of rejecting every owned snapshot.
  Provably abandoned inline owners recover without deleting `~/.kodax`, while
  active, unreadable, and unverifiable owners still fail closed.
- Space retains an inline owner handle when coordinated close fails, allowing
  the SDK release to be retried instead of silently orphaning the fence.

---

## [0.1.39] - 2026-08-11

### Changed

- **KodaX 0.7.85 Registry alignment** - Root/Desktop manifests and every
  lockfile view now resolve the exact published package
  (`sha512-6iDF3dgz1WehkaLGDgIBBa0r2cpTalR4SMiCEw6QVEsyBDS9zwvTQ5zBoI/VDaMFdyCyHUUs7ZLVatkeBRaj/Q==`).
- Coder startup now requires both `actorSettlementConvergence:1` and
  `sessionEventJournal:1`. Session observations retain the complete
  `(sessionId, journalEpoch, seq)` cursor and reset local watermarks when the
  journal epoch changes instead of comparing sequence numbers across Sessions.
- Coder startup now requires KodaX Runtime capability
  `actorSettlementConvergence:1`; Space will not claim compatibility from the
  package version alone.
- When the active Run is durability-unknown, every composer entry point queues
  the next query as after-turn input. The draft is cleared only after Runtime
  acknowledges that exact queued continuation.
- Ambiguous composer sends retain their operation identity across intervening
  drafts. Main-process deduplication runs before attachment validation, so an
  accepted query with a lost IPC reply cannot be duplicated or fail merely
  because its draft image was already cleaned up.
- KodaX 0.7.85 safety semantics are reflected in compatibility probes: Agent
  Home/root mutations are non-authorizable, and opaque shell execution must
  have real OS containment rather than an approval-only fallback.

### Fixed

- Stop now carries the visible exact `runId` through renderer, IPC, host, and
  Runtime receipt validation, preventing a stale click from targeting a
  successor Run.
- A terminal Runtime event no longer prunes a live query/output turn without
  exact canonical folding proof. Manual recovery therefore keeps the submitted
  query and streamed output visible when its canonical Session commit is
  absent.
- Durability-unknown UI remains active and stoppable, but now describes the
  factual automatic repair instead of promising an unspecified Space refresh.
- Same-runtime Actor self-fence is surfaced as settlement persistence failure;
  genuine `actor_owner_conflict` remains reserved for a different live owner.

### Verification

- Full workspace tests, typecheck, lint, production Windows packaging, package
  smoke, and packaged boot smoke pass against the exact Registry 0.7.85 bytes.
  The package probe starts a real daemon, observes a real Session, and validates
  its complete Session journal cursor.

---

## [0.1.38] - 2026-08-07

### Changed

- **KodaX 0.7.84 Registry alignment** - Root/Desktop manifests, workspace
  packages, lockfile views, installed bytes, and runtime compatibility tests
  now use the exact published npm Registry package and integrity pin.
- **Agent progress recovery** - The release documents the bounded progress
  merge and exact same-owner Stop reconciliation contract. Foreign ownership
  and persistent storage failures remain fail-closed.
- **Release packaging** - Space package metadata, the Windows icon resource,
  and the release documentation all describe the same `0.1.38` artifact.

### Fixed

- Reactivating an invalidated but already-rendered Session now retains its
  resolved projection while an open Run overtakes canonical history recovery.
  This prevents the newest query or answer from appearing twice, attaching to
  the previous turn, or moving within the transcript until Ctrl+R.
- Late Actor settlement after an exact same-owner Stop can now be reconciled
  before the captured executor result is applied, so a completed-looking
  answer does not leave its Session permanently stuck in `unknown`.

### Documentation

- Synchronized README files, the documentation hub, PRD/HLD, Feature List,
  capability ledger, known issues, usage guide, Chinese user manual, beginner
  guide, builtin-skill guide, release records, regression guide, and the
  in-app `kodax_manual` for Space `0.1.38` and KodaX `0.7.84`.

### Verification

- Local release checks, workspace tests, typecheck, lint, production smoke
  build, package smoke, and the GitHub main/tagged workflows are release
  gates for this version.

---

## [0.1.37] - 2026-08-06

### Changed

- **KodaX 0.7.83 Registry alignment** - Root/Desktop manifests, workspace
  packages, lockfile views, installed bytes, and the runtime compatibility
  gate now use one exact npm Registry package and integrity pin.
- **Multi-Session recovery** - Session hydration, history paging, live
  projection, and recovery now keep project, surface, Session, request, and
  Runtime identity aligned while Sessions are restored or switched.
- **Safe close and renderer surface** - Complete-exit recovery remains visible
  when Runtime shutdown cannot be proven, and the bootstrap document uses the
  semantic surface tokens used by the current UI.

### Fixed

- Prevented stale recovery snapshots or late Runtime events from hiding active
  work, moving output across Sessions, or resurrecting an invalid owner.
- Stabilized daemon shutdown and safe-close recovery after multi-Session work,
  including the Keep Open relaunch path.
- Updated compatibility tests for the published KodaX 0.7.83 package.

### Documentation

- Added the v0.1.37 feature design, release-readiness record, and Issue 175
  regression guide.
- Synchronized README files, the documentation hub, PRD/HLD, Feature List,
  capability ledger, known issues, usage guide, Chinese user manual, builtin
  skill guide, beginner guide, and in-app kodax_manual.

### Verification

- Full workspace tests, release checks, typecheck, lint, production smoke
  build, package smoke, and GitHub main/tagged workflows are release gates.

---

## [0.1.36] - 2026-08-05

### Changed

- Complete exit keeps its progress surface visible until the exact Coder daemon
  shutdown is authoritatively verified. Space now requires the SDK's
  `daemonShutdownVerification:1` fact and consumes its durable-outcome plus
  containment-boundary verifier instead of inferring success from a PID alone.

### Fixed

- A failed safe close no longer makes the window disappear and then reappear.
  If Runtime control has already been closed and recovery cannot be proven,
  choosing Keep Open performs a controlled relaunch instead of reopening a
  nonfunctional Coder admission path.

- **KodaX 0.7.82 Registry alignment** - Root/Desktop manifests, workspace
  packages, lockfile views, installed bytes, runtime capability reporting, and
  the release gate now use one exact npm Registry package and integrity pin.
- **Active Session admission** - Send, interrupt, after-turn, Session switch,
  draft restoration, and history revalidation now share a bounded admission
  boundary so transient topology changes cannot surface as generic handler
  failures or attach a new answer to an older query.
- **Live/history identity** - Accepted input keeps its exact `runId` and
  streamed `turnId`; snapshot watermarks, paging cursors, and canonical
  boundaries remain Session-scoped through reconnect and late reads.
- **Renderer recovery isolation** - Session hydration, sidebar activity, live
  transcript projection, and history paging reject stale events from another
  Session while preserving in-flight work.

### Fixed

- Prevented concurrent Session persistence and input admission from restoring
  a draft after a successful send or interrupt.
- Prevented stale Runtime snapshots and history pages from hiding activity,
  duplicating output, reordering turns, or moving content across Sessions.
- Updated the history-repair guard to the published KodaX 0.7.82 package.

### Documentation

- Added the v0.1.36 design and release-readiness record.
- Synchronized README files, the documentation hub, PRD/HLD, Feature List,
  capability ledger, known-issue baseline, user manual, and in-app
  `kodax_manual` with the v0.1.36 / KodaX 0.7.82 baseline.
- Kept F137/F139 scheduled for v0.1.42 and retained unresolved lifecycle and
  performance boundaries as explicit known issues.

### Verification

- Release checks, builtin-skill integrity, typecheck, lint, and the full local
  workspace test suite are required before tagging; GitHub `main` and tagged
  release workflow evidence belongs in the versioned readiness record.

---

## [0.1.35] - 2026-08-05

### Added

- **Learned Skill safety surface (F118)** - Task Dock and `/learn` now expose
  bounded Runtime-owned learned-Skill attention, detail, review, trust, reject,
  disable, and rollback actions. Each mutation is bound to the exact capability
  ID, revision, and fingerprint; event-cursor gaps recover from an authoritative
  snapshot, and `SPACE_DISABLE_LEARNING_MUTATIONS=1` retains a read-only view.
- **Explicit ASRT readiness and setup (F143)** - Settings → Runtime now shows
  doctor-confirmed `Ready`, `Setup required`, or `Unavailable` state together with the ASRT
  version, backend, bounded diagnostics, SDK guidance, and a refresh action. On Windows, setup is
  available only after an explicit in-app confirmation and may then show the one-time UAC prompt;
  setup is serialized, followed by a fresh doctor check, and never runs at startup or from an
  ordinary tool call. macOS/Linux remain guidance-only and Space never invokes a package manager.

### Changed

- **Official KodaX 0.7.80 Registry alignment** - Root and Desktop manifests,
  npm lockfile, installed package, and release gate use the published tarball
  (`sha512-4OuLcI6GcAO20yhsM9bCGMH7xBirLoAtqicDZqafpkSxmrwpYSrJhDItdMyKv00NKdti//1xhwNQgTjQUke20A==`),
  replacing the previous local candidate source.
- **Durable managed-Run contract** - Coder now requires
  `managedRunDurability:1` together with the existing daemon contracts. Space
  publishes the capability in its ledger, binds the precise admitted `runId` to
  each optimistic user row, and preserves Runtime `turnId` on streaming text,
  thinking, and tool events.
- **Auto LLM defaults follow the SDK** - Space no longer pins a retired timeout.
  With no explicit user setting, KodaX 0.7.80 owns the 45-second first attempt
  and 90-second retry; explicit timeout settings still win. The shared SDK/REPL
  deterministic permission analyzer improves ordinary read, search, directory,
  Git, and GET-only `web_fetch` classification.
- **Current self-documentation** - The `kodax_manual`, user manual, capability
  ledger, product docs, and release guides now describe learned-Skill control,
  explicit sandbox readiness, durable Run boundaries, and the 0.7.80 upstream
  limits without treating Worker-hosted `configuredA2A` as a Space Settings
  feature.

### Fixed

- **History/live ownership race** - Late Runtime admission, queued-input
  promotion, and streaming events now retain exact Run/Turn identity, so a
  history revalidation cannot attach a fresh answer to an older query or replace
  an active live projection beneath the user.
- **Release reproducibility** - Formal packages reject the old local tarball
  resolution and require the npm Registry integrity pin before packaging.

### Verification

- Release acceptance includes the exact dependency gate, strict SDK capability
  probe, focused Runtime/renderer regressions, workspace test suite, lint,
  typecheck, production build, package smoke, and GitHub CI for the release tag.

## [0.1.34] - 2026-07-30

### Theme

**Runtime safety, resilient integrations, visible lifecycle control, and truthful packaged
execution.**

### Added

- **Runtime integration health** - Settings and diagnostic export now expose bounded per-domain
  MCP/A2A/Extension source, revision, watcher, last-valid-reload, and diagnostic facts. Space
  follows daemon health changes without reconnecting Coder and automatically shows recovery after
  the named integration file is repaired.
- **Structured Auto and sandbox activity facts** - Auto guardrail v4 side queries project only
  bounded provider/model/stage/timing/size/retry/failure metadata. Active tools show `Sandboxed`,
  `Sandbox fallback`, or `No sandbox`; classifier prompt/response bodies and sandbox activity never
  become transcript content.
- **Space-scoped orphan recovery** - A daemon auto-started by Space negotiates
  `daemonOrphanExit:1` and receives a 30-second idle-orphan grace. Other clients cancel the reaper,
  active governed work drains to terminal state, and ordinary CLI-started persistent daemons keep
  their existing lifecycle.
- **Main-owned startup overlay** - Electron main owns the visible startup/shutdown boundary until
  the current renderer generation is ready. The duplicate renderer loading screen is removed, and
  recovery can restore the real application without a splash-to-shell flash.

### Changed

- **KodaX 0.7.78 Runtime safety baseline** - Root and Desktop install the exact npm Registry release
  (`sha512-D33K2cSFM6Xyi1x8Q2Bwjv6KEGzZIdIlqSN+Odt9MVWgoEb0TCARlaC98ds+M1S+jlhCay+8masnStzbxk6Itg==`).
  Formal builds require the same Registry bytes across both manifests, lock views, installed
  package, dependency closure, and package smoke.
- **Capability-based Runtime compatibility** - Live attachment is decided by negotiated contracts,
  not by a second semantic-version floor. Space requires the existing shared-session safety
  surface plus orphan exit, integration resilience, Skill learning-loop, and Auto guardrail v4;
  any missing required capability fails closed.
- **Auto v4 fallback semantics** - Manually or persistently selected Rules mode remains sticky.
  Classifier timeout, Provider error, or output-contract failure receives one immediate retry;
  exhaustion applies an Accept-edits-compatible fallback only to the current call while
  `engine=llm` remains unchanged.
- **Cross-platform complete-exit contract** - Windows complete exit, macOS `Cmd+Q`, Linux
  last-window exit, and tray-disabled fallback close Coder admission, drain admitted operations,
  inspect Space-local and daemon work, and perform a revision-fenced safe stop while a visible
  control surface remains available. The tray no longer offers “Quit Space, keep Runtime”.
- **Learned Skill roadmap** - F118 moves to `v0.1.35` as a minimum Runtime-owned learned-Skill
  attention/list/detail/review/trust/reject/disable/rollback surface. The unimplemented F137/F139
  native document and semantic UI lane moves intact to `v0.1.36`.
- **Current `kodax_manual` guidance** - The injected self manual now explains 0.7.78 integration
  health, Auto v4, sandbox/fallback meaning, cross-platform complete exit, orphan recovery, and
  legacy daemon cleanup while retaining every installed SDK mechanism topic.

### Fixed

- **Optional integration failures stay optional** - Invalid MCP/A2A/Extension updates retain
  KodaX's last-known-good state and return the exact bounded diagnostic. Poll failures retain the
  previous projection instead of degrading the core Runtime.
- **Transactional integration reloads** - Space validates and constructs MCP candidates before
  replacing cached managers. Invalid global or project documents leave the prior manager set live;
  Settings mutations report `applied`, `not-required`, or `failed`, and revision conflicts require
  reload-and-retry instead of overwriting newer data.
- **Packaged sandbox helper paths** - ASRT and its runtime dependency chain ship under physical
  `resources/node_modules` paths rather than inside `app.asar`, allowing Windows `srt-win.exe` and
  Linux seccomp helpers to spawn. Package smoke runs the public doctor and rejects
  `app.asar`/`ENOENT` helper diagnostics.
- **Complete-exit race and visibility gaps** - A full exit checks Partner, Workflow, permission,
  AskUser, queue, and External Agent work before irreversible teardown. Missing daemon state counts
  as stopped only after an independently verified unowned profile; blocker, timeout, malformed
  output, command failure, or late ownership restores/relaunches Space.
- **Restored interrupt history ordering** - Canonical positional replay keeps a completed interrupt
  response above the next user query after Session switching or restart instead of moving the
  previous answer below the new prompt.
- **Stale 0.7.77 CI assertions** - Runtime compatibility and release-gate tests now require exact
  KodaX 0.7.78, Auto guardrail v4, integration resilience, orphan exit, Skill learning-loop, and
  sandbox contracts instead of failing every build platform on obsolete version/permission
  expectations.

### Verification

- Workspace TypeScript and the complete `npm test` suite pass locally on Node 22.23.1, including
  21 release tests, 1,977 Desktop tests, and 287 IPC-schema tests.
- Release acceptance additionally requires lint, changed-file formatting, production
  renderer/main smoke, Windows/Linux E2E shards, the three-platform smoke-build matrix, and the
  exact evidence recorded in `docs/releases/v0.1.34-release-readiness.md`.
- Packaged macOS/Linux process-level complete-exit acceptance and the upstream asynchronous
  orphan-cleanup retry/verification gap remain explicit under Issue 133; this release does not
  overstate `daemonOrphanExit:1` as a proof of eventual process exit after every cleanup failure.

## [0.1.33] - 2026-07-28

### Added

- **Customer-selectable Coder Runtime mode (F141)** - Settings → Runtime exposes the recommended
  shared Daemon and an Embedded compatibility mode. Space performs an owner-safe transition only
  after active work drains, persists the versioned preference, and restarts automatically. Partner
  remains embedded-inline, and the legacy environment selector is only a one-time pre-v3 migration
  seed.
- **Conversation file actions (F142)** - Conversation paths retain their existing left-click
  behavior and expose the shared viewer/diff/@path/copy/reveal action menu on right-click.
- **Context composition diagnostics** - The Coder context popover now shows a privacy-safe six-part root-input breakdown for system prompt, tool schemas, combined Skills / MCP, messages, request input, and recent tool results. Only category counts cross Space IPC; no prompt, message, tool-input, or tool-output body is projected.
- **Cumulative Session token usage** - Added a separate bottom-bar indicator for Provider-reported usage across root and child Agents. On KodaX 0.7.77 it counts completed physical-request diagnostics once by request ID, including child, retry, fallback, repair, workflow-digest, and compaction-summary calls; older/mocked paths retain the iteration-summary fallback. Its popover leads with total input and distinguishes uncached input, cache-read input, output, optional cache-creation input, root/child call counts, and aggregate/latest cache-hit rates; `/cost` consumes the same cumulative source.
- **Stable prompt-cache routing visibility** - The latest root Provider diagnostic now carries KodaX's hash-only cache-affinity identity through Space IPC and reports when stable routing is active without exposing the key. Custom compatible Providers gain an explicit, default-off opt-in because strict gateways can reject unknown protocol fields.
- **Public Kimi K3 route** - Space consumes the KodaX 0.7.77 public `kimi/kimi-k3` catalog entry and its 1,048,576-token context while preserving the existing Kimi and Kimi Code defaults.
- **Canonical Agent Actor tree** - Runtime-backed Coder Sessions now expose bounded, revisioned native/constructed/Workflow/external Actor and Turn state through validated IPC. Task Dock and Agents surfaces use the canonical tree without leaking child transcript bodies into the root conversation.
- **Configurable main-window close behavior (F140)** - Preferences now offers ask every time, keep running in the tray, or request a safety-gated complete exit. The ask flow can remember a choice; complete exit still refuses to stop active/queued/pending Runtime work or a daemon retained by another client.

### Changed

- **KodaX 0.7.77 Registry alignment** - Root and Desktop manifests now require the exact npm-published 0.7.77 SDK. Space consumes its complete request-envelope/ephemeral-suffix/cache-affinity hashes, delegates interrupt-finalization admission to Runtime, and accepts the CLI bridge's normalized cached-read/cache-creation usage. The lockfile records the official Registry tarball and integrity.
- **Split KodaX integration configuration** - Space now treats `~/.kodax/config.json` as core configuration and consumes the SDK's independently versioned `integrations/mcp.json`, `integrations/extensions.json`, and Runtime-owned `integrations/a2a.json` contract. Global/project MCP discovery, `.mcpb` CRUD, Settings source reporting, and filesystem Extension discovery use public SDK readers; legacy root fields remain read-only migration fallbacks. Settings previews the SDK migration plan and can create missing MCP/Extension files without overwriting destinations or cleaning legacy fields.
- **SDK manual preservation** - The Space `kodax_manual` seeds the SDK-recommended underlying-capability topics instead of clearing all base topics. Same-id Space guidance dynamically composes the exact installed `MANUAL_REGISTRY` body, aliases, and sources, retaining valuable Provider/config/permission/tool/Skill/Extension/MCP/A2A/Session/compaction/SDK facts without copying them into a stale fork.
- **Effective context-window presentation** - The Context window meter and composition percentages now use the final automatic-compaction threshold as their denominator. Model maximum context and auto-compact threshold are presented as independent facts, remaining space is explicitly “until auto-compact,” and reserved response capacity is excluded from active input instead of being shown as compaction headroom.
- **Unified button interaction language** - All enabled application buttons now inherit the Token-usage control's soft semantic sweep, luminous edge, active feedback, and visible keyboard focus treatment. Primary, success, warning, reasoning, and dangerous actions retain distinct colors; portal-mounted dialogs are covered while Windows window controls, Monaco, xterm, disabled controls, and explicit opt-outs keep their own contracts.
- **Current-source toolchain baseline** - Development and CI now read Node 22.23.1 from `.nvmrc` with a Node 22.12 engine floor, `electron-builder` 26.15.3, `node-gyp` 12.2, and `windows-latest`. Windows PE icon/version resource editing uses the pinned pure-JavaScript `resedit` path instead of probing a cached `rcedit` executable.
- **Experimental-memory capability probing** - Space continues to fail fast on a missing or malformed `/experimental-memory` export, but it no longer treats one fixed upstream feature number as the capability identity. The exported contract and bounded policy-version shape are authoritative.
- **Shared Shell execution contract** - Terminal tabs and daemon-backed Coder command tools now resolve the same selected Shell and profile-derived PATH. Windows supports Auto, PowerShell 7, Windows PowerShell, and cmd without accepting arbitrary executables; macOS/Linux keep platform-safe login-shell behavior and sensitive environment variables remain outside the PTY projection.
- **Bounded dense-surface scrolling** - Task/Agent panels use capped scroll containers with explicit edge affordances and stable active-state emphasis, preserving responsive layout without letting long Runtime trees expand the whole sidebar.

### Fixed

- **Safe Runtime-mode switching** - One shared admission gate now covers Runtime-touching Session,
  Slash, Workflow, External Agent, MCP, and Settings operations. Active ManagedSessions,
  running/paused Workflows, non-terminal External Agent tasks, pending permission/AskUser
  interactions, queued Coder prompts, daemon work, and other clients block an unsafe owner change.
  Startup reconciles the persisted mode with owner policy before Runtime connection and fails
  closed on an active or unreadable inline owner.
- **Registry-only packaged SDK** - Packaged builds detect KodaX development staging, replace it with
  the exact lockfile Registry package before electron-builder, and reject unpublished SDK code or
  an incomplete transitive dependency tree such as the observed missing `get-tsconfig`.
- **Packaged dependency and startup verification** - Packaging requires exact agreement across
  root/desktop manifests, both lock views, Registry source/integrity, and the installed SDK. Every
  build verifies all public KodaX facades, ancestor-resolved transitive dependencies, unpacked
  native SQLite loading, and a true Windows packaged application boot.
- **Visible image attachments** - Sent and restored image attachments are visible again as bounded
  thumbnails, including queued and forked Session recovery without exposing native paths.
- **Unambiguous context state** - The context indicator distinguishes the model limit, effective
  compaction threshold, active input pressure, and latest compaction outcome instead of presenting
  one ambiguous percentage.
- **Causally idempotent daemon live reconciliation** - Runtime live-snapshot reads are pure. Daemon transcript events carry their Runtime/run cursor, and each Session pauses delivery across a bounded snapshot request. Held lifecycle, tool, and delta events drain in original order before cumulative reconciliation; per-draft cursor watermarks reject only covered content. Active tools restore causally, stale running cards clear from the authoritative set, unchanged profile refreshes no longer masquerade as connection transitions, and transcript hot-path events no longer rebuild the whole Runtime profile per token. This removes repeated Coder output across local and hosted Providers while retaining reload, reconnect, focus, revision-gap, and terminal recovery.
- **Custom Provider and Runtime catalog convergence** - Space and KodaX-config custom Provider mutations now reconcile transactionally with the shared daemon catalog, preserve Runtime/CLI-only metadata, support explicit context-window configuration, roll back on partial failure, and keep the selected Provider/model valid across startup, update, rename, and removal.
- **MCP and Extension split-file adoption** - User/project MCP reads no longer interpret `config.json` locally, `.mcpb` errors point at the canonical integration file, Settings reports dedicated/legacy/default sources, provides a validated SDK-backed migration action, and managed Extension paths participate in opt-in SDK discovery with entrypoint deduplication.
- **Packaged main-process SDK loading** - `kodax_manual` inheritance now builds from the dynamically loaded ESM-only `/coding` export instead of leaving a CommonJS `require()` in the Electron main bundle, preventing `ERR_PACKAGE_PATH_NOT_EXPORTED` during desktop startup.
- **Daemon-backed Space builtin discovery** - Composer discovery merges installer-owned `frontend-slides` and `huashu-design` with the Runtime daemon catalog by name, preferring the Space entry on collisions without duplicate slash rows and retaining both failure fallbacks.
- **File-reveal failure truthfulness** - `shell.revealPath` now distinguishes an allowed path that is missing, a path outside registered project/KodaX/Space roots, and an OS reveal failure. The renderer shows a dedicated authorization-scope message without widening the filesystem allowlist or adding an arbitrary-path existence oracle.
- **Native SQLite ABI verification** - The Node/Electron `better-sqlite3` probe now catches load failures explicitly and exits nonzero, preventing Electron versions that report an uncaught `-e` exception with status 0 from being mistaken for a compatible native binding or producing a broken package.
- **Cross-Provider token breakdown clarity** - Session usage now leads with total input and labels Provider-reported subsets as uncached, cache-read, and cache-creation input. It explicitly warns that tokenizer and cache-field conventions differ, so a Qwen Anthropic-compatible cold-cache response cannot make a 25k input request look like a six-token request.
- **Context composition snapshot semantics** - The popover now calls `pendingInput` "request input", identifies the breakdown as the latest root-model request snapshot, and keeps six categories visible at zero, with Skills and MCP combined. Completed messages and tool results no longer appear to have been replaced by a still-pending queue.
- **Exact history/live reconciliation** - Durable history and live Runtime events now fold by canonical Turn identity while preserving Runtime-only lifecycle, tool, Artifact, Todo, context and notice events. Restored compaction notices deduplicate, assistant/tool-leading history keeps structural anchors, and reconnect/replay cannot duplicate a delivered user prompt or child output.
- **Session resume and mutation races** - Resume, delete, dispose and persisted-session cache invalidation are single-flight and generation-fenced. A stale asynchronous load cannot repopulate pre-mutation state, and authoritative Runtime running/terminal projections clear stale pending-send or legacy activity indicators.
- **Clipboard image persistence** - Pasted images separate bounded source bytes from the normalized persisted result, validate safe Session ownership without eagerly resuming Provider state, and retain the canonical normalized media type/path across Session recovery.
- **Native desktop test stability** - Desktop tests remain serialized around native SQLite/PTY lifecycle, PTY tests explicitly select the lightweight platform shell where rapid PowerShell ConPTY teardown would otherwise introduce an unrelated helper race, and isolated E2E project seeding now waits for the main-process recent-project mutation before persisting the selected workspace.
- **Calendar-safe Workflow E2E** - Workflow completion receipts accept every supported relative-time unit, including months, so the release gate does not fail when a fixed fixture crosses a calendar-month boundary.

## [0.1.32] - 2026-07-25

### Added

- **F121 released-action daemon adaptation** - Completed the v0.1.31 Coder action inventory and explicit v0.1.32 owner classification. Shared daemon routes now cover session live/history/mutations, settings convergence, queue, AskUser, revisioned permission grants, Workflow observation/control, Learning Center commands, bounded Skill/slash catalogs, MCP tool discovery/reload, and Runtime-configured External Agent Actor/Turns; remaining Space product responsibilities stay explicit host-provider routes.
- **F122 Project Source Library and incremental ingestion** - Added a durable project-scoped source catalog with stable logical identities and immutable versions, backed-up v1-to-v2 migration, file and directory ingestion, bounded PDF/DOCX/PPTX/XLSX structured extraction, per-project FTS5 indexing, explicit Available/Selected/Used state, refresh/retry/rename recovery, cancellation safety, and storage-budget enforcement.
- **F123 stable evidence citations** - Added content-bound citation IDs, immutable evidence snapshots, durable citation and trace metadata independent of the rebuildable index, truthful page/slide/sheet/paragraph/line locators, current/stale/missing access decisions, and an accessible evidence-detail surface that never redirects an old citation to mutable content.
- **F124 Partner Context Broker** - Added Partner-only automatic grounded recall over permitted project material and accepted project knowledge with `project-grounded`, `selected-only`, and `general` scopes, exact selected/used/version traces, bounded evidence packs, prompt-injection delimiters, conflict and unavailable-retrieval notices, and independent rollback gates without routing Partner through the Coder daemon.
- **Runtime-issued exact permission grants** - Coder permission prompts now surface `Allow always` only when KodaX supplies a safe concrete grant suggestion. Space preserves the opaque suggestion ID, presents only a redacted label, and never expands it into a broad shell, tool, or session rule.
- **Reliable attachment projection** - The visible transcript keeps file links while Coder receives Electron-validated native absolute paths; pasted-image artifacts now carry the final normalized media type so mixed clipboard and picker images remain valid multimodal input.
- **F135 vetted Space builtin skills** - Ships `frontend-slides` and `huashu-design` as automatically registered builtin skills outside `app.asar`, with reproducible upstream revisions, approved license hashes, reviewable Space patches, exact per-file integrity locks, and package-smoke enforcement. Space's ordered Huashu adaptation removes default promotional watermark/signature markup and instructions while preserving the upstream MIT license and authorship; the locally installed `pdf`, `pptx`, `xlsx`, and `docx` skills remain excluded because their current license does not permit redistribution.
- **F136 controllable Windows background Runtime host** - Adds a notification-area owner that survives after the last Space window is destroyed, reports bounded Runtime/task/other-client state, reopens a fresh window, closes only the UI, quits Space while preserving Runtime, or requests a safety-gated complete exit.
- **Background Session attention projection** - Adds accessible waiting indicators, project-level waiting counts, and sidebar prioritization so permission or AskUser requests from background Sessions remain discoverable without consuming or misrouting their durable queue entries.

### Changed

- **KodaX SDK 0.7.76 baseline** - Updated both root and Desktop workspaces to exact `@kodax-ai/kodax@0.7.76`. The dependency resolves to the npm-published package with official Registry integrity and no developer-machine `file:` path.
- **Shared Coder contract baseline** - Requires KodaX 0.7.76, Runtime Auto LLM guardrail v3, `permission:grant-admin`, unified Actor/Turn, Learning Center, interrupt input, context compaction v3, transcript paging/search, and the released daemon capability surface; missing contracts fail closed rather than selecting a hidden inline Coder owner.
- **Truthful split ownership** - Updated capability reporting, manuals, and the application `kodax_manual` self-description for the 0.7.76 boundary: Runtime owns the consumed Coder services and exact grant candidates, while Partner, MCP process/log management, Workflow library/start/admin, Space Reference Agent execution, and product artifacts remain Space host-provider responsibilities.
- **Kimi Code direct K3 routing** - Consumes the KodaX 0.7.76 provider catalog where `kimi-code` defaults to the direct `k3-256k` wire model, K3 reasoning defaults to `high`, the `k3` 1M route remains selectable, and both K2.7 Code subscription routes remain available.
- **Explicit Auto LLM session settings** - Space now uses KodaX's typed `resolveAutoModeSettings()` resolver for engine, classifier model, timeout, and `speculativeWindowMs`; it projects missing values into revisioned Runtime settings, preserves another trusted client's explicit value, and exposes bounded timing/terminal-phase diagnostics.
- **Official KodaX 0.7.76 Registry synchronization** - Reinstalled the npm-published package, pinned its official Registry URL, SRI (`sha512-SgMNwa5S…kWzN0lw==`), and tarball SHA256 (`F247511A…0E299021`), and retained the Coder daemon contract at `contextCompaction:3`, `transcriptPaging:1`, `transcriptSearch:1`, interrupt input v1, Actor control v1, and Auto LLM guardrail v3. All 133 published files match the Registry tarball.
- **Auditable builtin-skill checkout** - Builtin sources now pin exact Git commits and force canonical LF checkout bytes, so Windows `core.autocrlf` cannot generate a lock that fails on clean Linux/macOS CI.
- **Agent mailbox and exact-history capability reporting** - Added a distinct `runtime.transcript.search` Space capability and updated the user/developer manuals, capability ledger, release design, and injected `kodax_manual` topics. Model `wait_agent` is documented as mailbox control; Space/SDK progress remains event telemetry and does not imply an Actor capability-version bump.
- **Non-empty CLI auto-resume contract** - Verified the public `findMostRecentResumableSession()` REPL export: it scans a bounded 1000-session window, skips empty ACP placeholders, and returns no candidate when every session is empty. Space keeps its own explicit project/session picker and does not create a second Session owner.
- **Deterministic Space Auto selector** - The desktop selector now displays `Auto[LLM]` or `Auto[RULES]` immediately, accepts rapid consecutive changes without dropping them behind a busy gate, and converges to the last user action while retaining Runtime-owned sticky rules fallback.
- **Session-scoped human interaction presentation** - Permission and AskUser queues stay globally durable, but only the active Session's request is shown as a modal. The current Session and background Sessions awaiting input are prioritized before the sidebar cap; Settings also remains available from both navigation and Files mode.
- **Explicit close and exit semantics** - On Windows, the title-bar close destroys BrowserWindow/renderer resources while the tray keeps the lightweight Electron main host and daemon client visible. Complete exit disconnects Space before asking Runtime to stop and never force-stops active/queued/pending work or a daemon retained by another client.

### Fixed

- **Native-free Partner PDF text Workers** - Partner source PDF extraction now uses pdfjs's non-rendering parser path instead of eagerly loading the unused `@napi-rs/canvas` N-API module in every short-lived Worker. Text, page locators, parser limits, and Worker isolation remain unchanged, while Windows full-test jobs no longer risk a native `0xC0000005` during Canvas module unload.
- **Project HTML File Viewer first-input readiness** - Project previews now capture trusted input inside the preview document until authored classic and module scripts finish initialization, bind the reported state to the exact preview URL, and replace the iframe when the document changes. A visible control can no longer consume its first click before its handler exists, inherit readiness from the preceding document, or lose that click to a lagging cross-process iframe hit-test update; release E2E treats retries as investigation evidence rather than hiding the race.
- **Interactive Artifact first-input readiness** - Interactive HTML frames now capture trusted input until their authored document finishes parsing, then remove the in-document gate before reporting readiness; ready state and iframe lifetime remain bound to the exact Artifact version. Slow runners can no longer lose the first click between control parsing and handler installation, unlock a new version with a stale message, or race a parent-side `pointer-events` transition; the Electron journey uses the same explicit readiness contract without arbitrary sleeps.
- **Paint-committed preview readiness** - Interactive Artifacts and Project HTML previews now retain the trusted-input gate through two child paint frames and publish renderer readiness only after two parent paint frames. Windows out-of-process frames can no longer expose `data-ready=true` before their interactive hit-test surface is committed, and pending readiness from a replaced document is cancelled.
- **Single-click Task Dock opening on narrow windows** - The manual right-sidebar toggle now checks the real viewport before selecting its width mode. On a 1024-pixel Windows runner the first click opens a balanced dock instead of choosing the default width and being hidden immediately by responsive layout.
- **Clean-build Windows tray icon** - Runtime icon generation is now a prerequisite of the shared Electron main build, covering clean development, smoke, E2E, and release builds. A fresh checkout can no longer disable the Windows background tray because ignored generated icon files were absent.
- **Windows extraction Worker teardown** - A successful PDF or Office extraction now lets its Worker exit naturally before the caller settles, with a bounded termination fallback for a stuck Worker. This removes a Windows native-module teardown race that could crash the unit-test process with `0xC0000005` after every assertion had passed.
- **Cross-platform Runtime identity verification** - Ubuntu Electron E2E now runs inside an ephemeral D-Bus Secret Service with a real gnome-keyring, so the suite exercises the same fail-closed OS-keychain boundary as production instead of silently running without the shared Coder Runtime. External-agent status also preserves a bounded Runtime diagnostic, and the A2A regression requires successful capability negotiation before inspecting Settings.
- **Auto permission semantics** - Auto[rules] now allows modeled edits inside the workspace without a confirmation dialog while outside/protected/unmodelled effects remain fail-closed. Auto[LLM] rejects a missing classifier model locally without a Provider request, AskUser prompt, denial/circuit-breaker mutation, or downgrade to rules.
- **Published dependency integrity** - The 0.7.76 lock entry matches the official npm Registry package and contains no sibling-checkout path; clean Registry-only installation is reproducible.
- **Daemon child isolation and admission recovery** - The published launcher filters test-runner imports/loaders from daemon child `execArgv`; normal Space shutdown no longer aborts an accepted daemon run during admission, and transient unhealthy-owner startup windows now reconnect with bounded backoff.
- **Stale Runtime behavior after upgrade** - Space rejects daemon identities older than 0.7.76 with an actionable restart diagnostic. `/auto-denials` reports the effective Runtime version, classifier model, timeout, speculative window, and bounded classifier timing facts.
- **Multi-client settings race** - Auto LLM convergence retries bounded revision conflicts against a fresh Runtime snapshot and cannot overwrite another trusted client's classifier configuration or speculative window.
- **No-session file review and attachment MIME mismatch** - Project files now use the file-viewer path without synthetic Artifact/session fields, while image persistence returns the canonical media type rather than a stale clipboard MIME label.
- **KodaX 0.7.76 Runtime behavior** - The final artifact retains idle-yield user-prompt transcript reporting, crash-recoverable root completion delivery, resident Goal lifecycle contracts, root/child live projection isolation, audited Windows non-interactive child-process hiding, and corrected Sidecar optional-follow-up/budget terminal semantics.
- **Compaction checkpoint and PowerShell boundary closure** - The latest artifact reuses the exact producer checkpoint bytes, including recovery guidance, so the compaction entry, first-kept pointer, and post-compact attachments remain on one active lineage while legacy suffix-free checkpoints still resume. Auto[rules] now escalates PowerShell bracket wildcards on path parameters while preserving exact bracket-bearing filenames supplied through `-LiteralPath` or `-PSPath`.
- **Final 0.7.74 release-review closures** - Continue-most-recent now restores the complete saved interactive state; imperative manual compaction reconciles exact flat Session history into lineage before creating its island; and a failed durable interrupt-delivery event keeps the input queued, rethrows persistence failure, and emits bounded content-free diagnostics.
- **Transcript and clipboard correctness** - Restored assistant/tool-leading history now uses a non-rendered structural anchor instead of fabricating an empty user bubble, and clipboard ingestion prefers the canonical file list so one image cannot enter through duplicate browser representations.
- **UI continuity and accessibility** - Files mode retains the shared Settings footer; full filenames remain available to assistive technology; network preview status tooltips reflect the current state; and temporarily hidden Partner Sources preserve their mounted state.
- **Windows 10/11 live-window taskbar identity** - Main and standalone Artifact windows use an explicit runtime `icon.ico` plus window-level AppID/relaunch details. Portable relaunch metadata now points to the persistent outer executable instead of its disposable `%TEMP%` extraction, and an exact stale KodaX Start Menu shortcut is repaired without touching valid or unrelated user shortcuts. Package smoke verifies the runtime file plus Setup, Portable, and unpacked application PE resources.
- **Other-instance indicator truthfulness** - The sidebar now labels SDK-discovered CLI or other Space processes as `Other KodaX instances`, explains their ownership, and refuses to route unknown peer IDs into empty orphan conversations; locally known Sessions remain openable.
- **E2E daemon teardown race** - Isolated Electron fixtures now repeat ownership-validated daemon cleanup after the app closes, catching a replacement PID created by an in-flight Runtime reconnect and preventing successful suites from ending with a worker teardown timeout.
- **Isolated-test Runtime credential leak** - E2E and packaged boot fixtures now delete only the OS-keychain Runtime client credential named by their own allowlisted temporary profile before removing that profile. Failed launches use the same bounded cleanup path, packaged boot failures report the Runtime initialization reason, and repeated test runs no longer exhaust Windows Credential Manager or strand test daemons.
- **Same-version stale daemon recovery** - A resident daemon with the expected SemVer but missing a required capability is no longer retried forever. Space may retire it and reconnect only after Runtime inspection proves there is no active/queued/pending work and no other attached client.
- **Invisible resident process after window close** - Closing Space on Windows now leaves a visible tray control surface rather than an unexplained background owner; tray initialization failure falls back to ordinary quit-on-close behavior.
- **Managed-task finalization interrupt loss** - Space closes interrupt admission when the authoritative managed-task phase reaches `verifying` or `completed`, returning `interrupt_window_closed` before Runtime can accept an input after the last root queue-drain boundary.
- **Persistent AskUser questions** - User questions no longer inherit a countdown or auto-dismiss timeout; they remain pending until the user answers, explicitly dismisses, or the owning Run terminates.
- **Composer history boundaries** - Up/Down history navigation now takes over only at the absolute collapsed-caret boundary, preserving native multiline and soft-wrapped textarea movement.
- **Historical failed-input placement** - Terminal failed interrupt bubbles are merged at their failure timestamp while live pending/accepted queue overlays remain at the active transcript tail.
- **Complete untracked-directory review** - The right-side Changes tree now expands wholly untracked directories into their individual files instead of counting and displaying the directory as one opaque row; Unicode-safe paths and the 200-file truncation guard remain intact.
- **Windows query console flashes** - KodaX 0.7.76 retains Runtime Worker non-interactive child-process hiding and packaged-host query-path auditing while preserving explicit editor, terminal, and PTY interaction.

### Verification

- The installed-package compatibility probe runs against the npm Registry package and requires KodaX 0.7.76, `runtimeAutoModeGuardrail: 3`, `permission:grant-admin`, interrupt input, Actor control v1, compaction v3, transcript paging/search, typed Auto LLM resolution, exact concrete-grant reuse, workspace-edit auto-allow, and prompt-free missing-model rejection.
- The process-distinct shared-daemon probe starts its settings-event delivery deadline only after its peer has confirmed the mutation, so slow runner startup cannot be misreported as an SDK event failure while a genuinely missing event still fails within a bounded interval.
- Focused Runtime, Sidecar, Windows child-process, permission, attachment, clipboard, schema, Kimi provider-catalog, and queue regressions cover the 0.7.76 contracts alongside the F122-F124 source/index/citation/recall suite.
- Builtin-skill verification rejects license drift, symlinks, unsafe source content, stale patches, broken or escaping local Markdown links, case-insensitive forbidden promotional text, non-Git release locks, and any packaged file-set or byte mismatch. Huashu is regenerated through three ordered reviewed patches (no-watermark baseline, builtin portability, and removal of remaining promotional signatures); branded demo finales are neutralized to `YOUR BRAND`, and the current snapshot contains exactly 260 Space builtin files plus the 8 restored SDK builtin Markdown files.
- Focused tray/daemon-control unit coverage verifies bounded status projection, packaged CLI resolution, fail-closed stop parsing, blocker preservation, and stale-daemon recovery; Electron E2E verifies that close destroys the renderer, the tray reopens a functional window, and final shutdown does not leak the fixture.
- Runtime credential cleanup coverage rejects production paths and non-Runtime accounts; a focused three-app Electron run leaves both the Runtime credential count and isolated-daemon count unchanged.
- Release verification requires workspace type checks, lint, full tests, production renderer/main smoke build, dependency deduplication, packaging, and packaged Electron boot before the `v0.1.32` tag is created.

## [0.1.32-hotfix.0] - 2026-07-17

### Theme

**Emergency multimodal follow-up reliability hotfix for Ark Coding models.**

### Fixed

- **Ark Coding image preflight** - Upgraded to exact `@kodax-ai/kodax@0.7.72-hotfix.0`, which recognizes image input for `doubao-seed-2.0-code`, `doubao-seed-2.0-pro`, `kimi-k2.7-code`, `kimi-k2.6`, and `minimax-m3` instead of rejecting supported routes as text-only.
- **Attachment/send race** - Composer send paths now synchronously wait for every clipboard, picker, drag-and-drop, and folder attachment operation to finish. Pressing Enter immediately after adding an image can no longer send the text before the image artifact has been persisted.
- **SDK compatibility gate** - Updated the published Runtime Worker/external-agent probe to require the exact emergency SDK version.

### Changed

- **Prerelease classification** - SemVer tags with a prerelease suffix, including `v0.1.32-hotfix.0`, are automatically published as GitHub prereleases so the later stable `v0.1.32` remains distinct.

### Verification

- All five Ark Coding routes report image input as supported and pass SDK image-artifact preflight after a clean `npm ci`.
- Attachment gate tests (6/6), the complete `npm test` suite, TypeScript, targeted ESLint/Prettier, and the production `build:smoke` gate pass.

## [0.1.31] - 2026-07-12

### Theme

**Runtime contract alignment, platform trust, semantic control, and exact KodaX 0.7.68 governed-memory integration, while Space keeps explicit ownership of product-specific bridges.**

### Added

- **Runtime Host Adapter (F116)** - Added a Space-owned adapter over `@kodax-ai/kodax/runtime` with process-singleton initialization, capability/ownership diagnostics, stable Runtime run IDs, abort/dispose handling, and restart-only legacy rollback selection.
- **Runtime-backed session operations** - Transcript, compact, fork, and rewind now use the public Runtime facade while preserving Space titles, list/resume filtering, notices, cleanup, sidecars, and renderer IPC contracts.
- **Runtime diagnostics** - `space.version` now reports Runtime identity, selected host mode, isolation, capability state, and explicit Space-bridge ownership without exposing raw Runtime objects or sensitive configuration.
- **Release documentation** - Added the documentation hub, contribution guide, illustrated Chinese user manual, F116 implementation plan, and a dedicated human acceptance guide covering Runtime, Partner, permissions, Workflow, rollback, failure, profile isolation, and shutdown.
- **Packaged `app://space` origin (F055)** - Packaged main and artifact windows now load immutable renderer assets through an exact privileged application origin with canonical path, MIME, symlink/alias, navigation, and CSP guards.
- **Structured diagnostics (F069)** - Added bounded rotating JSONL main-process logs, recursive secret/content/path redaction, safe renderer envelopes, direct Runtime/Workflow/updater/control events, and an explicit Settings ZIP export with reviewed categories and no remote upload.
- **Natural-language Space control (F120)** - Added governed `space_control_inspect` / `space_control_apply` SDK tools for eight desired-state actions, a complete control classification inventory, primary-renderer execution/readback, short-lived argument-bound preconditions, renderer-reload protection, and idempotent receipts.
- **KodaX 0.7.68 Memory Agent contract** - Root and desktop workspaces now resolve the exact published npm package. Startup verifies `/experimental-memory`, `createMemoryAgent`, `createMemoryControlPlane`, and policy `f260-v0.7.68.2`; `space.version` and diagnostic export expose a truthful partial capability without inferring it from the version string.

### Changed

- **Managed-run ownership** - New Coder and Partner turns start through Runtime `runs.start()` in embedded inline mode. Existing Space callbacks remain the single renderer event projection and continue to bind Partner profiles/tools, permissions, AskUser, artifacts, extensions, queues, and terminal normalization.
- **Explicit compatibility bridges** - Workflow lifecycle remains on `WorkflowController`; MCP process/log ownership remains on Space `McpManager`; External Agent durable registration/task/event storage remains on `ExternalAgentGateway`; Skills remain on the current public Skill bridge. Worker and daemon Runtime modes remain unavailable for live Space sessions.
- **Profile-scoped Runtime journal** - Runtime receives the selected Space/KodaX sessions directory and writes run/event journal data below `<profile-root>/.kodax/runtime`, following `KODAX_HOME`, `KODAX_PROFILE_DIR`, and onboarding-test isolation.
- **Project session summary loading** - Sidebar project/surface windows now share one bounded global summary-index snapshot, cache completed and empty reads with watcher-driven invalidation, coalesce duplicate requests, and retain a precise fallback when the global bound is saturated.
- **SDK tool context preservation** - Space now retains SDK `toolCallId` and `taskSurface` (`cli`/`repl`/`plan`) while keeping Coder/Partner attribution separately bound to the authoritative session.
- **Shared semantic executors** - Deterministic theme, language, Surface, Settings, sidebar/Task Dock, layout preset, and reasoning-default entry points share owner functions with F120 instead of maintaining model-only mutation paths.
- **Governed-memory lifecycle adaptation** - Top-level managed runs let KodaX own silent scoped recall, read-only `memory_recall`, Outcome Digests, and bounded review over the existing F228 plane. Space attaches metadata-only review/notice/outcome/receipt diagnostics and deliberately leaves the full F117 Episodes, Activity, correction, forget, and purge UX gated.

### Fixed

- **Runtime transcript freshness** - Runtime-backed transcript caches are invalidated after compact, fork, and rewind mutations so follow-up reads cannot project stale history.
- **Compact and terminal normalization** - Compact failures return one bounded Space error result, and Runtime completion/failure/cancellation produces exactly one renderer terminal event.
- **Workflow ownership regression** - Reverted an over-eager Runtime Workflow migration that lost Space stop reasons, immediate cancellation projection, durable restart merge, origin metadata, and result/artifact bridges.
- **Concurrent run race** - Same-session concurrent starts reserve ownership before asynchronous Runtime setup, preventing two accepted runs from bypassing the single-active-run invariant.
- **Project session scope fidelity** - Project-scoped summaries that omit workspace/git-root metadata retain the validated requested project instead of being grouped under the filesystem root.

### Documentation

- **Current capability truth** - README files, user/developer manuals, application `kodax_manual` topics, PRD, HLD, capability ledger, Feature List, known issues, feature design, and acceptance guidance now consistently describe the Runtime-native slice and Space-owned bridges.
- **Memory self-knowledge** - `kodax_manual` and release documentation explain the 0.7.68 Memory Agent ownership, silent low-authority recall, read-only deliberate query, F228 governance path, current diagnostics, and the remaining F117 boundary.
- **User-oriented guidance** - Added Mermaid flows, an interface map, first-task walkthrough, Coder/Partner/Quick Ask selection, permissions, session lineage, Task Dock/popouts, data locations, security boundaries, and troubleshooting.

### Security

- **No mid-run fallback or replay** - Runtime failures never silently replay a prompt on the legacy path, preventing duplicate tool or file side effects. The temporary rollback is selected only before process startup through `KODAX_SPACE_RUNTIME_HOST=legacy` and requires an application restart.
- **Fail-closed ownership** - Renderer inputs cannot select Runtime endpoints, callback factories, profile directories, credential brokers, or isolation modes. Unsupported Worker/daemon and Runtime-owned bridge claims remain unavailable rather than inferred from the SDK version.
- **Test profile isolation** - Automated coverage verifies Runtime data follows explicit homes/profiles and that onboarding tests override inherited user homes, preventing CI/E2E writes to the real user profile.
- **Semantic control fail-closed policy** - Missing tool IDs, stale/expired preconditions, project/session/surface mismatches, renderer reloads, auxiliary senders, conflicting retries, Plan-disallowed actions, malformed arguments, and timeouts cannot silently mutate or replay application state.
- **Diagnostic privacy boundary** - Prompts, tool/document content, credentials, authorization material, secret-like URLs, environment secrets, and private path prefixes are redacted before every file/export sink; renderer diagnostics cannot choose paths or arbitrary keys.
- **Memory diagnostics privacy** - Memory lifecycle logs record only categorical state and bounded counts; objectives, summaries, proposal IDs, evidence refs, and remembered bodies never enter ordinary diagnostics.

### Verification

- Exact KodaX 0.7.68 dependency/export/Runtime probes, 4 release-script tests, 245 IPC schema tests, 1417 passing Desktop tests (1 platform-permission skip), TypeScript, ESLint, production build, Windows Setup/Portable packaging, asar/package smoke, and packaged `app://space` boot all pass.
- Playwright Electron passes 58/58 in one clean serial run. The package smoke executes the 0.7.68 Runtime and constructed-handler Workers from `app.asar` and verifies the required `sdk-experimental-memory.js` entry.

## [0.1.30] - 2026-07-12

### Theme

**Partner workspace-first working-agent foundation plus KodaX 0.7.67 external-agent orchestration: one policy-filtered catalog, executor plane, durable task ledger, and shared Worker/Workflow dispatch path.**

### Added

- **External Agent Gateway foundation (F115)** - Added a Space-owned persistent host for KodaX's protocol-neutral `AgentExecutorPlane`, with redacted registration IPC, live dispatchability projection, durable task/event storage, main-process policy/credential/artifact boundaries, and shutdown-safe lifecycle.
- **Reference Executor management** - Runtime Settings can create, edit, enable/disable, remove, preflight, and conformance-test Reference Agent registrations. Cards expose only redacted descriptors, live dispatchability, skills, effects, and opaque IDs.
- **Workflow Agent target selection** - Workflow Launcher can select a live policy-filtered Reference Agent as the default target for ordinary child spawns, performs revision-aware preflight immediately before start, and preserves targets explicitly authored in Workflow source.
- **External tasks in Task Dock** - External child tasks now have a dedicated lifecycle surface with independent task/cancel states, output and safe artifact/usage summaries, event timeline, input-required continuation, cancellation, and unknown-state reconciliation.
- **Bilingual product UI** - All Reference Agent management, Workflow routing, lifecycle and intervention copy is available in English and Simplified Chinese, with keyboard-accessible controls and bounded long identifiers.
- **Worker and Workflow bridge** - Existing live sessions and explicit Workflow launches receive the same `agentExecutorPlane` binding. KodaX Workers can discover agents through `list_dispatchable_agents` and route opaque `agent_id` values through `dispatch_child_task`, `task_output`, and `task_stop` without Space maintaining a second task state machine.

### Changed

- **KodaX 0.7.67 SDK catch-up** - Root and desktop workspaces resolve the exact published `@kodax-ai/kodax@0.7.67` tarball. The compatibility gate now proves both the Worker hard-dispose contract and the external-agent Runtime catalog/start/wait round trip.
- **Cost-disciplined orchestration** - Space consumes KodaX 0.7.67's focused review/workflow routing, structured handoff, model-tier intent, and route telemetry through the existing SDK execution paths.

### Fixed

- **Reference continuation persistence** - Added a Reference-only reconcile after `sendInput` so a slow durable store cannot retain the intermediate `working` snapshot when the 0.7.67 conformance executor completes in the event-pump handoff microtask. Real protocol adapters keep their native event semantics.
- **Product acceptance coverage** - Added Electron journeys for management, localization, Workflow selection, input-required continuation, cancellation, audit visibility, and responsive Task Dock presets; the complete 58-test Electron E2E suite passes.
- **External-task audit pagination** - Cursor advancement now follows only the bounded page returned to the renderer, and Task Dock follows subsequent pages without skipping long-task audit events.
- **Catalog identity, window authority, and session scope** - Reference edits require an existing host-issued registration, external-agent administration is restricted to the primary application window, task starts derive project/session attribution from the main-owned KodaX session, and every task read/intervention verifies the stored parent session.
- **Task Dock race and polling control** - Session changes now clear external-task state immediately, late responses are rejected by captured-session checks, and non-overlapping polling slows for terminal or background views instead of issuing fixed full snapshots every 1.5 seconds.
- **Project Session loading feedback** - Project/session scopes now distinguish loading, loaded, and failed states, land independent project results without waiting for the slowest request, reject stale surface responses, and show bilingual skeleton/retry UI only while no restored rows are available.
- **Project Session refresh performance** - Sidebar scopes now share one bounded global summary-index snapshot instead of rescanning the full JSONL tree once per project, cache empty Coder/Partner results with watcher-driven invalidation, coalesce duplicate reads, and avoid duplicate per-session runtime sidecar work.
- **Responsive Task Dock width presets** - Default width now follows a bounded 30% comfort ratio, explicit half mode remains a true center/dock split, and max mode turns Task Dock into the full remaining workspace while keeping the hidden conversation mounted so its scroll state survives restoration.
- **Workflow routing audit** - Default-target wrappers preserve the SDK Workflow API receiver, and preflight's resolved configuration revision is snapshotted for dispatch and host metadata even when callers omit an expected revision.
- **Version-safe package smoke** - Packaged Runtime probes now derive Space and KodaX versions from root metadata instead of rejecting every version after 0.1.30 / 0.7.66.

### Documentation

- **Current capability alignment** - README files, user/usage manuals, machine-readable `kodax_manual` topics, PRD/HLD baseline notes, capability ledger, feature ledger, known issues, and F115 acceptance guidance now consistently describe 0.1.30 as the KodaX 0.7.67 Partner/Reference Agent release line.

### Security

- **Fail-closed protocol rollout** - A2A, MCP Tasks, and governed HTTP remain explicitly false in Space capability status because 0.7.67 ships only the neutral plane and Reference Executor. No renderer API receives executor config, credential references, secrets, or mutable SDK plane handles.
- **Durable local boundary** - External-agent registrations, tasks, and events use bounded, atomic files under `~/.kodax/space/external-agent-plane`; unsafe aliases, oversized store entries, remote artifacts, and credential resolution are denied by default in the Reference tranche.
- **Renderer capability boundary** - Artifact and auxiliary windows cannot call external-agent administration/task IPC, and task IDs alone are insufficient to read or mutate work outside the main-selected session.

### Partner workspace-first foundation

**Partner working-agent foundation: mode-first task entry, workspace-first delivery, controlled writes, durable knowledge, and bounded coding boosts; initially validated on KodaX 0.7.66 and shipped on 0.7.67.**

This release re-enables Partner around one composer-first mental model. The user chooses a broad work mode, provides the task and sources, and lets Partner infer the detailed capability playbook and deliverable shape. Outputs are no longer limited to a small format list: Partner has a writable run workspace, an indexed delivery browser, checkpointed project writes, strict review fallback, and small isolated helper scripts when coding materially improves knowledge work.

#### Added

- **Mode-first Partner workbench (F095)** - Added document processing, financial services, data analysis and visualization, deep research, product management, slides, design, and email editing modes. Task routes, source use, tools, and output shape are inferred from the selected mode plus the composer request; Advanced remains an override surface.
- **Workspace-first Partner delivery (F114)** - Added per-session writable run-output roots, arbitrary bounded file delivery, a durable delivery registry, known-format rich preview, and metadata/reveal/copy-path handling for unknown formats.
- **Checkpointed and reviewed writes (F113/F114)** - Added hash-guarded file checkpoints, diff previews, rollback, and reviewed proposals for strict or sensitive project-file changes. Concurrent user edits fail closed instead of being overwritten.
- **Office/PDF baseline writers (F109)** - Added deterministic DOCX, XLSX, PPTX, and Unicode PDF generation as convenient structured output paths, without making those formats the Partner ceiling.
- **Partner Sources and Knowledge Base (F070-F074)** - Sources can be staged before the first Partner session and attached on send. The project-scoped KB adds CJK-aware lexical search, source references, configurable policies, lint/freshness diagnostics, and persisted manual maintenance reports.
- **Bounded coding boost** - Partner can write task-local JavaScript helpers in its output workspace and execute them through a one-shot Worker plus capability-free VM. Helper inputs, logs, writes, time, memory, and payloads are bounded; shell, package managers, dynamic import, environment access, subagents, and unrestricted filesystem access are absent.
- **Local policy and audit (F098)** - Added Space-owned policy guards, redacted audit records/export, and a compact local Policy & Audit surface for Partner source, artifact, delivery, proposal, and workspace actions.

#### Changed

- **KodaX Runtime foundation** - The initial Partner tranche validated the 0.7.66 `/runtime` export and Worker sidecars; the final 0.1.30 package supersedes that dependency with exact KodaX 0.7.67 and extends the compatibility gate through the external-agent Runtime round trip.
- **Runtime adoption boundary** - Space validates `embedded + worker`, `requirements.hardDispose`, protocol metadata, and session-service parity, but does not migrate live 0.1.30 sessions or Partner helpers to the shared daemon. The daemon DTO boundary rejects process-local callbacks, and the SDK does not yet expose a general per-invocation execution service that directly replaces `run_partner_helper`.
- **Unified Partner composer** - Removed the separate top-level start-task interaction. Sending from the normal composer creates/resumes the Partner session and attaches any staged sources, keeping task start and follow-up conversation in one place.
- **Output selection is open by default** - The normal path is a run workspace. Office/PDF creation and reviewed workspace text are convenience/strict modes, not fixed output requirements.

#### Fixed

- **Partner write and source hardening** - Closed path traversal, symlink/hard-link alias, race, encoding, hashing, and corrupt-store edge cases across source extraction, delivery writes, checkpoints, proposals, and durable stores.
- **Office/source reliability** - Isolated PDF and Office parsing from Electron main, added ZIP expansion guards and document limits, fixed Unicode PDF output, and moved DOCX/XLSX/PPTX preview parsing into disposable bounded workers.
- **Node 20 extraction-worker compatibility** - Source-mode document extraction now boots through the programmatic tsx importer, avoiding Node 20's `.ts` Worker entrypoint resolution failure while packaged builds continue to launch the compiled sidecar directly.
- **Release and updater integrity** - Normalized installer asset names to `KodaX-Space-*`, added the ZIP payload required by the macOS updater for x64 and arm64, merged both architecture manifests without silent overwrite, and made release staging reject metadata URLs that do not resolve to an identically named asset.
- **Queue and session continuity** - Fixed active queue watchers consuming Partner follow-ups, kept session/runtime metadata coherent through rollback and deletion, and restored a usable composer after Partner session removal.
- **Partner discoverability honesty** - Suppressed unavailable executable Skills from Partner while preserving Coder discovery, and added in-app preview from the Outputs delivery browser.
- **Composer local attachments** - "Add files or photos" now supports unrestricted multi-select instead of opening the project-directory picker. PNG/JPEG/WebP use the sandboxed image-artifact path, while documents, other image formats, archives, and unknown extensions remain selectable file references. "Add folder" now attaches a directory reference instead of silently switching the current workspace.
- **Session history visibility** - ACP protocol sessions are excluded before Space applies its recent-history limit. The 200-row window is now independent per project and Coder/Partner surface, so one busy project or surface cannot make another appear empty. Cursor-capable SDK builds are consumed page by page, while KodaX 0.7.66 retains a bounded compatibility read; the project session picker loads and searches the complete bounded project history on demand. Existing JSONL records, including the SDK `_unknown` compatibility bucket, remain untouched.
- **Test data isolation** - `KODAX_TEST_ONBOARDING` now redirects the KodaX SDK home as well as Space and Electron data, preventing Electron E2E runs from reading or writing the real `~/.kodax/sessions` tree.

#### Security

- **Isolated Partner helpers** - Each helper runs in a disposable Worker with hard wall-clock termination and V8 resource limits. A capability-free VM receives only cloned input and a serialized file snapshot; the parent independently validates and applies the write journal.
- **Fail-closed file mutation** - Sensitive names/extensions, paths outside allowed roots, alias escapes, oversized content, stale hashes, and conflicting rollback targets are rejected. Durable state uses atomic writes and preserves corrupt originals for diagnosis.
- **KodaX Runtime capability verification** - A compatibility gate proves the published 0.7.67 Worker Runtime satisfies hard-dispose, rejects inline downgrade, and completes the Reference external-agent round trip, while packaged smoke prevents missing Runtime/constructed-handler sidecars.

## [0.1.29] - 2026-07-08

### Theme

**Workspace Environment Hub + Task Dock + Floating Surface Host, with Memory Governance, scoped Markdown agents, KAI-FCL licensing, and KodaX 0.7.63 baseline alignment.**

This release ships the F103 shell redesign: a Codex-inspired Environment Hub for project/location/branch/source routing, a right-side Task Dock for run/plan/agents/workflow/changes/sources/artifacts/context detail, and a Floating Surface Host for popouts and blocking modals. It also brings the Memory Governance surface over the SDK memory control plane, enables scoped Markdown agents, refreshes the manual, and aligns release metadata to `0.1.29`.

### Added

- **Workspace Environment Hub and Task Dock (F103)** - Added the compact Environment Hub for Changes, Local, Branch, Commit/Push, Sources, Task Dock, and Context routing. The right sidebar now acts as a Task Dock with Run, Plan, Agents, Workflow, Changes, Sources, Artifacts, and Context sections.
- **Floating Surface Host** - Popouts and blocking modals now share surface policy for z-index, backdrop, Escape handling, focus trap/restore, and topmost-surface behavior.
- **Memory Governance Surface (F088)** - Added a Coder-only Memory popout, `memory.*` IPC schema/service, and upgraded `/memory` slash commands over KodaX 0.7.62's `MemoryControlPlane`. Users can review pending memory proposals, approve with preview fingerprints, reject proposals, inspect approved refs, run curator reports, and test deterministic memory packs while Partner KB remains separate.
- **KodaX 0.7.62 `ask_user` custom input** - Space now supports the SDK's default-on custom input option for select questions. The ask-user modal can render an "Other" answer, collect free text, and return `{ kind: 'customInput', value }` through IPC back to the SDK, including multi-select answers.
- **Scoped Markdown agents** - Markdown agent discovery/runtime paths are wired through the SDK 0.7.63 runtime so Space can activate scoped project agents without exposing them as global state.

### Changed

- **KodaX 0.7.63 SDK catch-up** - Root and desktop workspaces resolve `@kodax-ai/kodax` `0.7.63`, while Memory Governance continues to consume the 0.7.62 controller surface introduced upstream.
- **Right sidebar opens only when useful** - The Task Dock no longer restores stale open state on startup; Environment Hub routes and task-relevant signals focus the appropriate section when needed.
- **Run projection performance** - The pinned summary and Task Dock Run section share one cached run projection so high-frequency task status updates do not repeat expensive agent/status grouping.
- **Environment Hub interaction honesty** - Commit/Push now opens an explanatory menu and clearly marks commit/push actions as not yet wired, while still offering a direct route to review changes.
- **Project license switched to KAI-FCL** - Current and future official KodaX-AI distributions for KodaX Space 0.1.27 and later use the source-available KodaX-AI Fair Core License (`KAI-FCL`) or accompanying customer terms when distributed with that notice. Historical tags, source archives, installers, or other copies already distributed with Apache-2.0 notices remain under Apache-2.0 for those specific copies; dependency license metadata is unchanged.
- **Manual refresh** - The Chinese user manual and release planning docs now describe the Environment Hub, Task Dock, Memory Governance, and current 0.1.29 behavior.

### Fixed

- **Task Dock review closeout** - Fixed stale right-sidebar preference handling, misleading Sources counts, duplicate Run projection work, and the old subagent compact view that surfaced worker rounds instead of semantic agent status.
- **Read-only file previews** - Opening project files in the Artifact surface now uses a transient preview payload instead of persisting visited files into the generated-artifact list.
- **Toolbar regression coverage** - Added E2E coverage for opening the Review popout from the Activity views toolbar, while keeping the layout-position test focused on popout geometry.
- **Workflow and React 19 type compatibility** - Workflow renderer files now import the React 19 JSX types and include renderer `.d.ts` files in the desktop TypeScript project.

## [0.1.28] - 2026-07-06

### Theme

**React 19 upgrade + KodaX 0.7.61 SDK catch-up — with a packaged-build Terminal fix (node-pty) and bash-output-compression rendering, plus a full documentation refresh.**

This release upgrades the renderer to React 19, catches up to KodaX SDK `0.7.61`, surfaces the SDK's new bash-output compression in the tool cards, and fixes the built-in Terminal in packaged installers. Documentation was refreshed across the per-version feature docs, `FEATURE_LIST`, and a new Chinese user manual.

### Changed

- **React 19** - The desktop renderer and `@kodax-space/space-ui-kit` now run on React `19.2.7` / react-dom `19.2.7` (up from 18.3), with `@types/react` / `@types/react-dom` on 19.x and the UI-kit's React peer range widened to `^18.0.0 || ^19.0.0`. A small ambient `JSX`-namespace shim (`apps/desktop/renderer/src/types/react-jsx-compat.d.ts`) preserves the pre-19 global `JSX.Element` types the renderer relies on, so the upgrade is type-transparent to existing components.
- **KodaX 0.7.61 SDK catch-up** - Root and desktop workspaces resolve `@kodax-ai/kodax` `0.7.61`.
- **Smaller installer** - `.pdb` native debug symbols are excluded from the packaged bundle.

### Added

- **Bash output compression surfaced in tool cards** - When KodaX (`0.7.61`) compresses a bash tool's output, the tool card now shows a "compressed" marker with the filter(s) that applied, and — when the full raw output was saved to disk — a clickable link to open it. The recovery-hint boilerplate is stripped from the displayed result so the card stays clean.
- **Chinese user manual** - A new `docs/USER_MANUAL.zh-CN.md`, alongside a refreshed pass over the per-version feature docs and `docs/FEATURE_LIST.md`.

### Fixed

- **Built-in Terminal works in packaged installers** - `node-pty` and its conpty/winpty helper binaries are now shipped under `resources/node_modules/node-pty` on Node's runtime module path, instead of being left to electron-builder's native rebuild (which skips this workspace-only dependency and left the packaged Terminal unable to spawn a shell). `scripts/smoke-pack.mjs` now asserts the node-pty prebuilds are present in the built installer so this can't silently regress.

## [0.1.27] - 2026-07-05

### Theme

**KodaX 0.7.57 → 0.7.60 SDK catch-up — workflow engine + Workflow Harness GUI, license-gated repo-intelligence, sandboxed interactive HTML artifacts, multi-select `ask_user`, and a focus/confirm-dialog fix — plus portable-build and release hardening. (The Partner surface ships but is disabled behind a flag until its deliverable chain lands.)**

This release consumes the KodaX `0.7.57` through `0.7.60` SDK surfaces. It lands the workflow-engine wiring with a hard Coder-only spawn fence, restores workflow result notices in-place from the SDK transcript, gates repo-intelligence behind license activation (closing a `/workflow` bypass), and fixes the portable build so workflows are visible. The Partner three-column workspace is built as a capability-composed surface on the shared runtime (per [ADR-007](docs/ADR/ADR-007-partner-surface-model.md)) but is disabled (`PARTNER_ENABLED=false`) until complete. Reviewed by code-reviewer + security-reviewer before tagging; all HIGH findings were fixed.

### Added

- **Partner Sources** - Attach workspace files/directories to a Partner session; the agent reads them through a read-only `partner_source_read` tool that re-validates the Partner surface and matching `projectRoot` from the trusted run context on every read. New `partner.sources.*` IPC channels validate paths (control-char rejection, project containment via `resolveInsideProject` + `assertAllowed`).
- **Partner Knowledge Base** - A local, per-project persistent knowledge store (`partner-kb`) with dedicated tools, scoped by canonicalized `projectRoot` and persisted atomically to Space's data dir.
- **Partner agent profile** - Partner runs bind a distinct identity + tool-visibility policy via the SDK `agentProfile` surface (KodaX FEATURE_247); `run_workflow`/subagent-spawning tools are excluded from the Partner tool schema.
- **Multi-select `ask_user`** - The ask-user modal supports single- and multi-select questions with `min_selections` / `max_selections` bounds and an optional (`min_selections: 0`) mode (KodaX FEATURE_222), with schema-level consistency validation.
- **Interactive HTML artifacts** - A new `interactive-html` artifact kind renders in a sandboxed iframe (`allow-scripts` without `allow-same-origin`, `no-referrer`) behind an injected `default-src 'none'` CSP. External scripts are HTTPS-only and require SRI; the permission schema is enforced both at the renderer→main IPC boundary and inside the `create_artifact` tool handler.
- **Custom provider reasoning effort** - The custom-provider credential form can declare a reasoning-effort default, round-tripped through the provider config without dropping it on edit.

### Changed

- **KodaX 0.7.60 SDK catch-up** - Root and desktop workspace dependencies now resolve `@kodax-ai/kodax` `0.7.60`. Space maps its existing five effort choices to the SDK's canonical `effort` field at the real-session and workflow boundaries, and reads the KodaX config `effort` default before falling back to legacy `reasoningCeiling` / `reasoningMode`. Workflow host policy forwards `tokenBudget` unconditionally (0 = unlimited, treated as unbounded by 0.7.59+, no longer clamped to a 1-token run).
- **Workflow host limits** - The workflow policy section now exposes only runtime caps (max agents / concurrency / token budget, clamped to KodaX ceilings). Host-side natural-language workflow auto-start was removed in 0.7.58 — that decision now happens inside AMAW — and the Partner surface is fenced out of every workflow-spawn path (`assertCoderSurface` at the controller `start`/`create`/`rerun` methods, the `/workflow` slash command, and the trusted server-resolved surface at the IPC layer).
- **White-label manual topics** - Space Manual topics can be white-labeled per the KodaX `0.7.58` manual surface (FEATURE_221).
- **Built-in repo-intelligence diagnostics** - `/repointel status` uses the KodaX built-in repo-intelligence inspection API for worker/cache/mode diagnostics, and `/repointel warm` triggers the SDK's best-effort prewarm path for the current project.
- **Transcript artifacts derived incrementally** - Transient (transcript-only) artifacts are now maintained in a per-session store table updated on `create_artifact` results, instead of re-scanning the full event log on every streamed token in the always-mounted right sidebar (fixes an O(n²) hot path; matches the existing derived-table pattern).
- **Partner surface temporarily disabled** - The `[Partner]` surface tab is greyed out (`PARTNER_ENABLED=false`) until its end-to-end deliverable chain is complete; the underlying Partner code (profile, sources, knowledge base) ships but is not user-reachable this release. Re-enabling is a single flag flip.
- **Repo-intelligence gated behind license** - Repointel (`/repointel` status/warm and background repo indexing) now activates only under a valid license, aligning the feature with entitlement policy.
- **Workflow token-budget policy** - The per-run token budget defaults to `0` (unlimited) and only an explicit user cap is bounded, now to a `100,000,000` ceiling (was 200k); max agents (64) and max concurrency (16) ceilings are unchanged.

### Fixed

- **Confirmation dialogs no longer trap keyboard focus** - Native `window.confirm` steals the renderer's keyboard focus under Electron's `sandbox: true` and never returns it, leaving the composer unusable after confirming. All confirmation prompts (custom-provider delete, workflow run/saved-workflow delete, workflow preflight, project context-menu actions) now use the in-app `ConfirmDialog`, which returns focus to the composer on close. The dialog also renders above every other overlay (raised above the Settings modal) so confirmations triggered from within a modal stay visible and clickable.
- **Partner Sources / Knowledge Base i18n** - The Partner Sources panel and workspace toggles are now fully bilingual (en / zh-CN) instead of English-only.
- **Repo-intelligence trace compatibility** - `session.event` accepts the built-in repo-intelligence modes (`off` / `light` / `full`) while preserving older Repointel mode values for historical events.
- **Workflow transcript ordering & dedup** - Workflow notices keep chronological position (session messages carry real per-message timestamps again), live run progress (agent spawned / phase started) is no longer duplicated into the transcript (it stays in the right-sidebar live ticker), per-agent summaries dedupe to exactly one keyed notice per agent, and phase grouping is corrected. AMAW runs are restored after an app restart.
- **Workflow result notices restore in-place** - On reopen, a workflow run's result/failure notice is restored from the SDK transcript's `<task-completed>` synthetic message at its real position, instead of being re-merged from a side-store by wall-clock time — which mis-ordered or pinned notices to the top after SDK compaction flattens transcript timestamps.
- **Portable build shows workflows** - The portable executable no longer forks Space's data directory away from `~/.kodax` (the old `PORTABLE_EXECUTABLE_DIR` redirect left workflow state in an empty folder next to the exe while the SDK still read the real home, so sessions looked fine but workflows were empty). A new `KODAX_PROFILE_DIR` override keeps Space data and the SDK's sessions dir in sync.
- **GLM-5.2 context window** - KodaX `0.7.59` fixed the `resolveModelCapabilities` default-model bug (GLM-5.2 on coding-plan providers now reports its real 1M window); Space's runtime cascade already resolved this correctly and remains the source of truth.
- **e2e stabilization** - The language-switch spec asserts on the still-present "Workflow host" section (the autostart control was removed upstream); notifications-surface hover/geometry checks are hardened; provider-delete specs drive the in-app `ConfirmDialog`; workflow-events / token-budget expectations track the new behavior; and Partner-surface specs are skipped while `PARTNER_ENABLED=false`. Mock-turn-dependent specs remain skipped on Windows CI only (they stall under CI load), with Linux CI + local retaining coverage.

### Security

- **Partner workflow spawn fence (verified)** - Confirmed the Partner surface cannot spawn workflows/subagents: the controller-level `assertCoderSurface` gate, the `/workflow` slash guard, the server-side (non-renderer-forgeable) session surface at the IPC layer, and the Partner tool-visibility policy all enforce it, backed by a dedicated test.
- **Interactive HTML sandbox** - Scripted artifacts execute only in an opaque-origin sandboxed iframe (no `allow-same-origin`) under a strict injected CSP with HTTPS-only, SRI-pinned external scripts, so a hostile artifact cannot reach the host renderer, Node, or Electron APIs.
- **Repo-intelligence license gate (closed `/workflow` bypass)** - Repo-intelligence is a licensed capability; previously only the chat-turn path was gated, so the Workflow Harness (`/workflow`, Workflow Panel IPC, generate/revise/module launches — which build their own runtime context) gave unlicensed users full repo-intel on every workflow sub-agent. The controller launch path is now gated fail-closed, and all license checks (`real-session`, `version`, `ipc/repointel`, `slash/builtin`) fail closed on a license-subsystem I/O error rather than rejecting the handler or hanging the turn.

## [0.1.26] - 2026-06-27

### Theme

**Release hardening — Electron security pin + reproducible installs, with composer drag/drop completion, an optional sprite mascot, and desktop responsiveness/i18n polish.**

This release closes out the F107 SDK catch-up / F108 composer-file-reference batch and focuses on release readiness: Electron is pinned to a CVE-clean version while preserving the existing Linux compatibility floor (Debian 10 / glibc 2.28, which keeps 麒麟/Kylin V10 enterprise targets supported), installs are made reproducible (`npm ci` + exact-pinned native dependencies), and a round of UI/navigation/artifact hardening lands.

### Added

- **Sprite mascot mode** - The composer mascot now has a three-way mode (`legacy` / `sprite` / `off`, persisted) with a new pixel-sheet sprite renderer (see [ADR-008](docs/ADR/ADR-008-mascot-soft-rig-animation.md)). The previous on/off toggle is preserved as a backward-compatible view of the new mode.
- **Native clipboard image fallback** - Pasting an image with no usable text payload now persists the bitmap through the main-process clipboard sandbox and attaches it as an image artifact, reusing the OC-31 image path. Non-image `Files` paste interception is intentionally not added.

### Changed

- **Electron pinned to 42.5.0** - The desktop runtime is pinned to an exact, currently-supported Electron version. This keeps the documented Linux runtime floor at Debian 10 / glibc 2.28 (verified by Electron's own platform-support matrix across 33/40/42), so Kylin V10 (麒麟, glibc 2.28) and other enterprise Linux targets continue to run, while clearing the security advisories below. The esbuild main-process target stays aligned with the bundled Node runtime (`node24`).
- **Reproducible installs** - CI and release prefer `npm ci` (lockfile-exact, with an `npm install` fallback for resilience), a repo-level `.npmrc` enforces `save-exact=true`, `better-sqlite3` is exact-pinned (`12.11.1`) for native-ABI stability, and the lockfile is regenerated under the CI npm major so `npm ci` stays in sync across platforms. `scripts/pack.mjs` uses `npm ci` for the published-SDK swap and asserts that `package.json` / `package-lock.json` are not mutated during packaging.
- **Desktop responsiveness & i18n polish** - Shell, session picker, theme toggle, and bottom-bar layout adapt better to narrow widths, with added/aligned zh/en strings.
- **Smaller installers** - Trimmed the packaged bundle without changing behavior: `better-sqlite3` now ships only its runtime binding plus JS API (dropping ~44 MB of MSVC build residue — intermediate `obj`/`pdb`/`lib`, the sqlite amalgamation, and test artifacts; only `build/Release/better_sqlite3.node` is loaded at runtime), and only the `en-US` / `zh-CN` Electron locales are bundled instead of all ~55. The Windows installer drops from ~133 MB to ~118 MB, with comparable reductions on macOS and Linux. (This is the part of the 0.1.25 → 0.1.26 size jump that was avoidable; the rest is the Electron 33 → 42 security upgrade.)

### Fixed

- **Navigation guard exact-match** - Trusted main-process `data:` URLs (the boot splash page) are now matched against an exact allow-list instead of a `startsWith` prefix, removing a class of prefix-appended-payload bypass. Covered by a new `navigation-guards` test.
- **Artifact cross-session isolation** - The artifact store now rejects reusing an artifact id that belongs to a different session, preventing one session from appending versions to another session's artifact.
- **Media SDK cache invalidation** - A failed dynamic import of `@kodax-ai/kodax/media` no longer poisons the cache permanently; the next clipboard image operation retries the import.
- **Long session operations no longer time out** - `/delete`, `/fork`, and `/rewind` run without the composer IPC timeout so an in-app confirmation can take as long as needed without a spurious timeout failure.
- **Runtime diagnostics Escape close**, **shortcut-hint behavior**, and **right-sidebar popout e2e stability** are corrected.

### Security

- **Electron CVE pin (18 HIGH advisories cleared)** - Pinning Electron to `42.5.0` removes a set of known Chromium/Electron security advisories (use-after-free in permission/PowerMonitor/offscreen callbacks, renderer command-line-switch injection, HTTP response-header injection in custom protocol/`webRequest`, `clipboard.readImage` crash on malformed data, named `window.open` scope, ASAR integrity bypass, and more). `npm audit` reports 0 vulnerabilities. The advisory fix floor is Electron `39.8.5`; `42.5.0` was chosen as the currently-supported, already-shipped (v0.1.25) baseline, and it does not raise the Linux glibc floor.
- **Navigation guard tightening** - As above, the trusted `data:` URL check is now exact-match.
- **Artifact ownership guard** - As above, cross-session artifact id reuse is rejected.

## [0.1.25] - 2026-06-25

### Theme

**KodaX 0.7.56 SDK catch-up — image artifact source provenance and Kimi K2.7 Code coverage.**

This release resolves `@kodax-ai/kodax` `^0.7.56` and threads the new image-artifact source provenance through the composer and managed-session send path, refreshes Kimi K2.7 Code context-window coverage, and records the public SDK media helpers as Space-owned follow-up work.

### Changed

- **KodaX 0.7.56 SDK catch-up** - Root and desktop workspace dependencies now resolve `@kodax-ai/kodax` `^0.7.56`. Image artifacts carry source provenance (`clipboard` for pasted images, `drag-drop` for dropped images) through `inputArtifacts` instead of a hardcoded `user-inline` label, with the legacy default preserved for callers that omit it. Kimi K2.7 Code (256k) is added to the context-window fallback table, and the new public SDK media helpers are recorded as planned Space-owned follow-up for native clipboard fallback, GIF direct-path handling, file artifacts, and capability preflight.

### Security

- **File-picker source reserved, not yet wired** - The `file-picker` artifact source value is reserved in the schema but has no emitter; a documented guard requires any future file-picker flow to copy picked paths into the main-owned clipboard sandbox before send, so the existing path-traversal protection cannot be bypassed.

## [0.1.24] - 2026-06-24

### Theme

**Offline customer entitlement MVP, plus streaming-scroll, session-isolation, and queued-prompt fixes.**

This release adds an offline, signed license entitlement system for managed customer deployments (no telephone-home, no prompt for community/education/research/personal use), unlocks the transcript scroll during streaming, hardens session isolation across project switches, and clarifies the queued-prompt lifecycle in the composer.

### Added

- **Offline customer timebox entitlement (F105)** - Offline signed entitlement import/verification (Ed25519, build-embedded issuer key), managed-required mode driven by signed package policy, customer trial/timebox support with `issuedAt`/`expiresAt`, and license status surfaced in Settings / About / Diagnostics. Community, education, research, and personal use are never prompted for a license.

### Changed

- **KodaX 0.7.55 SDK catch-up** - Root and desktop workspace dependencies now resolve `@kodax-ai/kodax` `^0.7.55`. This upstream release is a concurrency-safety hardening patch for same-directory sessions: per-session scratch isolation, owner-scoped managed-task checkpoints, per-process extension-store temp writes, and stricter runtime tool gating. Space already passes stable session ids into `runManagedTask`, so no additional host API wiring is required for the baseline integration.

### Fixed

- **Streaming transcript scroll unlock** - During active streaming the transcript no longer feels locked to the bottom: a wheel/keyboard/touch scroll-up now disengages auto-follow immediately (bypassing the programmatic-scroll guard that streaming kept refreshing), and auto-follow re-engages only when the user returns to the bottom or clicks Jump to bottom.
- **Session isolation on project switch** - Switching projects unconditionally clears the current session and validates both surface and project before restoring one, so a session from a previous project can no longer leak into a newly opened project, even under rapid switching.
- **Queued prompt lifecycle UI** - The composer's queued-prompt add / cancel / promote states stay consistent between main and renderer, with no orphaned queued bubbles after history reloads or session errors.

### Security

- **License signature verification hardening** - Entitlement verification is Ed25519-only; the algorithm is derived from the pinned public key, never from the envelope, and the post-failure SHA-256 fallback was removed to eliminate an algorithm-confusion footgun. Verification is fail-closed on every error path.
- **Clock-rollback floor** - The clock-rollback guard now also enforces a stateless floor from the signed `issuedAt`, so a rolled-back system clock degrades the entitlement even if the user-writable rollback baseline (`state.json`) is deleted.

## [0.1.23] - 2026-06-24

### Theme

**Durable runtime preferences, KodaX 0.7.54 SDK catch-up, and composer file references — with a green CI baseline restored.**

This release makes the Plan / Accept edits / Auto selector a durable Space preference, brings Space in line with KodaX SDK 0.7.54, adds drag-and-drop file references to the composer, and folds in the review/hardening pass. CI (typecheck + unit + cross-platform e2e) is green again after a long red stretch.

### Added

- **Runtime defaults and mode persistence (F106)** - Plan / Accept edits / Auto and the Auto engine now persist as Space-owned runtime defaults; resumed sessions prefer a per-session runtime sidecar, then Space defaults, then a read-only `~/.kodax/config.json` fallback, then safe built-ins. A main-process resolver owns precedence and exposes value sources for diagnostics.
- **KodaX 0.7.54 SDK catch-up (F107)** - Dependency + GLM 5.2/4.7 refresh, learning inbox and ledger slash commands (`/learn pending|ledger|diff|approve|reject`, `/skill|workflow|memory pending`), session recovery preview (`/recover candidate|prompt|seed`), opt-in SDK extension discovery/runtime (`/extensions sdk [load]`), a Space extensions manual topic, and completed-turn learning lifecycle wiring.
- **Composer dropped file references (F108)** - Dropping files into the composer inserts safe `@relative/path` (in-project) or `file://` (external) references with removable chips; PNG/JPEG/WEBP also attach as inline image artifacts.

### Fixed

- **Mode selector responsiveness** - The bottom mode selector no longer holds its busy lock across the global-default persistence IPC, so rapid Shift+Tab cycling through Plan / Accept edits / Auto stays responsive.
- **Session runtime sidecar safety** - Per-session sidecar writes are serialized per session with unique temp files, reject colon session ids (Windows ADS), and preserve still-valid runtime fields when one field is invalid.
- **SDK extension runtime disposal** - Extension runtimes dedupe disposal via a per-runtime guard, avoiding double-dispose races on invalidation.
- **MCPB storage migration** - The legacy `~/.kodax-space` → KodaX-home migration copies to a temp dir and atomically renames into place, re-validating the destination stays inside the extract base.
- **Provider key rename hygiene** - Renaming a custom provider moves its key transactionally with rollback, and provider error messages no longer echo caller-supplied ids.
- **Session scope guards** - Sends and slash commands assert the expected project/surface so a stale renderer cannot drive a session in the wrong project after a switch.
- **Composer dropped-image dedup** - Dropped images no longer produce both a `file://` reference and an inline image artifact for the same file.
- **Continuous integration** - Restored a fully green CI baseline (typecheck + unit tests + Windows/Linux e2e).

## [0.1.22] - 2026-06-22

### Theme

**Provider trust-path patch: internal custom providers, per-session follow-up queue, and release hygiene.**

This patch keeps the v0.1.20/v0.1.21 baseline intact while fixing the custom-provider regression for trusted internal gateways, closing the cross-session follow-up queue risk found during review, and aligning release metadata for the next patch build.

### Fixed

- **Trusted internal custom providers** - The custom-provider form can explicitly skip URL safety checks for trusted internal HTTP/IP gateways, while the default path still enforces HTTPS and dangerous-scheme guards.
- **Config-provider compatibility** - Custom providers loaded directly from KodaX config keep the trusted path so existing internal provider entries continue to run as they did before the stricter UI validation.
- **Per-session follow-up queue** - User follow-up prompts no longer enter the SDK main-thread queue; Space stores them in a session-owned queue and starts the next prompt only after the same session's current turn settles.
- **Resume model/provider pairing** - Resumed sessions only reuse a configured model when it belongs to the selected provider, avoiding stale provider/model combinations.
- **Title sanitization source hygiene** - Escaped the control-character ranges used by title sanitization so the source file no longer contains an embedded NUL byte.
- **Ask-user bridge coverage** - SDK `ask_user_question`, select, and input prompts are wired through the Space IPC modal path.
- **MCP manager lifecycle races** - Hardened init, reload, and dispose paths against overlapping lifecycle operations.
- **Playwright single-instance isolation** - E2E launches now scope Electron `userData` to the `KODAX_TEST_ONBOARDING` sandbox before acquiring the single-instance lock, so Settings interaction tests can launch reliably beside an existing app or another test process.
- **Streaming spinner caret cleanup** - Removed the v0.1.16 streaming caret from the conversation tail so the Thinking spinner no longer shows a blinking cursor on the next line.
- **Streaming spinner frame stability** - Replaced the React timer-driven text spinner with a CSS comet spinner so streaming rerenders no longer throttle animation frames.
- **Diff popout loading path** - Diff opens with path-aware loading UI and races cached tool diffs with git file diffs so the first paint is no longer a long blank state.
- **Artifact transcript surfacing** - `create_artifact` results are promoted out of collapsed command clusters into a standalone clickable Artifact callout with right-panel focus and separate-window open actions.

### Changed

- **Version alignment** - Root, desktop, IPC schema, UI kit, lockfile, docs, and `space.version` capability contract are aligned to `0.1.22` / `space-v0.1.22`.
- **View menu appearance shortcuts** - The app View menu now exposes localized Theme (`Light` / `Dark` / `System`) and Visual Quality (`Minimal` / `Balanced` / `Full`) choices alongside the language switch.
- **Right sidebar expansion** - The right sidebar width toggle now balances against the current workspace width, so Artifact focus and review flows open into a readable panel without crowding the main transcript.
- **Build verification path** - `npm run typecheck` now builds workspace packages first so generated package artifacts are available before TypeScript checks run.
- **macOS packaging script** - macOS release builds pass explicit `--x64 --arm64` architecture flags.
- **Patch-lane planning** - `v0.1.22` is consumed by this provider/queue patch; `v0.1.23` and `v0.1.25` remain patch lanes, and `v0.1.24` remains the customer timebox entitlement MVP lane.

### Verified

- `npm run typecheck`
- `$env:SKIP_PTY_TESTS='1'; npm test`
- `npm run build:smoke`
- `npx playwright test tests/e2e/settings-modal-interactions.spec.ts`

## [0.1.21] - 2026-06-22

### Theme

**Patch lane release: workflow transcript recovery, release artifact resilience, and patch-lane reset.**

This patch release keeps the v0.1.20 feature baseline intact while fixing the highest-risk post-release issues found in workflow transcript recovery, Settings e2e stability, packaged keychain inclusion, and Windows release artifact fallbacks. It also formally opens the v0.1.21 patch lane and keeps planned feature work deferred to v0.1.26+.

### Fixed

- **Workflow transcript restore notices** - Restored completed workflow child summaries and final reports into the transcript after renderer reload, without turning workflow notices into user-message bubbles.
- **Workflow final report rendering** - Preserved readable markdown in workflow completion notices and kept final reports visible instead of collapsing them into one-line summaries.
- **Workflow manager history details** - Restored completed workflow runs now show their final summary directly in the manager detail pane before users expand the durable artifact body.
- **Workflow notice affordances** - Added stable footer controls/timestamps for workflow system notices so copied/restored workflow messages behave like other transcript entries.
- **Settings modal e2e stability** - Stabilized Settings tests with scoped selectors, a dedicated settings button test id, English e2e fixture language, and a more specific "Close settings" accessibility label.
- **Packaged keychain runtime** - Included `@napi-rs/keyring` and its native bindings in Electron packaging, unpacked native `.node` modules correctly, split macOS x64/arm64 release jobs onto matching runner architectures, and extended packaged smoke checks to fail if keychain runtime files are missing.
- **Windows release downloads** - Added zipped Windows release fallbacks so users can download `Setup.zip` / `Portable.zip` when direct unsigned `.exe` downloads are blocked.

### Changed

- **Version alignment** - Root, desktop, IPC schema, UI kit, lockfile, and `space.version` capability contract are aligned to `0.1.21` / `space-v0.1.21`.
- **Release notes pipeline** - Release notes now prioritize the matching `CHANGELOG.md` section, so tag-triggered GitHub Releases publish the curated changelog first.
- **Patch reserve planning** - `v0.1.21` ships as the first patch-only release; `v0.1.22-v0.1.25` remain reserved for patch-only releases, F103 Pinned Runtime Summary moves to `v0.1.26`, and planned 0.1.x feature lanes move to `v0.1.41-v0.1.44`.

### Verified

- `npm run typecheck`
- `npm run build:smoke`
- `npm run e2e:run -- tests/e2e/settings-modal.spec.ts tests/e2e/settings-modal-interactions.spec.ts tests/e2e/workflow-events.spec.ts`

## [0.1.20] - 2026-06-22

### Theme

**KodaX capability catch-up + Display Language MVP + release cohesion.**

This release closes the post-v0.1.19 continuity lane: Space now exposes KodaX SDK capability state more honestly, consumes the KodaX 0.7.53 host events, adds the Space-side CLI handoff receiver, and ships the first user-visible English / Simplified Chinese display-language switch. It also includes workflow UI recovery fixes and release-readiness hardening found during the v0.1.20 review pass.

### Added

- **F081 capability ledger and diagnostics** — Added `docs/KODAX_CAPABILITY_LEDGER.md`, extended `space.version` with KodaX SDK version/spec, capability contract, and degraded capability states.
- **F082 Repointel status and trace surface** — Added `repointel.status`, `/repointel status`, `/repointel trace`, and chip popover diagnostics. Standalone warm remains SDK-gated and is reported as such.
- **F083 Quick Ask continuity** — Quick Ask now captures temporary-session events locally and can promote a useful answer into a normal Coder session with provenance. True no-session `sideQuery` remains SDK-gated.
- **F084 Space-side handoff receiver** — Added handoff IPC, watcher push, titlebar inbox UI, accept/dismiss flow, stale/invalid handling, and session-id guarded cleanup for `~/.kodax/handoffs/*.json`.
- **F104 Display Language MVP** — Added persisted `languageMode`, effective-locale resolution, Settings language control, top-menu language switching, and English / Simplified Chinese coverage for menu chrome, Settings, sidebar headings, right-sidebar headings, provider settings, common modal/toast text, and frequent controls.
- **KodaX 0.7.53 host events** — `onSidecarMessage` now flows through typed `sidecar_message` events and renders verifier revise/blocked output as system notices; `onTodoDriftWarning` now flows through `todo_drift_warning` and raises session-scoped notifications.
- **Workflow management surfaces** — Added workflow capability channels, workflow management panel, workflow flow graph / pattern graph, workflow summaries in transcript, and persisted workflow history detail recovery.

### Changed

- **`@kodax-ai/kodax` 0.7.52 -> 0.7.53** — Space now consumes the 0.7.53 SDK baseline from both root and desktop workspace package specs.
- **Version alignment** — Root, desktop, IPC schema, UI kit, and lockfile versions are aligned to `0.1.20`.
- **Menu and Settings UX** — The custom titlebar menu now includes localized File/Edit/View/Help entries, a View > Language quick switch, and a non-transparent menu popup layer for readability over glass panels.
- **Provider settings localization** — Provider cards, custom provider form, key-state labels, and provider settings summaries now participate in Display Language MVP coverage.

### Fixed

- **Workflow lifecycle and history recovery** — Hardened workflow lifecycle IPC, restored persisted workflow history/detail rendering, kept workflow details after completion, stabilized progress UI, recovered workflow reports/artifacts, and hardened generated workflow rerun inputs.
- **Session completion notification replay guard** — Background completion notifications now ignore restored historical prompt timestamps and only notify for fresh live prompts.
- **Settings entry ambiguity** — The left sidebar footer now keeps `KodaX Space` as the app label and exposes `gear + Settings/设置` as one clickable settings button.
- **Menu popup contrast** — The titlebar menu dropdown now uses an opaque floating surface instead of a transparent/blurred layer that allowed underlying panel text to overlap visually.

### Security / Hardening

- **Shell and handoff IPC hardening** — Shell reveal/open-external and handoff file flows now have explicit tests around path allowlists, invalid/stale payloads, and destructive operations.
- **Provider guard closure** — The v0.1.18/v0.1.19 custom-provider SSRF/env-injection risk is closed by `apiKeyEnv` and `baseUrl` validation across Space custom providers, KodaX config providers, and connection tests.
- **Workflow path defense in depth** — Generated workflow run IDs are validated before controller filesystem joins.

### Planning Notes

- `kodax sessions dedupe` remains CLI-only for now; desktop exposure is deferred until session hygiene/doctor UX.
- 0.7.53 extension/MCP resume-state preservation is tracked under F090 rather than expanded into v0.1.20 scope.
- v0.1.21-v0.1.25 are intentionally left open for patch-only releases before the next planned feature lane.
- v0.1.26 planning lane now targets F103 Pinned Runtime Summary; the previous v0.1.26-v0.1.29 planned 0.1.x features move to v0.1.41-v0.1.44.

### Verified

- `node --test --import tsx/esm apps\desktop\electron\test\session-complete-notification.test.ts`
- `node --test --import tsx/esm packages\space-ipc-schema\test\settings.test.ts apps\desktop\electron\test\settings-store.test.ts`
- `npm test -w @kodax-space/space-ipc-schema`
- `npm test --workspace @kodax-space/desktop`
- `npm run typecheck`
- `npm run build:smoke`
- `npm run build:win`
- `npm run smoke:pack`
- `npm run smoke:boot`
- `git diff --check` (Windows LF/CRLF warnings only)

## [0.1.19] - 2026-06-18

### Theme

**修掉错误/取消后的会话历史错位 + popout 浮层掉位，并升 SDK。**

紧急维护版：收口会话终止事件，修掉「500 报错后历史气泡错乱、回复被甩到列表底部」与取消后界面卡顿；顺带兜回 F060 起 popout 浮层掉到输入框下方的回归。SDK 升到 `@kodax-ai/kodax` 0.7.52（OpenAI-compat provider 健壮性 + Node floor 20）。

### Fixed

- **终止事件单点收口** — SDK AMA 错误路径一轮会触发 `onError` + `onComplete` + 外层 catch 多次，naive 实现会往事件流塞多个终止事件，让 renderer 的 user↔event 段配对整体错位（错误挂错气泡 / 回复甩到列表底部）。改为每轮至多发一个终止事件：`onError` 仅暂存、`onComplete` 见暂存错误则不报完成、`session_error` 由 `emitTerminalError` 统一发（latch 去重 + 富文案 + retry 倒计时）；renderer `findSegmentEnd` 再兜一道并入连续终止事件。
- **取消即时反馈** — 点 Stop 立刻在本地 append 一个 `cancelled` 终止事件让 UI 马上停，`session.cancel` IPC 改 fire-and-forget；`appStore` 对同轮重复的 `cancelled` 去重；竞态下与 cancel 同时到达的 SDK error 落 main 日志而非无声蒸发。
- **popout 浮层定位回归** — `.glass`（裸规则 `position: relative`）级联压过 Tailwind `.absolute`，使 plan / diff 浮层退回文档流、掉到输入框下方；用 `!absolute` important utility 精准压回（仅此一处冲突，零波及其它 glass 面板）。

### Changed

- **`@kodax-ai/kodax` 0.7.51 → 0.7.52** — 维护版：OpenAI-compat provider 健壮性（forced `tool_choice` 在 5xx / 不支持参数时回退、重放前修复畸形 tool history）、Node runtime floor 抬到 20、跨平台 CI 测试清理。无新功能、无 LLM-facing prompt 变更。
- **workflow stop 本地兜底** — `WorkflowController.stop()` 在 lifecycle 未即时回执时，本地合成一个 cancelled 快照推给 renderer（running→cancelled / pending→skipped，重算 counts/progress），避免取消 workflow 后进度树停在旧状态。

## [0.1.18] - 2026-06-17

### Theme

**打通 KodaX CLI 自定义 provider。**

让 Space 直接识别并使用 KodaX CLI 在 `~/.kodax/config.json` 的 `customProviders` 里配置的自定义 provider（如 `newapi-anthropic`、`openrouter-*`），不必再在 Space 里重复添加。之前 Space 只认自己的 `~/.kodax/custom-providers.json`，CLI 配的 provider 在 Space 完全不可见。

### Added

- **读取 KodaX `config.json` 的 customProviders** — `loadKodaxCustomProviders()` 读取并归一化 CLI 配置中的自定义 provider；provider 列表、`session.create/setProvider`、`/provider <name>` slash 命令均识别该来源，并按需注册进 SDK runtime LLM registry。

### Changed

- **`registerKodaxCustomProviders()` 合并来源** — 同时注册 config.json customProviders + Space store 自定义 provider。
- **IPC `providerId` schema 放宽** — 接受 SDK 风格的 provider 名（字母/数字/`.`/`_`/`:`/`-`），main 端仍校验 provider 真实存在。

> ⚠️ **已知安全项（紧急发版未修）**：config.json 来源的 provider 的 `apiKeyEnv` 未经 `RESERVED_ENV_VARS` 黑名单校验、`baseUrl` 未经 `validateBaseUrl` SSRF 校验。后续版本补。

## [0.1.17] - 2026-06-17

### Theme

**凭据存储去 keytar 化 + 桌面级 UI 打磨。**

修掉一类隐蔽的启动崩溃（开发机系统 Node ABI 与 Electron 内置 Node 不一致时 keytar native 崩、拖垮 app），换成自带 prebuild 的 `@napi-rs/keyring`；外加 macOS 式自动隐藏滚动条、dashboard 与 titlebar 细节打磨。

### Changed

- **凭据存储 keytar → @napi-rs/keyring** — keytar 已 archived 停维护且走 node-gyp 源码编译，开发机系统 Node ABI 与 Electron 内置 Node ABI 不一致时会编出错 ABI 的 native 模块、`require` 即 native 崩（exit `0xFFFF7003`，try/catch 拦不住）。换成纯 N-API + Rust、各平台自带 prebuild 的 `@napi-rs/keyring`：装下来即匹配运行时，不走 node-gyp、不需构建工具、无 ABI 崩溃。keychain 封装逻辑零改动（动态 import + memory fallback + probe 全保留）。新增 `.nvmrc`（Node 20）对齐 Electron 内置 Node。
- **KodaX SDK 升级 0.7.50 → 0.7.51**。

### Added

- **macOS 式自动隐藏圆角滚动条** — 滚动时浮现、停止后淡出的圆角滚动条；dashboard 缩高、titlebar 按钮间距打磨。

### Fixed

- **主题 / 特效 titlebar 图标改用 Lucide 并彻底错开** — 消除两个图标"撞脸"。

---

## [0.1.16] - 2026-06-17

### Theme

**Workflow 支持链路 + 对话流全量交互动画。**

本版本把 v0.1.15 Workflow Harness 批次落地为可用 UI/事件/结果桥接，并补上 F068 对话流 motion layer：CSS-first、无新 runtime 动画依赖、复用视觉质量三档与 reduced-motion 门控。

### Added

- **F060-F066 Workflow Harness 支持** — main→renderer workflow 事件管线、进度面板、run 生命周期控制、workflow 库/启动/preflight、AMAW 自然语言自启与 Host policy、子 agent 活动遥测面、workflow 结果桥进 artifactStore。
- **F068 对话流全量交互动画系统** — 新增 `motion.ts` 单一配置源、`Reveal`/`Collapse` 通用组件、消息入场 stagger、timeline marker pop、工具/思考折叠动画、tool running→done 高光、复制脉冲、系统通知入场、流式光标与 jump-to-bottom 图标化反馈。

### Changed

- **Recharts v3.8.1 升级** — 将 renderer 图表依赖从 v2.15.4 升到 v3.8.1。
- **LiveCanvas artifact sandbox 暂时移除** — 移除不稳定的 LC 交互 sandbox tier 与 dev 自愈噪音，保持无 LC 依赖时 install/build/typecheck 可复现。
- **F068 文档与 feature tracker** — 新增 `docs/features/v0.1.16.md`，`docs/FEATURE_LIST.md` 链接到 v0.1.16 真理源。

### Fixed

- **F068 motion 无障碍门控** — CSS reduced-motion 现在以同等选择器 + `!important` 覆盖所有 F068 动画；WAAPI 完成高光在 JS 侧同步检查 `prefers-reduced-motion` 与 `q-minimal`。
- **F068 Collapse 可访问性** — 折叠态内容用 `aria-hidden` + `inert` 移出 accessibility tree 与键盘 Tab 序，避免视觉隐藏但仍可聚焦。
- **CSP theme bootstrap hash drift** — 同步 theme-bootstrap inline hash，避免 F060 Liquid Glass 预挂载脚本与生产 CSP 不匹配。

### Verified

- `npm run typecheck`
- targeted renderer ESLint for changed TS/TSX files
- `npm run build:smoke`

## [0.1.11] - 2026-06-17

### Theme

**Liquid Glass 视觉刷新 + Windows 启动/构建修复。**

视觉质量三档（极简 / 均衡 / 全特效）+ Apple Liquid Glass / visionOS 风格的光向描边、光标 specular 高光、分层柔影、作用域微交互；修复 Windows 下 dev 窗口不显示的根因；新增 Windows portable 构建；KodaX SDK 升 0.7.50。

> **Gap note**：[0.1.10] 未单独写 section（内容为 F056–F059 Artifact 子系统：数据层 / 生成 / Panel / 三级展示 / 导出），见 `git log v0.1.9..v0.1.10` + `docs/features/`。

### Added

- **F060 Liquid Glass 视觉质量档** ([2fb9420](https://github.com/icetomoyo/KodaX-Space/commit/2fb9420)) — minimal / balanced / full 三档，localStorage 持久化 + index.html 预挂载防闪。立体感来自光·影·材质而非运动：`.glass::before` 光向渐变描边（左上亮→右下暗）、`.glass::after` 光标 specular 高光（`useSpotlight` 写 `--mx/--my`，`pointer-events:none` 不挡点击 / 不移动布局）、分层柔影 `.lift` + hover 抬升、极淡 2 团 CSS 柔光背景；full 档中央阅读区半透明。
  - 性能护栏：`backdrop-filter` 仅用于静止 chrome（标题栏 / 侧栏 / 输入框 / 模态 / 命令面板 / Popout），对话滚动区绝不挂 `.glass`。
  - 标题栏 `✦` 下拉切档，浅色模式光标高光提亮可见。
- **F060 `.ix-zone` 作用域微交互** ([63ef180](https://github.com/icetomoyo/KodaX-Space/commit/63ef180) / [164d823](https://github.com/icetomoyo/KodaX-Space/commit/164d823)) — 容器标 `.ix-zone` → 区内所有 `button`/`[role=button]` 自动获 hover 浮起 + active 按下（纯 transform，GPU，无 JS）；`.no-ix` 豁免、`.ix-pop` 图标放大、`.monaco-editor`/`.xterm` 硬豁免。
- **F010 Windows portable 免安装单文件构建 target** ([66d61ca](https://github.com/icetomoyo/KodaX-Space/commit/66d61ca)) — electron-builder portable，随安装包一起出。

### Fixed

- **Windows 下 dev 启动 Electron 窗口不显示** ([0588f71](https://github.com/icetomoyo/KodaX-Space/commit/0588f71)) — 根因：`scripts/dev.mjs` spawn Electron 时 `windowsHide: true` 让 Windows 按隐藏方式启动 GUI 进程（窗口创建并 `show()` 但永不可见，DevTools 偶尔激活才带出来，误导成 GPU / 渲染 / 离屏问题）。仅对 Electron GUI 进程传 `windowsHide: false`（vite/esbuild console 进程仍 true）。`main.ts` 加 ready-to-show / did-finish-load / did-fail-load / 超时 多路兜底显示 + did-fail-load / render-process-gone 大声报错。
- **before-quit 子进程清理** ([6f6fffa](https://github.com/icetomoyo/KodaX-Space/commit/6f6fffa)) — 统一 `await` 四路 disposal（`Promise.allSettled`）+ watchdog（`.unref()`）+ `app.exit(0)`，消除孤儿进程残留。

### Changed

- **KodaX SDK 0.7.50** ([a2aa9b8](https://github.com/icetomoyo/KodaX-Space/commit/a2aa9b8) / [73d01f6](https://github.com/icetomoyo/KodaX-Space/commit/73d01f6)) — 0.7.50 上架 npm 后从本地 tarball 切到 registry `^0.7.50`（他机 `npm ci` 可复现，lockfile 锁 registry + integrity）。
- 构建链 typecheck 与 LiveCanvas 解耦 ([c356a6f](https://github.com/icetomoyo/KodaX-Space/commit/c356a6f)) — 仓库零 LC 依赖即可 install / build / typecheck。

## [0.1.9] - 2026-06-08

### Theme

**Multimodal input + smart popout director + Codex parity polish.**

合并 release: SDK 0.7.46 publish 解锁了 v0.1.8 的 tag 阻塞,本版本同时带 9 项新增。
**v0.1.8 不单独 tag** — 内容见下方 [0.1.8] section,功能同样进 v0.1.9 binary。

详细 design doc: [`docs/features/v0.1.9.md`](docs/features/v0.1.9.md)

### Added

- **OC-31 image paste 多模态输入** ([a0933f5](https://github.com/icetomoyo/KodaX-Space/commit/a0933f5)) — composer 直接粘贴 PNG/JPEG/WEBP 截图,缩略图 chip 在 textarea 上方,发送时 SDK 通过 `KodaXContextOptions.inputArtifacts` 拼成 multimodal content block 喂给 LLM。
  - 新 IPC `clipboard.saveImage` + `clipboard.cleanupSession`: app temp dir per-session 子目录,dir 0o700 / file 0o600
  - 6 MiB / 张 + 8 张 / turn 上限;decoded buffer 主进程二次 enforce 防 base64 编码 inflation 绕过
  - `assertArtifactPathInClipboardSandbox` 在 `session.send` 处校验 artifacts[].path 在 `<root>/<本次 sid>/` 之内,防恶意 renderer 传 `/etc/passwd` 让 SDK 读任意文件
  - 12 个 clipboard 单测 (sandbox / path traversal / mime / 0o600 mode / decoded size)
- **KX-I-02 Smart Popout Director** ([708a108](https://github.com/icetomoyo/KodaX-Space/commit/708a108)) — session events 首次出现 plan/diff/tasks 信号时**自动展开**对应 right popout,每 (session, kind) 一次。
  - 优先级 tasks > plan > diff;activePopout 非 null 不抢;用户手动开/关 popout 也 mark promoted (不打扰)
  - PreferencesPanel 加 toggle, lsKey `kodax-space.smartPopoutEnabled` 持久化
  - rules.ts pure function + 20 单测
- **Sidebar resize + 宽度持久化 (Codex parity)** ([d22c935](https://github.com/icetomoyo/KodaX-Space/commit/d22c935)) — 左/右侧栏可拖,默认 260/320 px,上下限 180-520 clamp,双击 reset,Esc 取消;aside 默认基础字号 [13px] 对齐 Codex 视觉。
- **F040 项目拖排 + Archived 折叠持久化** ([5cc44ed](https://github.com/icetomoyo/KodaX-Space/commit/5cc44ed)) — LeftSidebar 项目 row HTML5 DnD 拖排,`projectOrder` 持久化 lsKey;"Archived (N)" 折叠状态走 store + LS 重启保留;projectOrder 非空时仍 pin current 到最顶。9 reducer 单测。
- **F040 项目 session cap 8 + ProjectSessionPicker** ([a57df0e](https://github.com/icetomoyo/KodaX-Space/commit/a57df0e)) — sidebar 单项目默认显示 8 条,超出 "+N more" 弹覆层全量搜索;切到那条自动归属对应 project。
- **OC-29 unified Settings modal** ([7d5f459](https://github.com/icetomoyo/KodaX-Space/commit/7d5f459)) — 旧 SettingsPopover + ProviderSettings 合并到 2-tab modal (Preferences / Providers);切 tab 用 `hidden` 不 unmount,保留 in-progress 编辑;正确 ARIA tablist/tab/aria-selected。
- **OC-21 result-side ToolRegistry** ([5cb281a](https://github.com/icetomoyo/KodaX-Space/commit/5cb281a)) — tool result 区也走 registry,跟 v0.1.8 ship 的 input-side 对称;本版不注册内置 (零行为变更),纯留扩展位。
- **8 个 e2e 测试** ([d32808a](https://github.com/icetomoyo/KodaX-Space/commit/d32808a)) — settings-modal x2, sidebar-resize x2, project-reorder x3 + 1。13/13 e2e 全绿。

### Fixed

- **SDK 0.7.46 cross-project filter** ([23ffa5e](https://github.com/icetomoyo/KodaX-Space/commit/23ffa5e) / [d410032](https://github.com/icetomoyo/KodaX-Space/commit/d410032) / [304e638](https://github.com/icetomoyo/KodaX-Space/commit/304e638)) — SDK 0.7.45 listSessions fast-path 在 caller 不传 gitRoot 时 fallback 到 process.cwd → Space 只看到自家项目 session,KodaX 项目下数百 session 消失。
  - v0.1.9 三次迭代:`includeArchived: true` workaround → `before: '2999-...'` sentinel → SDK 0.7.46 storage.list 加 `this.hostCwd ?` 守门后撤掉所有 workaround,纯净调用
- **Markdown code block copy 按钮看不清 + 缩进闪烁** ([ee91e18](https://github.com/icetomoyo/KodaX-Space/commit/ee91e18)) — hover 出来对比度太弱;包 `M packages/...` 等纯文本被 rehype-highlight 误识别成 diff/perl 让第一行变粉红。copy 按钮 opacity-60 + border 常驻;detect:false 防纯文本误识别。
- **Release review HIGH** ([69ed136](https://github.com/icetomoyo/KodaX-Space/commit/69ed136)):
  - removeSession 漏清 `inputHistoryBySession / pendingSendBySession / sessionFlags`, long-lived 累积
  - ResizeHandle 拖动中 unmount, 3 个 window listener 不 detach → closure leak
- **setCurrentSession 不同步 currentProjectPath** ([f2310c9](https://github.com/icetomoyo/KodaX-Space/commit/f2310c9)) — 用户报: 在 KodaX 项目打开下点 KodaX-Space session, RightSidebar Changes/Working folder/ChipBar 仍指着 KodaX 显示错的 git changes。
  - Store action 兜底: 找 session 对应 projectRoot canonProjectRoot 比较, 不一致就同步 + 写 LS
  - 6 个新单测覆盖 sid race / projectRoot 空 / canon trailing slash 等边界
- **文件修改 tool 卡默认折叠 + RightSidebar 按钮太小** ([dd0b119](https://github.com/icetomoyo/KodaX-Space/commit/dd0b119)):
  - write/edit/multi_edit/str_replace/insert_after_anchor 默认 expanded=true, 卡片打开即看 diff 摘要;Monaco 大块保留二级折叠不影响性能
  - RightSidebar Section ⤢ 改 toggle: active 时换 × icon 再点关闭;w-5 h-5 大点击区 + hover 反馈;Unicode ⤢/⌃/⌄ 换 Lucide-style SVG (popout / X / chevron) 易辨
  - Shell 本地 activePopout ↔ store activePopoutKind 双向同步, 守门防回路

### SDK 升级

- `@kodax-ai/kodax`: `^0.7.45` → `^0.7.46`
  - FEATURE_219 真实 archive (archiveSession / unarchiveSession + SessionSummary.archived/projectKey)
  - listSessions cross-project bug 修了 (见上方 Fixed)
  - 自动迁移 flat → `<sessionsDir>/<projectKey>/<sid>.jsonl` per-project 目录布局,Space 透明感知

### Verified

- typecheck pass
- 553/553 unit tests pass (本版 +41: 12 clipboard / 20 director / 9 reorder)
- 13/13 e2e tests pass (本版 +8)
- build:smoke pass
- renderer-boot e2e pass (Linux CI leg)
- code-reviewer: 0 CRITICAL / 0 HIGH (本版 2 HIGH 已 fix)
- security-reviewer: 0 CRITICAL / 0 HIGH (image paste sandbox + cross-project list 都 clean)

## [0.1.8] - 2026-06-07 (released as part of v0.1.9 — see above)

### Theme

**v0.1.7 dogfood 修复 + polish + project menu + tool registry + permission batch.**

v0.1.7 broken release 后立刻锁回 main，累积 7 项工作 + 把白屏类回归装上 CI gate。
原本 v0.1.6 (F011 + F026 + F038) + v0.1.7 (F023 + F024) 计划的 ship 内容随本 release 一起发。

### Added

- **CSP inline-script hash** ([0169316](https://github.com/icetomoyo/KodaX-Space/commit/0169316)) — `apps/desktop/electron/csp-config.ts` 抽常量 `THEME_BOOTSTRAP_INLINE_HASH`，注入 prod CSP `script-src`。带启动期 drift guard 单测：动 inline script 忘改 hash → CI fail + 打印新期望值。
- **HelpOverlay 跨平台快捷键显示** ([95b151f](https://github.com/icetomoyo/KodaX-Space/commit/95b151f)) — `Mod`/`Alt`/`Shift`/`Meta` sentinel，按 `window.kodaxSpace.platform` 翻译。Mac 显示 ⌘/⌥/⇧，Win/Linux 显示 Ctrl/Alt/Shift。6 个 formatKey 单测。
- **Release pipeline renderer-boot last gate** ([108c434](https://github.com/icetomoyo/KodaX-Space/commit/108c434)) — `tests/e2e/renderer-boot.spec.ts` 用 launchSpace fixture + 4 个断言（no React error / no pageerror / `#root` 有 child / preload bridge 存在）。listeners 在 `domcontentloaded` 之前挂（抓 React #310 同步首屏崩）。release.yml ubuntu leg 跑，fail 拦 release job。
- **F043 项目级 contextmenu** ([0e929a8](https://github.com/icetomoyo/KodaX-Space/commit/0e929a8) + [1dbdaa2](https://github.com/icetomoyo/KodaX-Space/commit/1dbdaa2)) — 右键项目节点：Rename (inline edit) / Archive / Remove from Space。
  - 2 新 IPC：`project.recent.rename` + `project.recent.setArchived`；都走 `projectStore.assertAllowed` （path-probing 防御）
  - `archived=false` 时 omit 字段（清洁序列化）；Archived 项目折叠到底部 "Archived (N)" 分组，opacity-60
  - Inline rename：blur=cancel, Enter=commit (review HIGH 双 fire 已修)
  - Remove 走 confirm dialog 二次确认，body 明示"不动文件夹"
  - 11 个 ProjectStore 单测
- **OC-21 ToolRegistry** ([a6ec112](https://github.com/icetomoyo/KodaX-Space/commit/a6ec112)) — `bubbles.tsx` 的 `if (toolName === ...)` if-chain 重构成 registry-driven lookup。新工具加渲染只需 `registerToolInputRenderer(toolName, fn)`，不改 bubbles。
  - Renderer 是 pure function 返 `JSX.Element | null`，需要 hooks 的 renderer (multi_edit) 让返回 JSX 内嵌使用 hooks 的子组件
  - 内置 write/edit/multi_edit 通过 side-effect import 注册
  - 任意未注册工具走 raw-JSON collapse fallback（带 Show full / Collapse）
  - 7 个 registry 单测
- **KX-I-05 智能权限批处理 modal** ([57333c1](https://github.com/icetomoyo/KodaX-Space/commit/57333c1)) — 队列头部 ≥ 2 个同 session 非 danger 请求合并成 batch view。
  - 顶部 Allow all (N) / Deny all (N) + 每行独立 Allow/Deny 兜底
  - DANGER request 永远不入 batch（hard rule）
  - 答复用 Promise.all 并发；try/finally 防 IPC throw 让 busy 卡死（review HIGH 修）
  - 10 个 selectPermissionBatch 单测

### Fixed (v0.1.7 dogfood 收尾)

- **ProjectTree React Rules of Hooks 违例** ([a74fc02](https://github.com/icetomoyo/KodaX-Space/commit/a74fc02), GPT 协助诊断) — early-return 卡在 useMemo + useCallback 中间，第一次启动空 project 时不调后续 hooks，project 加载后 hooks 顺序变 → React error #310 → renderer 崩 → 白屏。修法：early return 挪到所有 hooks 后面。
- **dev.mjs Vite 5173 端口守卫** ([a74fc02](https://github.com/icetomoyo/KodaX-Space/commit/a74fc02), GPT 协助) — 旧 vite 进程占着 5173 时 wait-on 通过、新 vite 失败，electron 加载旧 server 的状态出现白屏。`isPortOpen` 预检 + 清晰错误 + Win PowerShell 帮助命令。
- **CI `SKIP_PTY_TESTS=1`** ([1ca85be](https://github.com/icetomoyo/KodaX-Space/commit/1ca85be)) — F011 PTY spec 在 GitHub Actions headless 环境（特别是 macOS）spawn 真 shell 不稳。CI 跳过这 8 个；本地 dev + smoke-pack + 用户实际运行验证。

### Diagnostics

- **`scripts/diag-sessions-load.mjs`** ([f94bc7a](https://github.com/icetomoyo/KodaX-Space/commit/f94bc7a)) — Playwright 启 prod build Electron 指向真 `~/.kodax`，读 zustand store 也调 IPC，dump JSON。Read-only 不动用户数据。任何 release 前一键确认 renderer 真起得来 + sessions 真路径不是占位 `/`。

### Acknowledged but not fixed in 0.1.8

- F042 NAPI native helpers — 仍 deferred 等真实性能数据
- F018 PRD 全集 Quick Ask / F015 Repointel warm API — 等 KodaX SDK 暴露
- 累计 LOW 项（z-index 不一致、a11y treeitem role、HelpOverlay 静态 array key 等）— polish pass 一次性收

### Pending before tag

- KodaX SDK 0.7.46 npm publish — listSessions fast-path 漏 `gitRoot` 字段 + hard cap 10 修复在源码已 ready 但还没 publish。Space 锁回 `^0.7.46` 后 bump + tag。

## [0.1.7] - 2026-06-06

### Theme

**Terminal + Preview + Command palette.** 把 v0.1.4 / v0.1.6 plan 里"等 SDK 出 X API 才能做"的
三条主线（真 PTY 终端、多 tab、富文件预览）一次性带上，并把命令面板顺带做了。同步解决 F018 vs F026
快捷键冲突 + 大幅 FEATURE_LIST 账本校准。

v0.1.6（F011 + F026 + F038）是内部里程碑，**不单独 tag**，合并进本 release。

### Added

- **F011 真 PTY 单 tab 终端** ([6844f1f](https://github.com/icetomoyo/KodaX-Space/commit/6844f1f)) — Terminal popout 从 "bash 工具历史 viewer" 升级为真 xterm.js + node-pty shell。
  - 4 IPC channels：`terminal.create` / `.write` / `.resize` / `.kill` + push `.output` / `.exit`
  - PtyHost 单例 Map<uuid, IPty>；UUID 服务端 mint，renderer 不能伪造
  - 跨平台 shell：Win cmd.exe / Mac+Linux $SHELL；renderer 不能注 arg
  - ENV 白名单（PATH/HOME/USER/TERM/LANG/Win 必备）：剥所有 `*_KEY` `*_TOKEN`，secret 不进 PTY
  - assertAllowed + fs.realpath 双层 cwd symlink-safe
  - SIGTERM → 3s grace → POSIX SIGKILL；Windows 走 conpty close
  - before-quit disposeAll 强杀防 zombie
  - 8 单测 spawn 真 shell 验证生命周期
  - hotfix [d984719](https://github.com/icetomoyo/KodaX-Space/commit/d984719)：xterm CJS 包让 vite 二次 reload 触发 renderer 白屏；改 lazy import + optimizeDeps.include

- **F023 终端多 tab** ([160fbb3](https://github.com/icetomoyo/KodaX-Space/commit/160fbb3)) — Tab bar + 多 PTY 并存。
  - 单 useReducer 管 tabs/activeId/counter；pure reducer 抽 `tabsReducer.ts`
  - 非 active tab 用 `display:none` 隐藏，PTY 保活
  - Terminal.tsx ResizeObserver 加 0×0 guard，防 hidden tab 收到 1×1 SIGWINCH 炸 scrollback
  - MAX_TABS=10 UI cap + main 端 IPC 硬上限双层防御
  - 关闭最后一个 tab 自动开新；关 popout 走顶栏 ×
  - 12 reducer 单测

- **F024 文件富预览 PDF / docx / xlsx** ([a570c37](https://github.com/icetomoyo/KodaX-Space/commit/a570c37)) — Preview popout 按 ext 路由。
  - 新 IPC `files.readBinary`：assertAllowed + resolveInsideProject + maxBytes 兜底
  - 3 个 lazy viewer，main bundle 不变（PDF 335KB / Docx 504KB / Xlsx 368KB chunk）
  - PdfViewer: pdfjs-dist 4.10 ESM; `isEvalSupported:false` + `disableAutoFetch:true` 硬化；DPI 上限 2
  - DocxViewer: mammoth → 自写 DOMParser allowlist sanitizer（tag/attr/href scheme 三层）
  - XlsxViewer: SheetJS CE → sheet_to_json → React 渲染 table，**不**用 sheet_to_html
  - 大小上限：PDF 50MB / docx 10MB / xlsx 10MB
  - 11 utils 单测 + 4 binary-read 单测

- **F026 ⌘Shift+P 命令面板** ([85d0bf5](https://github.com/icetomoyo/KodaX-Space/commit/85d0bf5)) — 全局快捷键召出模糊搜索。
  - 4 group 候选：Actions / Sessions / Files / Slash
  - JS fzf-lite scorer 抽到 `lib/fuzzy.ts`，FuzzyMatcher 抽象方便未来 F042 NAPI 替换
  - 多起点 scan + 连续匹配累计 ramp + boundary bonus；11 单测
  - 模块私有 `inputBridge` registry 替 window CustomEvent（消除 ambient injection cap）
  - 复用 `session.list` / `project.fileSearch` / `slash.discover` 三个已有 IPC，**0 新 channel**

- **F038 Sessions 持久化升级** ([c98d4ef](https://github.com/icetomoyo/KodaX-Space/commit/c98d4ef) + review fix [1003011](https://github.com/icetomoyo/KodaX-Space/commit/1003011)) — F033 in-memory → 接 KodaX SDK 0.7.42+ 持久化 API（共享 `~/.kodax/sessions/`）。
  - in-flight session 仍 in-memory，historical session 走 SDK 持久化
  - 解决 KodaX REPL 与 Space 之间 session 共享
  - review fix：process-level 锁 + SkillPathsConfig 类型

### Changed

- **F026 命令面板快捷键 ⌘K → ⌘Shift+P** — F018 Quick Ask 早就占了 ⌘K，两个 modal 抢同键会同时弹。
  让命令面板换到 ⌘Shift+P（VS Code/GitHub/Cursor 同款 muscle memory），⌘K 留给 Quick Ask（Linear/Slack 语义）。
  Cross-platform：`e.metaKey || e.ctrlKey` 已处理；HelpOverlay 同步加 2 行 hint。

- **FEATURE_LIST.md 账本校准** — 把"实际 ship 但状态写 Planned 的项"全部纠正：
  - **Completed (newly correctly labeled)**: F015 chip 部分 / F016 lineage / F019 主题 / F020 通知 / F022 auto-update
  - **Superseded**: F012 → F037 Subagent tree / F013 → F036+F039 MCP 管理
  - **Deferred**: F014 NAPI tokenizer → 并入 F042 / F017 CLI teleport 等 SDK
  - **Partial**: F015 warm API 缺 / F018 PRD 全集留 v0.1.8

### Fixed

- **F018 Quick Ask vs F026 命令面板快捷键冲突** — 两个 listener 都听 ⌘K 同时 fire；通过 F026 改键解决（见 Changed）。

### Deps

- `node-pty` ^1.0 (F011) — Win conpty + POSIX；asarUnpack `**/node_modules/node-pty/**`
- `@xterm/xterm` / `@xterm/addon-fit` / `@xterm/addon-web-links` ^5.5 / ^0.10 / ^0.11
- `pdfjs-dist` ^4.10 (F024)
- `mammoth` ^1.8 (F024)
- `xlsx` 0.20.3 from `cdn.sheetjs.com` (F024) — SheetJS CE 官方分发渠道；npm `xlsx` 包已 deprecated

## [0.1.2] - 2026-06-01

### Theme

**KodaX ecosystem wiring.** Surfaces 4 existing-but-hidden KodaX capabilities directly in the Space UI — repo-intelligence status, fork lineage, CLI peer discovery, and one-shot Quick Ask — plus adds a CI pipeline that runs the e2e suite on every commit.

### Added

- **`⚡ Quick Ask` popover** (F018) — press `Cmd/Ctrl+K` anywhere to open a centered modal, type a one-shot question, get a markdown reply, `Esc` to close. Uses an ephemeral plan-mode session so it can't accidentally write files or run bash. Reuses your current project's provider + model.
- **`● Repointel · <mode>` chip** (F015) — repo-intelligence status pill in the ChipBar showing the resolved SDK mode (`OSS` / `Premium (shared)` / `Premium` / `off` / `idle`). Click for the last 3 trace events with engine / latency / cache-hit metadata. Color-coded dot at a glance.
- **`🌳 Show lineage` in session menu** (F016) — keyboard shortcut `L`. Expands the session menu to show the full fork tree the current session lives in (root + all descendants), indented by depth, annotated with `@turn N` for each fork point. Click any node to jump to that session.
- **`Running · N` peers panel** (F017) — shows other live KodaX processes (CLI, other Space windows, REPL) at the top of the LeftSidebar. Click a peer with a sessionId to teleport into its conversation (read-only resume via SDK session storage). 10s polling + window-focus refresh. Auto-hides when there are no other peers.
- **GitHub Actions CI** — new `ci.yml` runs typecheck + unit tests + Playwright e2e on every PR and push to `main`, across Windows + Linux runners (~3 min each). The 5-spec e2e suite (~20s) now blocks regressions automatically.

### Changed

- **`@kodax-ai/kodax` pin bumped to `^0.7.45`** (now published on npm); the catalog reads provider-capabilities.json from the live SDK package.

### Fixed

- **S2 e2e false-fail on CI** — was asserting that the isolated data dir exists right after Space launches; Space mkdir's lazily on first write. The spec now triggers a `project.recent.add` IPC call and then asserts both the dir and `projects.json` exist — a stronger isolation-alive signal that works on clean CI runners.

## [0.1.1] - 2026-06-01

### Theme

**Stability + UX hardening.** First patch release after v0.1.0 — locks in user-visible fixes from real-world dogfooding, adds a Playwright e2e suite covering 5 critical flows, switches the provider catalog to the SDK as single source of truth, and bumps `@kodax-ai/kodax` to 0.7.45.

### Added

- **Friendly SDK error envelope** (OC-11): SDK exceptions now surface as user-readable categories (`rate_limit` / `auth` / `quota` / `network` / `model_unavailable` / `bad_request` / `server_error` / `cancelled` / `unknown`) with action buttons (`Retry` / `Provider settings`) instead of raw stack frames in the conversation stream.
- **Rate-limit retry countdown** (OC-23): when the provider sends `Retry-After`, the SystemNotice shows a live `Retry in 28s` ticker and disables the button until the window passes. Works for both `429` and `5xx` responses.
- **Single-instance lock** (OC-01): double-clicking the launcher brings the existing window forward instead of starting a duplicate process (which could race-write `~/.kodax/`).
- **IPC schema error truncation** (OC-09): Zod error envelopes now keep only `{path, code, message}` per issue, redact `invalid_enum_value` / `unrecognized_keys` messages that would otherwise embed user values, and binary-search-trim to 1KB max.
- **Test-isolation env var** (OC-12): setting `KODAX_TEST_ONBOARDING` redirects `~/.kodax` to `$TMPDIR/kodax-test-<id>` so e2e specs and onboarding tests can run without polluting real user data.
- **Per-code-block copy button** (OC-25): hover any fenced code block in markdown to reveal a `📋 copy` button.
- **StashNotice realtime refresh**: the "uncommitted changes" bar in BottomBar now refreshes on window focus, visibility change, and every 30s — picks up external `git commit` immediately without re-selecting project.
- **Zero-config provider auto-activation** (KX-I-01): on first launch, if any provider API key env var is set (`ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / etc.), the corresponding provider is auto-set as default — no Settings detour needed.
- **Playwright e2e suite (5 specs)**: first-launch UI, isolated data dir, send-prompt + mock-reply roundtrip, Shift+Tab mode cycle, and `/clear` slash command. Runs in ~20s on Windows; foundation for future regression coverage. `npm run e2e` / `npm run e2e:headed`.

### Changed

- **Provider catalog reads SDK truth** (`provider-capabilities.json` directly), with a hardcoded fallback so a broken `npm link` no longer crashes the main process. Future KodaX upstream provider additions propagate automatically on the next launch.
- **Markdown rendering perf** (OC-19): module-level LRU cache (cap 500) + `React.memo` on the Markdown component — re-renders of stable content (theme switch, history scroll-back) drop from 10-30ms to near-zero.
- **Auto-scroll guard** (OC-18): the conversation stream no longer false-detects "user scrolled up" during its own programmatic scroll animations (400ms guard using `performance.now()`).
- **Conversation layout**: Claude Desktop-style two-level tool cluster (`Ran 6 commands ⌄ → sub-cluster → individual tool call`), left-aligned narrow user pill, drop the `<bubble>` wrapper around assistant markdown, rose-pill inline code styling.
- **Tool card colors are status-driven** (was tool-kind based): bash success no longer reads as "error" because of a red body. Card body = `done`/`running` status color; tool kind moves to the tool name text color.
- **Provider env name updates** (KodaX upstream sync from `0.7.45`-line). `@kodax-ai/kodax` published-version pin stays at `^0.7.42` until `0.7.45` lands on npm; local dev uses `npm run link:kodax` to get the upcoming version.

### Fixed

- **Provider env name drift**: 5 coding-plan providers (kimi-code / zhipu-coding / minimax-coding / mimo-coding / ark-coding) had outdated env var names. Now mirrored from KodaX SDK.
- **PermissionModal "Always allow" UX**: was a checkbox + Allow-once button (two clicks); now a third dedicated button. Danger-class commands hide the Always button (cannot silently whitelist).
- **auto[LLM] mode double-prompting**: broker no longer pops permission modals for non-dangerous tools in `auto` mode — lets the SDK guardrail (F030) own that path. Dangerous tools (rm -rf etc.) still pop the modal.
- **skill.discover / mcp.discover from historical sessions**: switched from requiring a live SDK session to taking `projectRoot` directly. Recents-restored sessions no longer throw `session not found`.
- **Model selection persistence**: last-used model now persists across reloads via localStorage.
- **Stop-confirm toast contrast**: light-mode toasts had dark-on-dark text; all 4 tones now dual-themed.
- **Inline copy icon visibility**: replaced the near-invisible `⎘` Unicode glyph with an inline Lucide-style SVG icon.

### Security

- **API keys cannot leak via IPC error envelopes** (OC-09): Zod `invalid_enum_value` / `unrecognized_keys` issue messages — which embed the user's raw value in the template — are now redacted before flowing through the IpcError `details` field.

### Known limitations

- **`@kodax-ai/kodax@0.7.45` not yet on npm**: published-version pin stays at `^0.7.42` for installable CI/release builds. OC-23 retry-after extraction uses `parseRetryAfter` / `extractHeadersFromError` from the SDK's `/llm` subpath — if the installed SDK lacks them, `extractRetryAfterMs()` catches the load failure and returns `undefined`, gracefully degrading to a plain Retry button (no countdown). Local dev uses `npm run link:kodax` to point at the bleeding-edge KodaX repo.
- **`change_model` / `check_network` action buttons** in error notices: text tells you what to do, but the action buttons themselves are not wired yet (followups OC-37 / KX-I-02).

## [0.1.0] - 2026-05-30

### Theme

**First public release.** Claude Desktop-shape conversational shell wrapping `@kodax-ai/kodax` v0.7.44 with full coverage of the SDK's user-facing surface: streaming conversation, tool call visualization, multi-provider key management, permission gating, AGENTS.md context loading, skill + markdown-agent invocation, MCP server lifecycle, session fork/rewind/history, and rich at-input pickers (`/slash`, `@path`, `@agent`). Cross-platform distribution packages for Windows / macOS / Linux via the GitHub Releases page — unsigned in v0.1.0 (signing tracked as FEATURE_027 for v0.1.5+).

### Added

#### Conversation experience

- **Streaming response UI** — text deltas + thinking deltas + tool call cards composed into a Claude Desktop-style bubble flow; markdown rendering with code fence syntax highlighting via `rehype-highlight`
- **Tool call cards** with status icons (running / done / error), expandable input + result with diff awareness, "Ran N commands" aggregation for consecutive tool calls
- **Message footer**: always-visible relative time (`6h ago`) + copy button (icon + on-hover label) on every user / assistant bubble
- **Activity spinner** with real-time status string (`Thinking…`, `Writing…`, `Running tool…`, `Verifying…`, `Compacting context…`), elapsed seconds, iteration counter `iter N/max`, cumulative tokens + tokens/s rate, character count for thinking + tool input partial JSON
- **History restore on session click**: pulls persisted conversation from SDK storage and replays it as `text_delta` + `thinking_delta` + `tool_start` + `tool_result` events. Loading skeleton during the IPC wait. Hover-prefetch on Recents items warms the LRU cache
- **Race-safe history prepend**: if a user sends a new prompt while history is loading, the historical messages are atomically prepended rather than appended — order stays correct

#### Slash commands (11)

- `/mode <plan | accept-edits | auto>` — switch permission mode (Ctrl+M cycles)
- `/auto-engine <llm | rules>` — switch auto-mode classifier (LLM SideQuery vs rule-based)
- `/model [name | default | list]` — set / clear model override; lists provider models with current marker and "did you mean" suggestion on typo
- `/provider <id>` — switch provider mid-session
- `/reasoning <off | auto | quick | balanced | deep>` — reasoning depth ceiling
- `/thinking <on | off>` — toggle thinking output
- `/clear` — clear conversation buffer (session retained)
- `/help` — list all registered commands
- `/memory` — open Agents popout in Edit mode for `~/.kodax/AGENTS.md` or `<project>/AGENTS.md`
- `/compact` — request context compaction on next turn (spike `contextTokenSnapshot.currentTokens` to force SDK trigger)
- `/cost` — show estimated token usage / cost (renderer-side aggregation)
- `/tree` — show session fork lineage tree
- `/history` — list user messages in current session
- `/agent-mode <ama | sa>` — switch agent orchestration mode
- `/copy` — copy last assistant message
- `/new` — create new session
- `/repointel` — RepoIntelligence trace inspection
- `/doctor` — provider diagnostics (key configured + HTTP probe + latency)
- `/status` — list sibling KodaX peer instances (other Space windows / CLI / REPL)
- `/review` — pull `git diff HEAD` and insert a structured review template into the input box

#### Input box affordances

- **`@path` file autocomplete** — Tab/Enter to accept, ↑↓ to navigate, Esc to dismiss. Backed by `project.fileSearch` IPC with 30s cache; ignores `node_modules` / `.git` / `dist` etc; alphabetical ranking with basename hits prioritized
- **`@agent` markdown agent picker** — button next to attach menu lists user-level + project-level agents from `~/.kodax/agents/` and `<project>/.kodax/agents/`; click inserts `@agent-name ` at caret
- **`/slash` command picker** — fuzzy-filter popover, Tab/Enter accept, arg hint per command
- **Input history** — ↑/↓ navigation through previous prompts (per-session, in-memory)
- **Auto-grow textarea** up to 12 rows
- **Ctrl+F** transcript search with ring highlight + ↑↓ match navigation
- **Ctrl+\\** focus mode (hide both sidebars)
- **?** help overlay

#### Status surfaces (above input)

- **NotificationsSurface** — persistent inline notices (auto-mode engine fell back to rules etc), dismissable per-id
- **StashNotice** — git working tree dirty indicator (`● Uncommitted: 3 modified · 1 staged on main`) with debounced refresh on write/edit/bash tool results
- **RetryBanner** — provider 429 / overloaded / recovery countdown timer; reads `retry_after` + `provider_recovery` session events
- **AmaWorkStrip** — active AMA worker title + harness profile + round number + child fanout count + budget approval flag
- **BackgroundTaskBar** — chip strip per subagent worker with status icon (progress / completed / notification / warning)
- **QueueIndicator** — KodaX SDK MessageQueue snapshot badge (hidden when empty); popover with All / Prompts / Tasks / System filter tabs

#### Provider management

- **13 built-in providers**: Anthropic, OpenAI, DeepSeek, Kimi (Moonshot), Kimi for Coding, Qwen (Alibaba), Zhipu, Zhipu Coding Plan, MiniMax Coding, MiMo (Xiaomi), Volcengine Ark Coding, Gemini CLI, Codex CLI
- **Custom providers** (Anthropic-compat / OpenAI-compat) via UI; persisted to `~/.kodax/custom-providers.json` (shared with KodaX CLI)
- **OS keychain integration** (keytar): macOS Keychain / Windows CredMgr / Linux libsecret with in-memory fallback warning when libsecret missing
- **Shell-exported API keys** auto-detected at startup (ANTHROPIC_API_KEY / KIMI_API_KEY / ARK_API_KEY etc) — no double-config required
- **HTTP probe** ("test connection") for each provider before relying on it
- **SDK-driven context window indicator** — pulls per-provider per-model context size via `resolveContextWindow`, falls back to renderer hardcoded table when SDK unavailable
- **Auto-injection of keys** to `process.env` on default-provider change and on add/remove
- **Custom providers from `~/.kodax/config.json`** registered into SDK runtime at startup (shared with `kodax` CLI's `/provider <name>` flow)

#### Permission system (FEATURE_029)

- **Canonical 3-mode** matching KodaX REPL: `plan` (deny mutating tools) / `accept-edits` (auto-allow edit/write, gate bash/network) / `auto` (AutoModeToolGuardrail)
- **Auto-mode sub-engine** (`llm` LLM classifier / `rules` AGENTS.md + auto-rules.jsonc)
- **Denial threshold fallback**: 3 consecutive denies → auto switches `llm` to `rules`
- **Circuit breaker**: 5 LLM-classifier errors / 10min → auto fallback
- **Always-allow rules** persisted to `~/.kodax/auto-rules.jsonc` with pattern matching at broker layer
- **Risk assessment**: tool name + input keys scanned for dangerous patterns (rm -rf, sudo, fork bomb, etc); typed-confirm modal for high-risk tools
- **Plan mode hard-block** via `planModeBlockCheck` predicate passed to KodaX runtime; `exit_plan_mode` LLM-initiated escalation **always rejected** (user must manually switch mode)

#### AGENTS.md context

- Loader walks `~/.kodax/AGENTS.md` + `<project>/AGENTS.md` (KodaX SDK `loadAgentsFiles`)
- Popout viewer with file tab switcher + Edit mode (textarea + Save / Cancel + character counter)
- Create Global / Create Project buttons appear when respective scope is absent
- Atomic writeback (tmp → rename, 0o600 perms)

#### Skills + markdown agents

- Skill discovery from `~/.kodax/skills/`, `<project>/.kodax/skills/`, plugin paths, builtin paths
- Slash popover lists user-invocable skills alongside built-in commands
- Skill invocation via SDK `SkillRegistry.invoke` returning resolved prompt → injected into conversation
- **`!`cmd`` dynamic context** routed through Space's permission broker (each shell command requires user approval; shell-spawn with PATH-only env, 30s timeout, 1MB stdout cap)
- **Markdown agent discovery** (FEATURE_197) from `~/.kodax/agents/*.md` and `<project>/.kodax/agents/*.md`; provenance dots in picker UI + failed-file banner

#### MCP server lifecycle

- Read-only listing (`mcp.discover`) of servers from `~/.kodax/config.json` + `<project>/.kodax/config.json` with merge precedence
- Manager singleton (`mcp.servers`) exposing runtime status (idle / connecting / ready / error / disabled) + tool / resource / prompt counts + lastError + cachedAt
- Start / Stop buttons per server; lazy-connect on demand
- Expandable Tools list per server (capability descriptors with id + name + description)
- Reload config (dispose + reconstruct manager) for live edits to `~/.kodax/config.json`
- Concurrent-init race protection via in-flight promise guard
- Dispose hook on app quit (stdio transport children released)

#### Session management (FEATURE_033 + FEATURE_038)

- **Fork**: branch from any turn into a child session (in-memory metadata + disk lineage via SDK `forkSession`)
- **Rewind**: roll back active entry; renderer truncates event buffer
- **Delete**: graceful in-flight cancel + disk delete
- **Rename**: inline edit (double-click session title)
- **In-memory + persisted unified view**: `session.list` merges live and disk sessions; on-click resume loads disk via lazy `tryResume`
- **/status** command lists sibling KodaX peer instances (multi-window awareness via SDK `listRunningSessions`)

#### Welcome dashboard

- Sessions / messages / tokens / streak / heatmap stats
- 26-week activity heatmap (today-anchored, no trailing column bug)
- Favorite model with provider sub-label
- 30-day commit bar chart per project
- Git stats per project (commits / files changed / lines added/deleted / contributors / current branch)
- Tabs: Overview / Models / Project

#### Diagnostics

- **FileTracingProcessor** opt-in via `SPACE_TRACE_DIR` env (writes JSONL spans for offline analysis)
- **Application menu**: View (Reload / Toggle DevTools / Zoom / Fullscreen) + Window (Minimize / Close); DevTools no longer auto-opens (opt-in via `SPACE_AUTO_DEVTOOLS=1`)
- **Themes**: dark / light / system (Ctrl+Shift+T cycles), synced to OS titlebar overlay on Windows
- **Hover-prefetch** of session history on Recents items
- **Plan-mode auto-toggle** of right sidebar based on todo list state

#### Platform packaging (FEATURE_010)

- **Windows**: NSIS installer (`KodaX-Space-Setup-${version}.exe`)
- **macOS**: DMG for x64 + arm64 (universal-build via electron-builder)
- **Linux**: AppImage (portable) + deb (apt-installable)
- **Auto-update manifests** (`latest*.yml`) uploaded as release artifacts; no update server configured in v0.1.0
- **Cross-platform smoke check** (`smoke-pack.mjs`) validates installer existence, size cap (< 200MB), and asar contents

### Fixed

Pre-release internal review cycles addressed across ~20 review batches; representative items included:

- Atomic `prependSessionHistory` store action eliminated history-restore race that re-ordered messages when user sent during IPC wait
- StashNotice tool-result scan continues past non-write tool results instead of early-exiting at the first one
- AtPathPopover Esc actually closes (dismissed-key state tracks per `@token`)
- AtPathPopover 120ms debounce on per-keystroke `project.fileSearch` IPC
- Project file walker explicitly skips symlinks to prevent monorepo cycle infinite-loop
- McpManager concurrent-init race wrapped with in-flight promise guard
- RetryBanner countdown actually decrements (was recomputing `retryAt` per render)
- Skill `!`cmd`` dynamic context routed through Space permission broker instead of blanket refuse; shell-spawned with PATH-only env + 30s timeout + 1MB stdout cap
- WelcomeDashboard decoupled from `eventsBySession` (subscribes to derived `tokensBySession` slice) — background streaming no longer triggers full dashboard recompute
- `loadKodaxUserDefaults` cached at module level (was hit on every `session.list` call)
- `loadPersistedSession` 5-entry LRU cache with auto-invalidation on fork / rewind / delete
- Main startup `hydrateShellEnv` + `probeKodaxSdk` + `probeSkillRegistry` parallelized (saves 300-800ms to window-visible)
- Cancel button force-emits `session_error` so spinner doesn't hang
- Restored sessions ref moved to module-level Set (survives HMR / Shell remount)
- `/model` autocomplete with did-you-mean + truncated display for large model lists (OpenRouter-style 200+)
- `project.gitDiff` distinguishes "no changes" from "git command failed" via explicit `error` field

### Known limitations

- **No code signing**: Windows SmartScreen and macOS Gatekeeper will warn on first launch. See the release body for documented workaround. Signing tracked as FEATURE_027 for v0.1.5+.
- **No auto-update server**: `latest*.yml` manifests are uploaded but no update server is configured. Users must manually download the new release for upgrades.
- **No PTY terminal**: TerminalPanel shows bash tool history (KodaX-invoked commands), not an interactive shell. A real PTY is tracked for v0.1.x+.
- **Exit-plan-mode**: LLM-initiated plan mode escalation is unconditionally rejected. User must manually switch the Mode selector to `accept-edits` or `auto` to execute the plan. This is intentional — preserves the trust boundary that LLM cannot escalate its own permissions.
- **MCP project-scope servers**: McpManager currently only loads global `~/.kodax/config.json`. Project-level MCP servers (`<project>/.kodax/config.json`) are visible via `mcp.discover` but not actually managed.
- **No SDK-driven cost ($) display**: `/cost` shows token totals only. Real dollar amounts would require integrating SDK `calculateCost` + per-provider rate cards; deferred.
- **TypeScript errors don't block release CI**: `typecheck` is `continue-on-error: true` in the release workflow; manually verify locally before tagging.
