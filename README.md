<p align="center">
  <img src="resources/icon.png" alt="KodaX Space" width="128">
</p>

<h1 align="center">KodaX Space</h1>

<p align="center">
  <b>Provider-neutral, local-first desktop workbench for KodaX coding agents.</b><br>
  Electron + React desktop client for project-aware AI sessions, review surfaces, workflow visibility, MCP, artifacts, memory notes, and the KodaX SDK runtime.
</p>

<p align="center">
  <a href="https://github.com/KodaX-AI-dev/KodaX-Space/releases/latest"><img alt="release" src="https://img.shields.io/github/v/release/KodaX-AI-dev/KodaX-Space?style=flat-square"></a>
  <a href="LICENSE"><img alt="license" src="https://img.shields.io/badge/license-KAI--FCL-orange?style=flat-square"></a>
  <a href="https://github.com/KodaX-AI-dev/KodaX-Space/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/KodaX-AI-dev/KodaX-Space/ci.yml?style=flat-square&label=ci"></a>
  <img alt="KodaX SDK" src="https://img.shields.io/badge/KodaX_SDK-0.7.97-2ea44f?style=flat-square">
  <img alt="platforms" src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-34495e?style=flat-square">
</p>

<p align="center">
  <a href="#quick-start">Quick Start</a> ·
  <a href="#why-kodax-space">Why KodaX Space</a> ·
  <a href="#current-source-baseline">Current Source Baseline</a> ·
  <a href="#development">Development</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="README_CN.md">中文 README</a>
</p>

---

## Quick Start

### Download a release

Stable release: [`v0.1.47`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47), the first stable release of the 0.1.47 line, on stable KodaX `0.7.97`; its gates are recorded in the [release record](docs/releases/v0.1.47-release-readiness.md) and its publication in the [verification record](docs/releases/v0.1.47-release-verification.md). The previous stable release is [`v0.1.46`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46).

| Platform | Package                                                                                   |
| -------- | ----------------------------------------------------------------------------------------- |
| Windows  | NSIS `Setup.exe`, `Portable.exe`, plus zipped fallbacks                                   |
| macOS    | Intel / Apple Silicon `.dmg`                                                              |
| Linux    | `AppImage` and `.deb`, x64 (`x86_64` / `amd64`) and arm64 (`arm64`), built for glibc 2.28 |

From 0.1.47-rc.7, file names state the system: `KodaX-Space-<version>-windows-x64-Setup.exe`, `-macos-arm64.dmg`, `-linux-x86_64.AppImage`, and so on.

Windows builds remain unsigned; macOS bundles use ad-hoc signing without Developer ID or notarization. On first launch, Windows SmartScreen or macOS Gatekeeper may ask for manual confirmation. Only install builds from a trusted KodaX-AI distribution channel.

### Run from source

```bash
git clone https://github.com/KodaX-AI-dev/KodaX-Space.git
cd KodaX-Space
npm install --include=dev
npm run dev
```

`npm run dev` starts the Vite renderer, the bundled Electron main process, and the KodaX runtime integration used by the desktop client.

---

## Why KodaX Space

<table>
  <tr>
    <td width="33%" valign="top">
      <h3>Local-first desktop shell</h3>
      Project state, sessions, preferences, MCP configuration, skills, and artifacts are centered on the user's machine and shared with the wider KodaX ecosystem.
    </td>
    <td width="33%" valign="top">
      <h3>Provider neutrality</h3>
      Space consumes KodaX provider aliases and custom OpenAI/Anthropic-compatible providers instead of binding the desktop experience to one model vendor.
    </td>
    <td width="33%" valign="top">
      <h3>Task-oriented UI</h3>
      The Environment Hub, Task Dock, review workspace, artifact workspace, terminal, and floating-surface policy separate status, evidence, review, and decisions.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h3>KodaX SDK native surface</h3>
      Space uses the KodaX Runtime daemon for shared Coder sessions and keeps Partner plus explicit host-provider integrations in Electron main, all through published KodaX contracts.
    </td>
    <td valign="top">
      <h3>Governed automation</h3>
      Permission modes, inline ask-user cards in the conversation stream, permission-protected credential files and explicit source selection, trusted IPC schemas, and local license gates keep agent work visible and reviewable.
    </td>
    <td valign="top">
      <h3>Rich project context</h3>
      Built-in terminal tabs, PDF/docx/xlsx preview, image input, workflow panels, memory notes, and scoped Markdown agents help long sessions stay inspectable.
    </td>
  </tr>
</table>

## Current Source Baseline

**The current source is Space 0.1.47, the first stable release of the 0.1.47 line, and pins the published stable KodaX `0.7.97` exactly (0.7.97: a custom provider can inherit a built-in provider through `baseProvider`, so a second API key for an official endpoint gets that provider's model list, context and output limits, reasoning settings, cache capabilities, cost rates and wire details when the protocol and the normalized Base URL are the official ones; Session-view retry, recovery, rate-limit and auto-compact notices stay ahead of the thinking and answer of their attempt; the Windows shell is hardened (`-EncodedCommand` and a fail-closed `cmd.exe`); a deterministic loop circuit breaker blocks the fifth identical tool call, and `RUNAWAY_STREAM` aborts a repetitive stream; `read` refuses local images on a text-only model; KodaX state-directory names match only at the top level of the data directory; and a sandboxed command cannot read `auth.json`, `mcp-tokens/` or `mcp-clients/`; rc.11: on Windows the Host runs its native helpers in place from the install folder, from the shipped, hash-checked `kodax-windows-sandbox.exe`, and no longer copies a host-only image into `%LOCALAPPDATA%\KodaXNativeArtifactsV3` at startup — only the copy a sandbox account runs still lives there; a native helper failure names its cause with one of four non-retryable codes (`native_artifact_missing`, `native_artifact_removed_after_provision`, `native_artifact_provision_access_denied`, `native_artifact_cache_path_unsupported`) instead of a generic "unavailable" message; `kodax-windows-sandbox.exe` carries version information and an `asInvoker` manifest, and a Windows profile moved to another disk with a junction works; rc.10: Full access asks only before deleting an important folder — a recursive deletion of the filesystem or a drive root, a top-level folder of a drive or of the home folder, the home folder, or the project or a folder above it, or a glob such as `rm *` that empties one of them — and writes `extensions/` and `integrations/` without asking, while `mkfs`, `dd` to a device, fork bombs and deeper deletions outside the project no longer ask; the Host applies the Auto reviewer model from `~/.kodax/config.json` as each session's default; MiniMax Coding adds MiniMax-M4 and drops M3 and M2.7; a very short provider API key no longer splits one streamed reply into many; rc.7: a write to KodaX's own state asks one call at a time in Accept edits and Auto, an A2A service that cannot start shows under integration health instead of holding Host startup, and a per-user Windows install keeps a working sandbox because the readiness check runs in the shell's own folder; rc.6: the AMA work budget counts model turns of a Run and its sub-agents instead of tool calls, and a daemon response over 8 MiB fails only that request instead of closing the connection; rc.5: request images over 8000 px on a side are scaled, and a history the provider keeps rejecting can be continued in a new Session without a model call). Shipping with 0.1.47: the Custom Provider form has an optional "Inherit built-in provider" field with a preset for each official endpoint that fills in its protocol, Base URL and default model, `provider.list` resolves the inherited model list without freezing it when the form is edited, and the built-in `mimo-coding` provider speaks the OpenAI-compatible protocol. KodaX 0.7.97 lists three open items that ship with it: a Run ended by the loop circuit breaker shows as normally finished without a notice naming the blocker, a tool outside the SDK's built-in list (including the tools Space adds) never resets its counter, and automatic compaction sends its summary instruction only through the provider's ephemeral suffix (SDK Issues 480–482). Shipping with rc.11: a native helper or sandbox cache failure gets no automatic retry, keeps the real helper error after paths are redacted (install folders with spaces included), and shows a hint for its code in the startup banner and in Windows sandbox setup; a fresh profile decides whether it may adopt credentials stored by an older version before the workspace window opens, so a slow machine no longer makes the first start read the OS keyring. Shipping with rc.10: the Full access mode descriptions (Coder and Partner) state the narrowed ask, and the in-app manual says where to set the reviewer model and which MiniMax models remain. Shipping with rc.9: Space trusts the rotated production license key `kai-prod-2026-q4` next to `kai-prod-2026-q3`, so licenses signed by either key verify offline; Settings → Skills has "Open folder", "Install from folder…" and "Install from ZIP…" under both the user and project skills folders — "Open folder" creates the folder when missing and opens it in the file manager so a skill folder can simply be copied in, and the install dialogs start in Downloads. Shipping with rc.8: when the selected model does not accept image input, the composer warns as soon as an image is attached (sending is not blocked), and sending images to a text-only model is refused cleanly with the draft and images restored and no unsent bubble left behind; ambiguous send failures stay hidden once saved history is loaded, undelivered interrupts and withdrawn queued inputs with images keep their send-time place instead of moving below later turns, and local command notices such as `/status` stay above messages queued after them. Shipping with rc.7: files copied in the file manager paste into the composer as references, exactly like dragged files (project files as `@path`, other files as file links, images as inline images, up to 32), release file names state their system and CPU (`KodaX-Space-<version>-windows-x64-Setup.exe`, `-macos-arm64.dmg`, `-linux-arm64.AppImage`), and a slow Linux AppImage start no longer stays on the startup screen (Issue 264). Shipping with rc.5: Results lists the files the session's runs changed in the project (F151), the transcript timeline shows each row's own icon instead of a coloured dot, custom providers have an optional image pixel cap, the File Viewer toolbar opens and reveals project files, and Linux arm64 `AppImage` and `deb` packages join the x64 ones (F150). Space 0.1.47-rc.6 shipped F152: archived projects and tasks leave the sidebar for a Settings "Archived" page (search, type and project filters, open, unarchive, delete) reached from an always-visible sidebar footer entry and the archive notice's "View" action, and the live Run mark is the timeline rail's last node. A follow-up keeps the sidebar footer's Archived and Settings entries readable in a narrow sidebar (icons only), restyles the title bar brand, and stops a collapsed project's attention mark from counting pinned tasks. rc.4 (Windows sandbox setup asks for UAC once, survives a late approval and reports its progress and failure reasons while running in a separate process; MCP tools a server declares read-only run without asking in Plan and Accept edits, MCP calls can be cancelled, the Windows sandbox helper is provisioned without PowerShell, and video review works when ffmpeg is installed at a fixed location). rc.2 (RepoIntel defaults to the git tools `repo_overview` / `changed_scope` / `changed_diff`, the semantic index is opt-in with `repoIntelligenceMode` `full` or `light`, switching models no longer leaks thinking into replies, and `glm-5.4` is listed). rc.1 (a finished Run no longer leaves tool cards reading “running”, including calls an extension makes internally, and reopening an older Session removes such leftovers; the model catalog adds Claude Fable 5.2, GPT-6.x, Qwen3.8, GLM-5.3-highspeed and MiMo v2.6). beta.13 (a send refused while a Session recovers says so instead of showing a Host error; a Skill run saves the user's exact words; Session reads stay fast with thousands of Sessions). beta.12 gave every Stop a final result, recovers a Session whose sub-agent state was not saved in the background and shows the Provider's error text for failed Runs. beta.11 keeps a failed Run's error in the conversation, loads older history pages while a Run is working and runs packaged builtin Skills from `app.asar.unpacked`; beta.10 added the merged queued messages, the data copy to a new location and steer withdrawal.** See the [beta.9 adaptation](docs/releases/kodax-beta9-space-adaptation.md), the [beta.8 adaptation](docs/releases/kodax-beta8-space-adaptation.md), the [beta.7 adaptation](docs/releases/kodax-beta7-space-adaptation.md) and the earlier [beta.4](docs/releases/kodax-beta4-space-adaptation.md) / [beta.3](docs/releases/kodax-beta3-space-adaptation.md) / [beta.2](docs/releases/kodax-beta2-space-adaptation.md) integration records. The published Space `0.1.47-alpha.4` uses the original beta.1 build; its [qualification](docs/releases/v0.1.47-alpha.4-release-readiness.md) records that release. Root and Desktop resolve the same SDK; the lockfile and package gates verify the Registry bytes.

- Shared Coder uses the public SDK input, current-view, history/search, statistics and lifecycle contracts. Current and historical windows stay separate; image, long-body, tool and Artifact identities survive refresh without duplicate conversation assembly.
- New Coder sessions remain drafts until their first accepted input is saved. Old empty records are hidden only after complete SDK history proves them empty; files and recoverable state remain. Sidebar recency follows actual messages rather than settings or metadata writes.
- SDK and Host capabilities are checked independently, including `productClient:1`, `sessionDrafts:1`, `sandboxRuntime:11`, `runtimeAutoModeGuardrail:6`, `sharedSessionSettings:2` and `effectiveConfig:1`; the Host also requires `providerCredentialBroker:2`. SemVer never substitutes for negotiation.
- Space product questions use `space_manual`; `kodax_manual` retains SDK/CLI mechanisms. The SDK now declares `relationship_scan.depth` as an integer range, fixing the Gemini tool-schema incompatibility without a client patch.
- Live Sidecar Verifier and `/verifier-log` are retired. Stall logging and historical records remain; evidence-based checks use tools and `visual-review`. The optional `@kodax-ai/artifacts` package remains unpublished; this release does not claim a new PPT tool.

Existing sandbox, credential and exit boundaries remain in effect. macOS ad-hoc builds remain unnotarized and require a manual DMG update. Partner uses the shared Host in Agent mode, bundled library and explicit external-account acceptance limits.

See [release record](docs/releases/v0.1.47-release-readiness.md), [version design](docs/features/v0.1.47.md), [user manual](docs/USER_MANUAL.zh-CN.md) and [capability ledger](docs/KODAX_CAPABILITY_LEDGER.md).

## Current Release

The latest stable release is [`v0.1.47`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.47), published on 2026-12-10 with stable KodaX `0.7.97`. It is the first stable release of the 0.1.47 line and carries every contract and fix of its rc.1 to rc.11 candidates; [CHANGELOG](CHANGELOG.md) lists each of them. Source readiness alone does not establish publication: the tag is pushed only after the `ci` and `build` runs of the same commit have passed, and the release workflow checks them again before it publishes.

The previous stable release is [`v0.1.46`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.46) (2026-10-06, KodaX `0.7.96`), which stays available as a historical release.

The earlier Partner beta.3 Release was withdrawn; its tag and acceptance records remain historical. Later stable builds retain the existing Partner integration.

## Previous Releases

**v0.1.34 - Runtime Safety and Desktop Lifecycle Hardening**

Released on 2026-07-30 as [`v0.1.34`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.34), with package version `0.1.34` aligned to the exact npm-published KodaX 0.7.78 package. The required `main`, four-platform preflight, and tagged release workflows all passed; the complete evidence and published artifact digests are recorded in the release-readiness document.

| Area               | Summary                                                                                                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Runtime safety     | Explicit capability negotiation adds orphan exit, resilient integration configuration, Auto guardrail v4, Skill learning-loop, and bounded sandbox observations without a SemVer-only live gate. |
| Integration health | MCP/A2A/Extension last-known-good state, watcher/revision/reload diagnostics, transactional Space MCP swaps, and reload-result truth keep optional failures optional.                            |
| Desktop lifecycle  | Real Windows/macOS/Linux exit drains admission and stops Runtime or restores Space; Space-started orphan daemons gain a scoped 30-second idle grace.                                             |
| Packaged execution | ASRT and sandbox helper dependencies resolve from physical resources, while UI labels distinguish sandbox success, ordinary permission fallback, and no sandbox.                                 |
| Startup/history    | One main-owned startup/shutdown overlay removes duplicate loading flashes, and positional replay keeps completed interrupt responses above the next user query.                                  |
| Verification       | Local and GitHub gates are recorded in the versioned readiness document; Issue 133 and F138 limitations remain explicit instead of being described as completed.                                 |

See [CHANGELOG.md](CHANGELOG.md), the [v0.1.34 design](docs/features/v0.1.34.md), and the [v0.1.34 release record](docs/releases/v0.1.34-release-readiness.md).

**v0.1.32 - Shared Coder and Usable Partner Knowledge**

Released: 2026-07-25 as [`v0.1.32`](https://github.com/KodaX-AI-dev/KodaX-Space/releases/tag/v0.1.32), aligned to KodaX 0.7.76. It moved Coder to the shared profile daemon, delivered F122-F124 Partner knowledge/citation grounding, vetted builtins, exact-history UX, and the controllable Windows tray owner. See the [v0.1.32 design](docs/features/v0.1.32.md) and [release record](docs/releases/v0.1.32-release-readiness.md).

**v0.1.31 - Runtime Contract Alignment and Semantic Control**

Released: 2026-07-12 as `v0.1.31`. F116, F055, F069, and F120 shipped together on exact KodaX 0.7.68.

This release adopted the public KodaX Runtime facade as Space's managed-run boundary while preserving explicit Space ownership for product-specific behavior. See the [v0.1.31 design](docs/features/v0.1.31.md) and [F116 implementation record](docs/features/v0.1.31-implementation-plan.md).

**v0.1.30 - External Agent Orchestration Gateway Foundation**

Released: 2026-07-12 as `v0.1.30`.

This release aligns KodaX Space with `@kodax-ai/kodax@0.7.67` and connects its protocol-neutral external-agent substrate to Space's existing live sessions and Workflow host.

| Area                      | Summary                                                                                                                                                                                                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shared dispatch           | Workers and explicit Workflows use one `agentExecutorPlane`, one policy-filtered catalog, opaque `agent_id` routing, and one durable task ledger.                                                       |
| Main-process governance   | Registration writes, policy, credential brokerage, artifact denial/quarantine boundaries, and durable storage stay outside the renderer.                                                                |
| Reference product surface | Runtime Settings manages and preflights registrations; Workflow Launcher selects a live default child target; Task Dock presents lifecycle, audit events, input, cancel, and reconcile actions.         |
| Bilingual acceptance      | The complete Reference Agent surface is localized in English and Simplified Chinese and covered by Electron E2E.                                                                                        |
| Capability honesty        | Runtime-configured A2A is available through the KodaX 0.7.77 Coder daemon after capability negotiation; MCP Tasks and governed HTTP remain hidden until separately delivered adapters pass conformance. |
| KodaX 0.7.67              | Compatibility tests cover Runtime Worker hard-dispose plus external registration, discovery, task start, event handling, and terminal results.                                                          |

See [CHANGELOG.md](CHANGELOG.md), [docs/features/v0.1.30.md](docs/features/v0.1.30.md), and the [F115 External Agent design](docs/features/v0.1.30-external-agents.md) for the full release notes and capability boundary.

**v0.1.29 - Workspace Environment Hub + Task Dock**

Released: 2026-07-08

This release aligns KodaX Space with `@kodax-ai/kodax@0.7.63` and ships the F103 shell redesign. The app now has a compact Environment Hub, a structured right-side Task Dock, and a shared Floating Surface Host for popouts and blocking modals.

| Area                   | Summary                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Environment Hub        | Routes Changes, Location, Branch, Commit/Push, Sources, and Mode/Permission to the correct deeper surfaces.          |
| Task Dock              | Organizes Run, Plan, Agents, Workflow, Changes, Sources, Artifacts, and Context into a persistent task side surface. |
| Floating Surface Host  | Centralizes z-index, backdrop, Escape handling, focus trap/restore, and topmost-surface behavior.                    |
| Memory notes           | Coder-only Memory popout and `/memory` over the KodaX notes the agent keeps (v2 Host `memory.*`).                    |
| Scoped Markdown agents | Enables scoped project agents through the KodaX 0.7.63 runtime path.                                                 |
| Licensing              | KodaX Space 0.1.27+ official KodaX-AI distributions use KAI-FCL or accompanying customer terms.                      |

See [CHANGELOG.md](CHANGELOG.md) and [docs/features/v0.1.29.md](docs/features/v0.1.29.md) for the full release notes.

## Product Surface

| Surface            | Purpose                                                                                                                                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Coder workspace    | Main AI coding session surface, backed by the KodaX SDK runtime, with separate effective-context and cumulative Session-token indicators in current source.                                                                                              |
| Environment Hub    | Compact project/session/environment router for location, branch, changes, sources, and mode context.                                                                                                                                                     |
| Task Dock          | Persistent right-side task surface for run status, plan, agents, workflow, changes, sources, artifacts, and context.                                                                                                                                     |
| Review workspace   | Diff and file-review surface for changes that need inspection.                                                                                                                                                                                           |
| Artifact workspace | Preview, inspect, and export generated artifacts.                                                                                                                                                                                                        |
| Terminal workspace | Real PTY terminal tabs scoped to the selected project.                                                                                                                                                                                                   |
| MCP and Skills     | Desktop management and display paths for KodaX MCP servers and skills, plus vetted builtin skills such as `frontend-slides`.                                                                                                                             |
| Memory notes       | Confirm the notes the agent inferred, read any note, and forget the ones that no longer hold.                                                                                                                                                            |
| Partner surface    | Enabled workspace-first knowledge-work surface with Sources, KB, Outputs, checkpointed writes, Office/PDF convenience writers, and local policy/audit controls.                                                                                          |
| External Agents    | KodaX 0.7.78 Runtime-configured Coder Agents use exclusive Actor ownership and unified Actor/Turn tasks; Space Reference Agents retain main-window administration and the durable Task Dock intervention path. MCP Tasks and governed HTTP remain gated. |

## Configuration Model

The `0.1.46-rc.1` candidate bundles the Partner library with Space. On first launch, open **Partner → Plugins** to select an expert and its default method, or connect a supported service with your own account and resource authorization. Disabled, uninstalled, and previously hand-installed packages retain the user's choices. See the [integration and release notes](docs/partner/releases/space-bundled-integration.md) for validation and publication status; Coder sharing is planned separately.

KodaX Space intentionally reuses KodaX ecosystem state where it should, and owns desktop-only state where the UI needs it.

| State                                    | Behavior                                                                                                                                                                                                                                              |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `~/.kodax/config.json`                   | Core provider/model/effort/permission/custom-provider/compaction configuration shared with KodaX. Legacy Auto engine/timing and `sandbox.envPass` inputs are inert and are not written by Space; MCP, A2A, and Extensions are not newly written here. |
| `~/.kodax/integrations/mcp.json`         | Versioned user MCP server declarations shared by CLI/SDK/Space; Settings can migrate the read-only legacy `config.json#mcpServers` fallback without deleting it.                                                                                      |
| `~/.kodax/integrations/extensions.json`  | Versioned trusted filesystem-extension paths. Space loads them only when `KODAX_SPACE_ENABLE_SDK_EXTENSIONS=1`; the default is discovery-only.                                                                                                        |
| `~/.kodax/integrations/a2a.json`         | Versioned Runtime-owned A2A registration configuration.                                                                                                                                                                                               |
| `<project>/.kodax/integrations/mcp.json` | Space project MCP compatibility layer; same-name project servers override the global declaration.                                                                                                                                                     |
| `~/.kodax/sessions/`                     | Shared session history with KodaX CLI/REPL.                                                                                                                                                                                                           |
| `~/.kodax/handoffs/`                     | Desktop handoff inbox for session continuity.                                                                                                                                                                                                         |
| `~/.kodax/skills/` and project skills    | Discovered by the KodaX skills runtime.                                                                                                                                                                                                               |
| API keys                                 | Model keys use permission-protected plaintext SDK auth.json and explicitly selected environment sources. OS storage remains for legacy migration and some connectors/external CLIs.                                                                   |
| `~/.kodax/space/`                        | Space-owned preferences, projects, UI state, and desktop-specific metadata.                                                                                                                                                                           |
| `<profile-root>/runtime/`                | Shared Runtime daemon state and run/event journal; with the default profile this resolves to `~/.kodax/runtime/`.                                                                                                                                     |

## Architecture

KodaX Space is an npm workspace monorepo with an Electron main process, a sandboxed React renderer, and shared IPC/UI packages.

```text
KodaX-Space/
├── apps/
│   └── desktop/
│       ├── electron/          # Electron main, preload, IPC handlers, KodaX host integration
│       └── renderer/          # React UI, shell, features, stores, visual surfaces
├── packages/
│   ├── space-ipc-schema/      # zod schemas for renderer <-> main IPC contracts
│   └── space-ui-kit/          # shared UI primitives
├── docs/                      # PRD, HLD, ADR, feature notes, manuals, ledgers
├── e2e/ and tests/            # Playwright and integration coverage
├── scripts/                   # dev, build, packaging, smoke helpers
└── resources/                 # app icon and license policy resources
```

Key technical choices:

| Layer                 | Choice                                                                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Shell                 | Electron 42                                                                                                                                                                                                                                      |
| Renderer              | React 19, Vite, TypeScript, Zustand                                                                                                                                                                                                              |
| UI/runtime separation | Renderer has no direct LLM/tool execution; privileged work stays in Electron main.                                                                                                                                                               |
| KodaX integration     | Coder and Partner use the SDK shared Host through public Product Client contracts. Coder defaults to Coding; Partner uses Agent with trusted business bindings. Electron main owns product tools and authorization, not a second Session writer. |
| IPC                   | zod-validated contracts from `@kodax-space/space-ipc-schema`.                                                                                                                                                                                    |
| Terminal              | xterm.js + node-pty.                                                                                                                                                                                                                             |
| Preview               | Monaco, pdfjs, mammoth/docx, SheetJS/xlsx.                                                                                                                                                                                                       |
| Tests                 | Node test runner, Playwright, typecheck, smoke packaging checks.                                                                                                                                                                                 |

## Development

Use Node.js 22.12 or newer. The repository pins Node 22.23.1 in `.nvmrc`, and CI reads the same file.

```bash
# Install dependencies
npm install --include=dev

# Start Vite + Electron in development mode
npm run dev

# Typecheck Electron main, renderer, and workspace packages
npm run typecheck

# Run workspace unit tests
npm test

# Build renderer + main + workspace packages without packaging installers
npm run build:smoke

# Package installers
npm run build:win
npm run build:mac
npm run build:linux

# Validate packaged output
npm run smoke:pack
```

Useful focused commands:

```bash
npm test -w @kodax-space/desktop
npm test -w @kodax-space/space-ipc-schema
npm run e2e
npm run e2e:headed
```

## Documentation

| Document                                                                                                         | Purpose                                                                                  |
| ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [README_CN.md](README_CN.md)                                                                                     | Chinese README.                                                                          |
| [CONTRIBUTING.md](CONTRIBUTING.md)                                                                               | Contribution boundaries, validation, and documentation requirements.                     |
| [docs/README.md](docs/README.md)                                                                                 | Documentation hub and current-vs-historical document map.                                |
| [docs/USER_MANUAL.zh-CN.md](docs/USER_MANUAL.zh-CN.md)                                                           | Illustrated Chinese manual for the v0.1.45 release baseline.                             |
| [docs/USAGE.md](docs/USAGE.md)                                                                                   | Source launch, profiles, Runtime Host, testing, packaging, and troubleshooting.          |
| [docs/BUILTIN_SKILLS.md](docs/BUILTIN_SKILLS.md)                                                                 | Builtin skill provenance, licensing, update, patch, and package-integrity workflow.      |
| [docs/releases/v0.1.34-release-readiness.md](docs/releases/v0.1.34-release-readiness.md)                         | v0.1.34 gates, production evidence, artifact digests, and known-risk record.             |
| [docs/releases/v0.1.37-release-readiness.md](docs/releases/v0.1.37-release-readiness.md)                         | v0.1.37 gates, KodaX 0.7.83 contract, and release evidence.                              |
| [docs/features/v0.1.45.md](docs/features/v0.1.45.md)                                                             | v0.1.45 inline ask-user cards and KodaX 0.7.95 boundary.                                 |
| [docs/releases/v0.1.45-release-readiness.md](docs/releases/v0.1.45-release-readiness.md)                         | v0.1.45 gates, exact KodaX 0.7.95 contract, and release evidence.                        |
| [docs/test-guides/ISSUE_193_v0.1.45_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_193_v0.1.45_REGRESSION_GUIDE.md) | v0.1.45 causal order and Sidecar/Interrupt refresh recovery coverage.                    |
| [docs/test-guides/ISSUE_196_v0.1.45_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_196_v0.1.45_REGRESSION_GUIDE.md) | v0.1.45 Session history, queue, status, loading, and compaction coverage.                |
| [docs/test-guides/ISSUE_197_v0.1.45_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_197_v0.1.45_REGRESSION_GUIDE.md) | v0.1.45 build proxy and shutdown recovery coverage.                                      |
| [docs/features/v0.1.44.md](docs/features/v0.1.44.md)                                                             | Historical v0.1.44 native attention, background settlement, and KodaX 0.7.93 boundary.   |
| [docs/releases/v0.1.44-release-readiness.md](docs/releases/v0.1.44-release-readiness.md)                         | Historical v0.1.44 gates, exact KodaX 0.7.93 contract, and release evidence.             |
| [docs/test-guides/FEATURE_145_v0.1.44_TEST_GUIDE.md](docs/test-guides/FEATURE_145_v0.1.44_TEST_GUIDE.md)         | Historical v0.1.44 native attention badge acceptance coverage.                           |
| [docs/test-guides/ISSUE_189_v0.1.44_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_189_v0.1.44_REGRESSION_GUIDE.md) | Historical v0.1.44 background complete-exit settlement coverage.                         |
| [docs/test-guides/ISSUE_190_v0.1.44_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_190_v0.1.44_REGRESSION_GUIDE.md) | Historical v0.1.44 previous-boot Windows ACL recovery coverage.                          |
| [docs/test-guides/ISSUE_191_v0.1.44_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_191_v0.1.44_REGRESSION_GUIDE.md) | Historical v0.1.44 external-task empty and retry state coverage.                         |
| [docs/test-guides/ISSUE_192_v0.1.44_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_192_v0.1.44_REGRESSION_GUIDE.md) | Historical v0.1.44 quiet safe-exit notification coverage.                                |
| [docs/features/v0.1.43.md](docs/features/v0.1.43.md)                                                             | v0.1.43 Runtime exit, KodaX 0.7.92, sandbox v4, and release boundary.                    |
| [docs/releases/v0.1.43-release-readiness.md](docs/releases/v0.1.43-release-readiness.md)                         | v0.1.43 gates, exact KodaX 0.7.92 contract, and release evidence.                        |
| [docs/test-guides/ISSUE_188_v0.1.43_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_188_v0.1.43_REGRESSION_GUIDE.md) | v0.1.43 complete-exit settlement and recovery coverage.                                  |
| [docs/test-guides/ISSUE_256_v0.1.43_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_256_v0.1.43_REGRESSION_GUIDE.md) | v0.1.43 sandbox v4 / crash-outcome v2 filesystem-effect coverage.                        |
| [docs/features/v0.1.42.md](docs/features/v0.1.42.md)                                                             | Historical v0.1.42 causal transcript, KodaX 0.7.89, and release boundary.                |
| [docs/releases/v0.1.42-release-readiness.md](docs/releases/v0.1.42-release-readiness.md)                         | Historical v0.1.42 gates, exact KodaX 0.7.89 contract, and release evidence.             |
| [docs/test-guides/ISSUE_182_v0.1.42_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_182_v0.1.42_REGRESSION_GUIDE.md) | v0.1.42 canonical/live ordering regression coverage.                                     |
| [docs/test-guides/ISSUE_183_v0.1.42_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_183_v0.1.42_REGRESSION_GUIDE.md) | v0.1.42 terminal owner reconciliation coverage.                                          |
| [docs/test-guides/ISSUE_184_v0.1.42_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_184_v0.1.42_REGRESSION_GUIDE.md) | v0.1.42 continued-Run projection coverage.                                               |
| [docs/test-guides/ISSUE_185_v0.1.42_REGRESSION_GUIDE.md](docs/test-guides/ISSUE_185_v0.1.42_REGRESSION_GUIDE.md) | v0.1.42 completion notification and Actor v2 coverage.                                   |
| [docs/features/v0.1.40.md](docs/features/v0.1.40.md)                                                             | v0.1.40 maintenance scope and KodaX 0.7.86 sandbox boundary.                             |
| [docs/releases/v0.1.40-release-readiness.md](docs/releases/v0.1.40-release-readiness.md)                         | v0.1.40 gates, KodaX 0.7.86 contract, and release evidence.                              |
| [docs/features/v0.1.39.md](docs/features/v0.1.39.md)                                                             | Historical v0.1.39 scope and KodaX 0.7.85 boundary.                                      |
| [docs/releases/v0.1.39-release-readiness.md](docs/releases/v0.1.39-release-readiness.md)                         | Historical v0.1.39 gates, KodaX 0.7.85 contract, and release evidence.                   |
| [docs/features/v0.1.38.md](docs/features/v0.1.38.md)                                                             | Historical v0.1.38 maintenance scope and KodaX 0.7.84 boundary.                          |
| [docs/releases/v0.1.38-release-readiness.md](docs/releases/v0.1.38-release-readiness.md)                         | Historical v0.1.38 gates, KodaX 0.7.84 contract, and release evidence.                   |
| [docs/CODING_AGENT_BEGINNER_BEST_PRACTICES.zh-CN.md](docs/CODING_AGENT_BEGINNER_BEST_PRACTICES.zh-CN.md)         | Chinese beginner guide for coding-agent practice in software and microservice workflows. |
| [docs/PRD.md](docs/PRD.md)                                                                                       | Product requirements and product positioning.                                            |
| [docs/HLD.md](docs/HLD.md)                                                                                       | High-level architecture and system design.                                               |
| [docs/ADR/](docs/ADR/)                                                                                           | Architecture decision records.                                                           |
| [docs/FEATURE_LIST.md](docs/FEATURE_LIST.md)                                                                     | Feature ledger, roadmap, and release planning status.                                    |
| [docs/FEATURES_ARCHIVED.md](docs/FEATURES_ARCHIVED.md)                                                           | Archived release index, reviewed-out decisions, and reopen gates.                        |
| [docs/KODAX_CAPABILITY_LEDGER.md](docs/KODAX_CAPABILITY_LEDGER.md)                                               | KodaX SDK capability consumption and fallback notes.                                     |
| [CHANGELOG.md](CHANGELOG.md)                                                                                     | Release history.                                                                         |

## Roadmap

Near-term planned work is tracked in [docs/FEATURE_LIST.md](docs/FEATURE_LIST.md). Current highlights:

| Lane              | Focus                                                                                                                                                                                                                                                                                  |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `v0.1.32`         | Published shared-daemon Coder, Partner project knowledge/citations, vetted builtins, exact-history UX, Windows icon/tray, and release hardening.                                                                                                                                       |
| `v0.1.33`         | Corrected KodaX 0.7.77 release with safe Daemon/Embedded selection, conversation file actions, attachment/context fixes, and packaged Runtime gates.                                                                                                                                   |
| `v0.1.34`         | KodaX 0.7.78 Runtime safety, resilient integrations, visible complete exit, packaged sandbox helpers, startup UX, and history replay hardening.                                                                                                                                        |
| `v0.1.35`         | Published KodaX 0.7.80, durable managed-Run negotiation, session-history integrity, Auto timeout defaults, and the matching manual/test contract.                                                                                                                                      |
| `v0.1.36`         | Session input-admission, history/live reconciliation, renderer recovery, and KodaX 0.7.82 maintenance hardening.                                                                                                                                                                       |
| `v0.1.37`         | KodaX 0.7.83, multi-Session recovery, safe-close relaunch, semantic bootstrap surface, and release documentation alignment.                                                                                                                                                            |
| `v0.1.38`         | KodaX 0.7.84, Agent progress/Stop convergence, Session reactivation recovery, tracked icon packaging, and complete release documentation alignment.                                                                                                                                    |
| `v0.1.39`         | KodaX 0.7.85, Actor settlement convergence, Session journal epoch isolation, unknown Run admission, exact Stop, input deduplication, and complete release documentation alignment.                                                                                                     |
| `v0.1.40`         | KodaX 0.7.86, sandboxRuntime v3, Issue 128 packaged Shell coverage, stale owner recovery, retryable owner cleanup, and complete release documentation alignment.                                                                                                                       |
| `v0.1.42`         | Latest KodaX 0.7.89, Actor settlement convergence v2, causal transcript ownership, Session deletion feedback, permission reason visibility, and complete release documentation alignment.                                                                                              |
| `v0.1.43`         | Latest KodaX 0.7.92, SDK-owned complete-exit settlement, sandboxRuntime v4, crashOutcomeModel v2, live output segments, and complete release documentation alignment.                                                                                                                  |
| `v0.1.44`         | Exact KodaX 0.7.93, F145 native attention, background complete exit, Task Dock/Repointel/history alignment, and recoverable external-task states.                                                                                                                                      |
| `v0.1.45`         | Exact KodaX 0.7.95, inline ask-user/guardrail cards, conversation-history v2, sandbox v5, admitted-Run reconnect recovery, and idempotent single-bubble sends.                                                                                                                         |
| `v0.1.61-v0.1.73` | Bug-fix only (2026-11-29).                                                                                                                                                                                                                                                             |
| `v0.2.x`          | KodaX SDK v2 Host migration with a continuous transcript (`v0.2.0`), then release readiness, localization, governed browser, capabilities shared by Coder and Partner, local automations, native document Skills, memory notes, an LLM Wiki knowledge base and verified presentations. |

Remote runners, notebooks, knowledge graphs, vector retrieval, desktop screen automation, and unshipped External Agent adapters are reopen-gated watchlist items, not committed release features.

## License

[KodaX-AI Fair Core License (KAI-FCL)](LICENSE) - Copyright 2026 icetomoyo.

KAI-FCL is source-available / fair-core, not OSI open source. Commercial, enterprise, managed deployment, or customer redistribution use requires KodaX-AI authorization and a valid entitlement where required.

KodaX-AI's current official licensing policy is that KodaX Space 0.1.27 and later are provided under KAI-FCL or accompanying KodaX-AI customer terms when distributed by KodaX-AI with that notice. Historical tags, source archives, installers, or other copies already distributed with Apache-2.0 notices remain under Apache-2.0 for those specific copies.
