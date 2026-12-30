# ADR-016: Per-Session Wiki Read Isolation via `tool:before` Guard (Pending SDK `deniedReadRoots`)

- **Status**: Accepted
- **Date**: 2026-12-28
- **Related**: [F154 LLM Wiki](../features/v0.2.6.md), [ADR-012](ADR-012-partner-is-a-session-policy-preset.md)

## Context

F154 (LLM Wiki) originally implemented project-level mounting via two mechanisms:

1. Injecting `## Mounted Knowledge Wikis` into `session.policy.prompt.context`.
2. Syncing `writableRoots` and `readOnlyRoots` via `session.settings.update`.

In KodaX SDK (`FEATURE_327`), `readOnlyRoots` only blocks writes and explicitly permits reads, and file/search tools (`read`, `glob`, `grep`, `code_search`, `script_exec`) restrict only credential files by default. Combined with a readable `<KODAX_HOME>/space/wikis.json`, a predictable `<KODAX_HOME>/wikis/` directory, a globally visible `wiki` Skill, and two bugs in `session-sync.ts` (reading `session.get` instead of `session.policy.get`, and skipping policy reconciliation after restart), an agent in a project with **0 mounted wikis**—or in a new session after unmounting—could discover and read unmounted or provider-restricted wikis.

## Decision

1. **Fix session policy synchronization in Space**: `WikiSessionSyncCoordinator` reads existing policy via `session.policy.get` (not `session.get`), updates regular sessions via conditional prompt-only `session.policy.update` (`ifPrompt`) so existing session leases are never rebound, reconciles unknown/restarted sessions once on first touch and forces verification on project mount changes, while remaining 0-RPC on steady-state turns.
2. **Enforce per-session wiki read isolation in Space's trusted Host extension (`resources/space-builtins.mjs`) via `api.hook('tool:before', ...)`** backed by an atomic, stat-cached snapshot at `<KODAX_HOME>/space/wiki-session-access.json`:
   - Preserves KodaX SDK's native `credentialOnlySearch` ripgrep fast path (unlike a global `path:read` hook).
   - Space-managed chat sessions record their effective `allowedRoots` (after mount and Provider allowlist filtering); `temporary: true` maintenance sessions allow only their target wiki and clean up their entry on exit.
   - Sessions absent from `wiki-session-access.json` (e.g., `kodax` CLI sessions sharing the same Host) are completely untouched.
   - For Space-managed sessions, `tool:before` blocks file, search, code-analysis, and `bash` tool calls (`read`/`glob`/`grep`/`code_search`/`write`/`edit`/`multi_edit`/`delete`/`insert_after_anchor`/`file_outline`/`find_symbol`/`semantic_lookup`/`lsp_*`/`repo_*`/`bash`, including pattern-only `glob` targets) targeting `wikis.json`, `wiki-session-access.json`, `<KODAX_HOME>/wikis/`, any unmounted registered wiki (including via symlinks resolved through `realpathSync`, `~/` and `$HOME`/`%USERPROFILE%`/`$KODAX_HOME` shell paths, `cd` chains, and common inline-script probes), or out-of-workspace directory sweeps enclosing unmounted wikis.
   - Normal workspace searches (`workspaceRoot`) remain unaffected.
3. **Tighten the built-in `wiki` Skill**: explicitly separate `wiki-maintenance` runs from regular chat sessions, and prohibit probing `<KODAX_HOME>/wikis/` or `wikis.json` when no `## Mounted Knowledge Wikis` section is present in regular chat.

## Rejected Alternatives

1. **Registering a global `path:read` extension hook in `space-builtins.mjs`**:
   - Inspecting `@kodax-ai/kodax` (`searchWorker` / `credentialOnlySearch`) confirmed that registering **any** `path:read` extension hook disables `credentialOnlySearch` globally across the shared Host (Coder, Partner, and CLI `kodax`). That downgrades `glob`/`grep`/`code_search` from native `ripgrep` `-g !pattern` filtering to per-file Worker-to-Host IPC roundtrips with `realpath` + JS callback on every scanned entry, causing severe search latency regressions on medium/large repositories.
2. **Prompt-only soft isolation**:
   - Fails whenever chat history, memory, or exploratory tool calls (`glob`/`read`/`script_exec`) probe `~/.kodax/space/wikis.json` or `~/.kodax/wikis/`, and cannot back Provider allowlists (F154 Q11/Q21) or UI mount semantics with a real tool-layer boundary.
3. **Blocking all reads outside `workspaceRoot`**:
   - Breaks legitimate Coding Agent workflows (referencing shared libraries, specs, or user-provided external files outside the repo) and conflates knowledge-base isolation with a stricter workspace-only read sandbox.

## Known Boundaries

- `tool:before` covers built-in file, search, code-analysis, and `bash` tools (including inner tool calls invoked through `script_exec`). Static command-line inspection blocks typical shell probes (`cat`/`ls`/`find`/`rg`/`grep`/`Get-Content`/`cd`/inline-script path references) across Windows/macOS/Linux without affecting normal workspace commands, though adversarially obfuscated shell commands remain bounded by OS sandbox and permission settings.
- While `tool:before` preserves the native `credentialOnlySearch` ripgrep fast path (zero per-file IPC inside `searchWorker`), each guarded file/search tool call still executes synchronous `realpathSync` checks on registered wiki roots (~0.3–0.7 ms locally for 0–10 wikis); slow external drives or network-mounted wiki paths could add latency on the shared Host thread. Adding complex symlink-invalidation caching is intentionally deferred until real latency warrants it or SDK `deniedReadRoots` supersedes the hook.
- Unmounting a wiki immediately blocks subsequent reads and clears `wiki-mounts` from `session.policy.prompt`, but cannot erase content already present in earlier messages of an existing conversation; users requiring a clean context should start a new session.

## Revisit / Sunset Condition

When KodaX SDK introduces a business-agnostic **`deniedReadRoots`** session setting—integrated into `searchWorker`'s native `ripgrep` `-g !...` exclusions (preserving zero per-file IPC overhead), all file/search tools and subagents, and macOS/Linux OS sandboxes—Space should forward unmounted wiki roots and `wikis.json` via `session.settings.update({ deniedReadRoots })` and retire the `tool:before` guard and `wiki-session-access.json` snapshot.
