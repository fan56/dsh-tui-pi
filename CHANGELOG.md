# Changelog

## 3.8.1 (2026-12-29)

### Fixed
- Aligned `ORCHESTRATOR_LIMITS.executorStepCap` with `@aiwayds/dsh-orchestrator` (`min: 0`, `max: 500`, `fallback: 0` for unlimited steps) in `src/orchestrator-config.ts` so saving Orchestrator settings with `executorStepCap: 0` is no longer rejected.

## 3.8.0 (2026-12-28)

### Added
- Incremental O(event) folding for `plugin:timeline/{tree,select,import,import-ready,remove,priority}` records in `OrchestratorStateFold` with turn-isolated `timelinePlanTreeId` binding, session-wide tree storage, group status precedence, weighted progress calculation, `closedCard.timeline` normalization, and `timeline_*` tool summaries.
- Embedded Timeline task trees (segmented `█▓▒░` progress bar, `% (done/total)`, paused/blocked counters, tree connectors, status glyphs, `[id]`, `[P0–P3]`, `[status]` tags, and active/paused/blocked notes) rendered inside both Planner and Executor `OrchestratorPhaseCardComponent` cards with CJK-safe `clipToWidth` before ANSI styling; falls back to Todo checklists when no Timeline is active.
- Timeline progress badge in `OrchestratorDock` and hierarchical Timeline task tree in `OrchestratorInspector`'s Plan tab.
- Matching `orc.dock.timeline`, `orc.card.timelineTitle`, `orc.card.timelinePaused`, and `orc.card.timelineBlocked` entries across all 4 locales (`en`, `zh-CN`, `ja`, `ko`).

## 3.6.0 (2026-12-26)

### Added
- **Upgraded `@earendil-works/pi-tui` from `0.85.1` to `1.12.0`** and adopted new terminal capabilities:
  - **OSC 7501 program status** (`working` / `idle` / `error` / `blocked` for `question` & `permission` / `clear`) via `CanvasTerminal.setProgramStatus()` and `TuiHandle.setProgramStatus()`.
  - **Smooth accelerated mouse-wheel scrolling** (`wheelScrollLines: 'auto'`).
  - **Themed auto-hiding transcript scrollbar** (`borderMuted` track, `accent` thumb) on the primary `ScrollView`.
  - **Clickable `↓ Jump to latest` scroll-to-end indicator** with automatic dark/light foreground contrast against the active theme's accent.
  - **Themed in-transcript search highlights** (`searchMatchStyle`, `searchCurrentMatchStyle`, `searchNavigationButtonStyle`).
  - **`resetTextSelection()`** on `/new`, `/resume`, fork, and remote-watch session switches so stale drag selections never survive a transcript clear.
  - **`capturesViewportInput: true`** on the docked `ask-user` panel so viewport keys (`PgUp`/`PgDn`) route to the active modal.
  - **In-process native clipboard fast path** via `getNativeClipboard()` on platforms where it matches the authoritative selection (Linux Wayland+XWayland sessions continue using `wl-copy`/`wl-paste`).

### Changed
- **Unified confirmation dialogs into `src/confirm-dialog.ts`**: `repair-dialog.ts`, `route-dialog.ts`, `history-fork.ts`, `stop-dialog.ts`, and `preset-dialog.ts` are now thin facades over a single reducer, cached panel component (with a subtle `─` title divider), and `PanelHost` launcher, keeping all existing exports and i18n wording intact.
- **Deduplicated color and text helpers**: exported shared `parseHexRgb()` in `src/theme/palette.ts`, added bounded memoization (`ANSI_CACHE_MAX = 512`) to `ansiFg()`/`ansiBg()` in `src/theme/index.ts`, and reused `lastNonBlankLine()` in `src/session.ts` (removing duplicate `stripAnsi`/`lastBufferLine`).
- **Render-path optimizations for `pi-tui 1.12.0` `ChildLines`**:
  - Added identity-preserving render caches (cleared on `invalidate()` / state / width / theme / locale / icon-set changes) to `PowerlineFooter`, `FooterHint`, `TodosPanel`, settled `ToolPanel`, `FramedOverlay`, `OrchestratorDock`, and `ConfirmDialogPanel`.
  - Converted `CanvasTerminal.write()` from 3 full-string passes to an escape-free fast path plus a single combined `CANVAS_SEQ` regex.
  - Replaced `TranscriptRenderer.relayout()` full conversation replay on resize with O(1) in-place updates for the welcome banner/summary/quote (preserving parsed `Markdown` nodes and `ScrollView` scroll anchors, including after `/new` and `/resume`).
- **UI polish**: contrast-safe Markdown `heading` (`accent` when `>= 4.5:1`, else `fgDefault`), inline `code` (`accent` on `canvasSubtle` with the same contrast guard), `quoteBorder` (`panelBoxBorder`), and subtle `accent` tint on the git branch segment in `CwdBorderEditor`.
- **Compatibility updates for `pi-tui 1.12.0`**: migrated startup theme detection from removed `queryTerminalColorScheme`/`queryTerminalBackgroundColor` to `queryTerminalColors({ timeoutMs: 200, onLateReply })`, forwarded `restoreOnExit()` in `CanvasTerminal`, copied `[...super.render(width)]` in `CwdBorderEditor.render()` before rewriting line 0, and updated `Component.render(width)` annotations to `readonly string[]`.

### Fixed
- **Prevented `RouteDialogPanel` clipping on 24-row terminals**: removed the `maxHeight: '30%'` override so it uses `openConfirmDialog`'s default `'75%'` headroom (18 rows at 24 rows).
- **Hardened OSC 7501 status updates**: guarded optional `deps.tui.terminal?.setProgramStatus?.(...)` in `src/approval.ts` for terminal-less test hosts, and gated `turn/end` error reporting with `!bridge.isReplaying()` + `lastTurnErrored` so `/resume` replays never emit spurious errors and trailing `idle` events never overwrite a turn error status.
- **Pinned non-graphics capabilities in `test/image-blocks.test.mjs`** (restored in `test.after`) so `pnpm test` passes cleanly inside Ghostty, Kitty, iTerm2, and WezTerm.
- Added `test/confirm-dialog.test.mjs` and `test/stability-regression.test.mjs` (bringing the suite to **1,676 tests** across 105 files).

## 3.5.0 (2026-12-23)

### Changed
- **Session retention is now OFF by default** (#33). Since it shipped, the
  startup janitor ran with no configuration at all and physically removed
  session directories with `fs.rm(recursive, force)`; the sweep scope is the
  entire `~/.dsh/sessions` tree, not just the active profile's sessions, and
  deletion is irreversible. 2.30.0's changelog announced 300 kept / 90 days /
  72h idle, but only `RETENTION_MAX_COUNT` was actually changed — the age
  and idle constants stayed at 30 days / 24h, so default-config users could
  lose sessions a month old (reported in #33). The janitor now only runs
  when explicitly enabled: nothing is deleted and no projection-cache records
  are swept by default.

### Fixed
- **Shipped retention defaults now match the documented policy**: 300 kept,
  90 days, 72h idle guard (`RETENTION_MAX_AGE_DAYS` 30→90,
  `RETENTION_MIN_IDLE_HOURS` 24→72; `RETENTION_MAX_COUNT` was already 300).
  Tests now pin all three numbers directly instead of interpolating the
  constants, and `resolveRetentionConfig({})` asserts the concrete
  300 / 90 / 72 values with `enabled: false`.

### Added
- **`retention.enabled` boolean setting** (schema default `false`, set in
  the `dsh-tui` entry of the profile's `cordis.patch.yml`). `true` enables the clean-up; `false` disables it and wins
  over every numeric knob. When omitted, the clean-up turns on only if at
  least one numeric key is explicitly configured with a valid value
  (settings or `DSH_TUI_RETENTION_*` env); invalid values retry the existing
  notice-and-fallback path and an invalid `enabled` counts as off.
  `maxCount <= 0` still forces the whole pass off. No new environment
  variable was added.

### Migration
- Users who already configured `retention.maxCount`, `retention.maxAgeDays`
  or `retention.minIdleHours` (or the matching `DSH_TUI_RETENTION_*` env
  vars) are unaffected: an explicit valid numeric key still enables the
  clean-up, so existing configs keep cleaning with their configured values.
- Users who relied on the old default-on behavior with no `retention.*`
  configuration must add `retention.enabled: true` to the `dsh-tui` entry
  of their profile's `cordis.patch.yml` to keep automatic clean-up.
- To turn clean-up off, set `retention.enabled: false` or `maxCount: 0`.
  Docs updated in `README.md`, `README.zh-CN.md`,
  `docs/features/sessions-resume.md`, `skills/dsh-tui-pi-config/SKILL.md`
  and all four locale files.

## 3.4.1 (2026-12-21)

### Changed
- **Planner todos expanded by default.** Closed Planner and Review phase cards
  now render their full todo checklist expanded instead of collapsing to a
  1-line summary. Removed the now-unused `orc.card.plannerTodoCollapsed` and
  `orc.card.reviewTodoCollapsed` locale keys across all 4 locales.

## 3.4.0 (2026-12-21)

### Added
- **Planner Todo checklists and embedded Handoff output on phase cards.**
  `OrchestratorPhaseCardComponent` now renders live Planner/Review Todo lists
  (collapsing to a 1-line summary when sealed) and embeds `orchestrator_handoff`
  output at the bottom of sealed Planner cards (R0 renders full `handoffPlan`
  Markdown; R1+ renders `handoffNotes` Markdown plus the plan heading). Added
  full 4-locale coverage (`zh-CN`, `en`, `ja`, `ko`) with literal `t()` calls.

### Fixed
- **Isolate `OrchestratorStateFold.sessionTodos` to Executor.** Planner
  `todo/write` and `tool/call(todo_write)` now update `activeCard.todos` only
  (and Planner `step/start` activates the first pending Planner todo) without
  overwriting Executor plan progress in the Dock or Inspector.

## 3.3.3 (2026-12-18)

### Fixed
- **Image blocks with a null attachment no longer break transcript rendering** (#27). `isImageBlock` treated `null` as an object, so `{ type: 'image', attachment: null }` passed the guard and `renderImageAttachments` threw `TypeError: Cannot read properties of null (reading 'name')`. Resuming a session whose log contains such a block fails with that error and the rest of the history does not render (`/resume` shows the error after the text already rendered; `--resume <id>` falls back to starting fresh). The normal dsh path does not produce these blocks — they come from corrupted, hand-edited, or other-producer logs. At the render layer the bad event also stays in the replay buffer, so subsequent `relayout()` / `setTheme()` calls re-throw. `isImageBlock` now requires a non-null, non-array object attachment, and `renderImageAttachments` itself degrades malformed blocks to the muted unavailable note instead of throwing (it is exported with a never-throws contract). Malformed references (non-object, or missing required fields) and malformed reader results also degrade straight to the unavailable note instead of leaking raw template placeholders or causing unhandled rejections; incomplete references get a localized generic name and an optional-dimensions loading note. Reported by @amazon-yu in #27.
- **A terminal resize no longer kills the TUI if `relayout()` throws** (#27). The resize timer's `renderer.relayout()` call had no catch, so any render-time exception escaped the timer callback as an uncaught exception and exited the process. The timer now runs through a guarded helper that keeps the failure contained and reports it once through the shared notice bridge (never stderr, which would paint over the alt-screen); the process stays alive. Found during review of #27.
- **Settings page tolerates null schema description/comment** (#27). `fieldDescription` dereferenced `raw['en']` when a schema carried an explicit `null` for either field; null now falls back to the existing empty value; an explicit null `pattern` or non-array `badges` are ignored instead of throwing. Reported by @amazon-yu in #27.

### Changed
- **0.3.0-rc.4 wave**: devDeps `@deepseek-ai/*` exact pins `0.3.0-rc.2` → `0.3.0-rc.4` (5 entries) and devDep `@deepseek-ai/cordis` aligned `4.2.0` → `4.2.1` with the rc.4 `~4.2.1` peer range; peer ranges unchanged; static host pin in CI/release workflows (and the canary baseline pin) moved to `0.3.0-rc.4`, as did `DSH_VERSION` in `e2e/run-e2e.sh`; lockfile `pnpm-lock.yaml` regenerated against registry.npmjs.org. Zero runtime/code changes. Verified against the isolated `@deepseek-ai/dsh@0.3.0-rc.4` closure.

## 3.3.2 (2026-12-15)

### Changed
- **0.3.0-rc.2 wave**: devDeps `@deepseek-ai/*` exact pins `0.3.0-rc.1` → `0.3.0-rc.2` (5 entries); peer ranges unchanged; static host pin in CI/release workflows moved to `0.3.0-rc.2`; lockfile `pnpm-lock.yaml` regenerated against registry.npmjs.org. Zero runtime/code changes. Verified against isolated `@deepseek-ai/dsh@0.3.0-rc.2` closure; not published in this wave.

All notable changes to dsh-tui-pi are documented here, grouped by release.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [3.2.0] - 2026-12-12

### Added
- **`dst --version` now prints both the dsh host and the TUI own version.**
  Previously it passed `--version` straight through to `dsh --profile tui`,
  so users only ever saw the host version and could not tell which
  dsh-tui-pi was installed, or whether the profile mount had drifted behind
  the global install. The output is now two lines — `dsh:` (probed the same
  way onboarding does, `unknown` with exit 0 when the host cannot be probed)
  and `dsh-tui-pi:` (from the package manifest) — written synchronously so
  pipes like `| head` never truncate it, and it short-circuits before any
  onboarding or boot side effects. (issue#15)

## [3.1.0] - 2026-12-10

### Added
- **Session retention now sweeps stale `session_projcache` records** in the same
  startup janitor pass, with the session-store walk's live candidate set reused
  as liveness evidence (no second walk). Guards: the store root must be readable
  and the union live set non-empty before any deletion; only `.json` files older
  than 24h whose session has no log are unlinked, in batches of 50 with 200ms
  yields. A wholly unreadable directory counts failures instead of failing
  silently, and a sweep failure can never fail the retention pass. The sweep is
  fire-and-forget behind the existing one-shot guard and reports through the
  shared notice bridge. Regression tests in `test/retention.test.mjs`.

### Changed
- **npm release policy: the `v` prefix on a version tag is the promote switch.**
  `v3.1.0` publishes to `latest`; a bare semver tag `3.1.0` publishes to `next`
  for pre-promotion testing; prereleases (rc/alpha) always go to `next` and
  never move `latest`, retiring the old `alpha` dist-tag. Both tag styles
  trigger the release workflow; version stamping, publish idempotency guards
  and the GitHub Release job are unchanged.

## [2.43.1] - 2026-12-07

### Fixed
- **Persist `/agents` model and thinking edits to host `dsh-subagent-registry.agentSwitches`.**
  Runtime agent resolution applies `agentSwitches > model-profiles.json > frontmatter`,
  so saving to `model-profiles.json` or agent markdown frontmatter was silently
  overridden whenever a profile configured `agentSwitches`. `/agents` now resolves
  and displays runtime-effective values with `[switch]` / `[profile: ...]` /
  `[frontmatter]` source labels, writes edits atomically to host
  `dsh-subagent-registry.agentSwitches` via `settings.mutate` (retrying on
  `SettingsConflictError`), and refuses honestly when host settings are unavailable
  or read-only without falling back to `model-profiles.json` or frontmatter.
  Tests: `test/agent-runtime.test.mjs`, `test/agents.test.mjs`, `test/i18n.test.mjs`.

## [2.43.0] - 2026-12-07

### Added
- **Decision layer configuration subpage in `/orchestrator config`.** A new
  entry row and a dedicated 5-section subpage: master switch, the three
  independent call-site switches (classify / review / goal), backend & model,
  review mode & threshold, and key status. The entry row summarizes state as
  `on|off · backend · n sites`. **The decision layer is OFF by default:** the
  master switch and all three call-site switches default to off, so no decision
  calls are made until the user explicitly enables them — the defaults live in
  `dsh-orchestrator`'s config schema (`decisionEnabled: z.boolean().default(false)`
  and the same for each call site), and the TUI reads that same source, treating
  any missing value as off. Read-only profiles can still enter the subpage to
  browse; under a workspace scope the subpage is read-only with a scope-only
  hint, because the decision layer is global configuration — saves write only
  the top-level document. The main config page and the subpage share one overlay
  content budget so a 24-row terminal never clips the footer, and `FieldPanel`
  now keeps a cursor-centered scrolling window with a `(start–end/total)` footer
  hint (fully backward compatible). Tests: `test/orchestrator-decision.test.mjs`
  (8) plus additions to `test/orchestrator-config.test.mjs` and
  `test/panels.test.mjs`; four locales gain 43 keys each.
- **Catalog model names instead of raw model ids on every Orchestrator
  surface.** The dock's right-hand chip, the Planner/Executor phase cards, the
  Final card header and both inspector tabs now resolve the exact route through
  the host's `llm.resolveModelInfo` and render its `name` (falling back to the
  id when the catalog has not loaded, no longer lists the route, or the
  service is absent) — the same `name || id` rule the Web/Desktop client uses.
  The new `src/model-display.ts` exposes a SYNCHRONOUS `createModelNameLookup`
  getter over a bounded cache: a miss returns the id immediately and fills the
  name in the background, so render paths never await and never call a service
  (iron rule 1). One shared getter is built in `index.ts` and handed to the
  dock, `TranscriptRenderer` (which forwards it to both card components),
  `openOrchestratorInspector` and the inspector panel. Card entries keep the
  frozen `model` string for backward compatibility and gain optional frozen
  `provider` / `modelId` / `effort` fields so replayed cards re-resolve the
  name at render time. Tests: `test/model-display.test.mjs` (5) plus two
  display-name cases in `test/orchestrator-ui.test.mjs`.
- **Remember per-workspace Orchestrator activation.** Once `/orchestrator on`
  (or the model picker's Orchestrator entry) activates the loop in a workspace,
  the TUI persists `workspaces[cwd].enabled = true` into the shared
  `dsh-orchestrator` settings entry — the same document the Web/Desktop config
  page edits — through one revision-fenced `settings.mutate` with a single
  `SettingsConflictError` retry; a failure surfaces one notice on the shared
  notice bridge (`orc.autosave.failed`, all four locales) instead of a raw
  stderr line. A new session in that cwd then starts on the virtual route
  (`applyWorkspaceAutoActivation` applies `bridge.setSelection` at startup and
  after `/new`), so the dock shows `⇄ Orchestrator` without another `/on`.
  `agent-default-model` is deliberately NOT rewritten — the durable default
  stays untouched. The selection is never re-applied to a live session or on a
  `model/selection` event, so an in-session `/orchestrator off` sticks.
  `src/orchestrator-config.ts` gained the pure `shouldAutoActivate` and
  `workspaceEnableOps` helpers; `src/orchestrator-autosave.ts` holds the
  settings-facing flow. The write is skipped while a resume replays its log
  (`DshSessionBridge.isReplaying()`), so a past activation recorded in another
  workspace cannot mark the current one; the boot `--resume` and `/resume` paths
  call the new `clearSelection()` so a resumed session never inherits the
  virtual route intended for a NEW one. That clear is unconditional by design:
  after `/model X` then `/resume`, X no longer rides into the resumed session's
  `agentOptions` — keeping the pin would re-introduce the inheritance this
  guards against; and the startup application waits
  bounded (~2s) for the asynchronously mounted settings service while the
  `/new` paths stay synchronous, and it yields while a resume is in flight. The
  write is also skipped while the bridge is only WATCHING a remote session
  another process owns (`getRemoteWatchId()`), and the `/reload`
  stash-resume path clears the pending route like `/resume` and boot
  `--resume` do. An existing workspace key is reused when it differs only by a
  trailing separator, and every outcome of the catalog lookup is cached so a
  route resolves at most once. Tests: 6 in
  `test/orchestrator-config.test.mjs` and a new
  `test/orchestrator-autosave.test.mjs` (8).
- **New `dsh-tui.muteModelListing` setting (default `true`) silences the
  periodic model-listing success line the dsh core paints on raw stderr**
  (issue #5, new `src/stderr-quiet.ts`). Every refresh cycle (~10 min) the
  core writes `model listing from … loaded N model(s)` straight to
  `process.stderr`; in-process that lands as raw bytes over the pi-tui
  alt-screen frame (it never touches the notice bridge). An idempotent
  `process.stderr.write` wrapper swallows a write only when its ENTIRE text
  matches that one success line (both `[llm-deepseek-account]` and
  `[llm-deepseek-api-key]` tags, LF and CRLF); failure lines, half lines,
  multi-line blocks and every other byte stream forward unchanged with the
  original signature and return value. The key is `volatile` (default on):
  an explicit settings value beats `DSH_TUI_MUTE_MODEL_LISTING`
  (`0`/`false`/`off` disables, anything else enables) which beats the
  default. A `/settings` panel commit hot-applies the switch through the
  existing `settings/document-updated` subscription — no `/reload` or
  restart required. Documented in README and the bundled
  `dsh-tui-pi-config` skill (key table + `DSH_TUI_*` env table). Regression
  tests: `test/stderr-quiet.test.mjs` (10 cases) plus a live document-update
  flip in `test/theme-settings.test.mjs`.

### Fixed
- **Closed Orchestrator phase cards render their last reply as real Markdown.**
  A SEALED card — Executor cards, and Planner cards closed by handoff / review
  / progress / tool-failures / user — now renders its FINAL reply through the
  `Markdown` component (bold headings, bulleted lists on their own lines,
  box-drawn GFM tables, wrapped long lines) instead of flattening it with
  `stripMarkdownLine` into one run-on preview line. Earlier replies keep the
  one-line preview: they are usually passing remarks ("Running tests…") and
  expanding them all tripled the card height and shoved the transcript out from
  under the reader. A Planner card closed by `done` drops only its LAST reply
  (the Final card immediately after renders that same text as its summary);
  earlier replies stay as previews. When a `done` record carries no summary —
  the plugin's summary comes from the last step's text, which a `step/start`
  clears, and the abort path sends a fixed line — the Final card's summary is
  backfilled from that last reply, so the turn's conclusion is never lost. Only the closed-reason `direct` path did any
  of this before, which is why the headings and lists users saw during a normal
  planner→handoff→executor→review loop appeared unrendered. An OPEN card keeps
  the single-line preview and the streaming tail (re-parsing Markdown per
  streamed token would violate iron rule 2); it expands once when it seals. The
  phase card's Markdown cache is now a bounded `Map` keyed by reply text (cap
  `PHASE_REPLIES_CAP` = 12, cleared on theme change). Bounds are enforced on
  BOTH paths — the local fold and a plugin-supplied `closedCard` snapshot, which
  `normalizePhaseCard` now truncates to the last `PHASE_REPLIES_CAP` replies of
  at most `REPLY_MAX_CHARS` (4000) each. Tests: eight cases in
  `test/orchestrator-ui.test.mjs` (executor card, handoff-closed planner card,
  two-reply preview-then-expand, `done` planner card dropping only its last
  reply, `done` record with no summary backfilling the Final card,
  plugin-supplied replies capped to 12/4000, open card still one line, GFM
  table within 80 columns).
- **The external widget dock no longer touches the filesystem while
  rendering.** `ExternalWidgetFile.render()` re-scanned
  `$DSH_HOME/tui-widgets` on EVERY frame — `readdirSync` plus a `statSync`
  per `<plugin>.<pid>.lines`, with an empty directory re-read endlessly
  because the cache was keyed on a mtime that never existed. The render path
  is now IO-free by contract (iron rule 1): it paints a cached snapshot and
  performs no filesystem call at all, empty directory or not. A directory
  `fs.watch` (50ms debounce, `unref`'d) refreshes that snapshot off the
  render path. A stat-only fallback poll (2s) covers what a watcher cannot:
  the widgets directory being created after mount, a watcher the platform
  dropped, and a directory removed or swapped under us. The poll always
  fingerprints every own-pid `*.lines` (plus the directory inode): an
  in-place content rewrite does not move the directory's mtime, and the
  inode is not a liveness signal either — Linux frees a removed
  directory's inode for immediate reuse, so a re-created directory can
  carry the same number while the old watch is dead. The watcher is a
  latency optimisation on top (50ms vs 2s), never the source of truth; an
  inode change merely lets a dead handle be swapped for a live one early.
  Refresh is signature-based (`<name>@<mtimeMs>@<size>@<ctimeMs>` per file),
  so a repaint fires only when a row actually changed, an unchanged rewrite
  is silent, and a rewrite is still seen inside one mtime tick on a
  coarse-granularity filesystem when its size changed (a same-size,
  same-tick rewrite is below the resolution of every stat field). Rows are clipped through `clipToWidth` instead
  of a bare `String.length` slice, so CJK/emoji widget lines are no longer
  cut mid-glyph (iron rule 3); the writer contract is plain text, styling is
  the dock's business. The Alt+W cycle signal now writes through
  `tuiWidgetsDir()` instead of a hardcoded `~/.dsh` path, so `$DSH_HOME` is
  honoured. `dispose()` closes the watcher and the poll timer (`/reload`,
  TUI teardown). Regression tests: `test/external-widget-file.test.mjs`
  (15 cases, including a monkeypatched-fs proof that 100 renders over both
  an empty and a populated snapshot issue zero readdir/read/stat calls, a
  positive control that proves the counter harness is not blind, and the
  lost-watcher / dead-watcher-with-unchanged-inode /
  removed-and-recreated-directory / swapped-directory / stale-inode /
  coarse-mtime cases above).

## [2.41.0] - 2026-12-06

### Added
- **Per-agent enable/disable toggles & built-in external `agy` management in `/agents`** (`src/agents.ts`):
  - Added a `STATE` column (`● on` / `○ off` / `—`) and dimmed disabled rows in the `/agents` table; `Space` and `e` toggle agents in place (both table and fields windows) via host `dsh-subagent-registry` volatile settings (`settings.mutate`), leaving user `.md` files untouched.
  - Surfaced the built-in external ACP agent (`agy [ext]` / `agy [外部]`) whenever `dsh-subagent-registry` is active and not shadowed by a user `agy.md` (valid or broken). Even with zero local `.md` files, `/agents` opens the table with `agy [ext]` (`l` still opens limits).
  - External `agy` fields window edits `enabled` (atomically syncing `agyEnabled` and `disabledAgents`), `model` (`AGY_MODEL_FAMILIES` picker + default), `thinking` (`low`/`medium`/`high`/`xhigh` + default), and `background` (`d`/`b`/Enter), without `deep` or prompt body viewer.
  - `SettingsConflictError` re-reads the latest descriptor to merge concurrent changes and retries once; unavailable, read-only, or host-refused configurations surface errors verbatim and degrade cleanly.
- **Four-locale i18n coverage** (`locales/{en,zh-CN,ja,ko}.json`) and permanent unit/interactive panel test coverage (`test/agents.test.mjs`).

## [2.40.1] - 2026-12-01

### Added
- Bundle `@aiwayds/dsh-orchestrator` (`^0.1.0`) as a default companion plugin so onboarding and upgrades install it automatically alongside the other default `@aiwayds/*` companions.

## [2.40.0] - 2026-12-01

### Added
- **Full CLI/TUI support for `@aiwayds/dsh-orchestrator`** across four integrated surfaces:
  - **Single-line Orchestrator Dock above the chat editor**: displays active role (`Planner` / `Executor`), live run state, plan/task badge (`Tasks done/total`), tool & step counters, and right-aligned effective model + reasoning effort (0 height when inactive; responsive width clipping). Native `TodosPanel` is automatically hidden while Orchestrator is active so phase cards and dock own progress cleanly.
  - **Inline transcript phase & final-reply cards**: incremental `OrchestratorStateFold` (`src/orchestrator-state.ts`) renders left-bordered `Planner` / `Executor` phase cards (with Plan checklist, latest tool, clarify asks, single-line LLM reply preview, full Markdown expansion for Planner direct answers, metrics) and `Final reply` cards (`src/orchestrator-cards.ts`), while muting intermediate assistant stream noise, orchestrator steer notices, and orchestrator tool injections inside active phases.
  - **Configuration UI (`/orchestrator config` & `/settings -> Plugins -> dsh-orchestrator`)**: supports Global and per-workspace scopes, Planner/Executor model + effort pickers (excluding the virtual `dsh-orchestrator` route), step/failure/review bounds validation, two-step unsaved `Esc` guard, cursor-preserving `FieldPanel` edits, and revision-fenced `settings.mutate` writes (`src/orchestrator-config.ts`).
  - **3-tab scrollable Inspector overlay (`/orchestrator view` & `Alt+O`)**: `Plan & Notes`, `Phase Replies`, and `Activity & Timeline` tabs with keyboard navigation and customizable `orchestratorInspector` hotkey (`src/orchestrator-inspector.ts`, `src/keymap.ts`, `src/hotkeys.ts`).
- **Model selection & command modal routing**: `DshSessionBridge` syncs `selection` on `model/selection` events and `resume()`, `pickModel` skips the stage-2 effort picker for `dsh-orchestrator`, and `'orchestrator'` is registered in `MODAL_COMMANDS` (`src/session.ts`, `src/selectors.ts`, `src/index.ts`).
- **Four-locale i18n coverage** across `en`, `zh-CN`, `ja`, and `ko`.

## [2.39.0] - 2026-11-28

### Added
- **External subagents now show up in the subagent panel.** The panel reconciles
  `mode: 'external'` rows from the host's subagent directory — child agents
  launched outside this TUI, such as an `agy`/ACP process dispatched by a dsh
  registry plugin. They are tagged `external · no transcript`, and their detail
  view is an explicit empty state: no local transcript, no token/round stats and
  no steering (`Enter` is inert). **Requires a dsh host at `rc.5` or newer and a
  provider that dispatches with `delivery: 'parent'` (as the agy provider in
  dsh-subagent-registry 0.24.0 does); without both, no external rows appear.**
- **Individual stop works on external rows.** `x ×2` in the viewer keeps using
  `agent.cancel()` for local children but routes external members through the
  host's `subagents.interruptByUser(childId)`. The outcome is one of
  `local-cancelled | external-accepted | rejected` and is surfaced visibly
  (a rejected request usually means the external member had already ended).
- **`subagent/end` settles external outcomes, with an expiry fallback.** The
  bridge subscribes to the host's cordis `subagent/start` / `subagent/end`
  events; the end event's `stopReason` closes the row's outcome, and a 30-second
  expiry clears rows whose end event never arrived so no ghost rows linger.
- **External rows do not consume the local subagent capacity quota.** They are
  exposed through `getExternalChildren()` and stay out of the panel's local
  `maxAgents` guard. Documented in README (EN + zh-CN).

## [2.38.2] - 2026-11-19

### Added
- **Bundled companions install at their registry `dist-tags.latest` on first/upgrade onboarding.** `bin/onboard-core.mjs` now resolves each companion's `latest` dist-tag and hands `dsh plugin add` an exact `pkg@<version>` spec instead of relying on the `package.json` declared range. The decision is a pure, I/O-free table in the new `bin/companion-policy.mjs`: a cross-major guard (0.x minor jumps such as `0.20 → 0.21` are allowed — that is the case this feature exists for), a no-downgrade / idempotent skip against the version currently mounted in the profile, and `normalizeVersion` for `v`-prefixed dist-tags. The new `bin/registry-dist-tag.mjs` wraps `npm view <pkg> dist-tags.latest --json` and fails SOFT (timeout, spawn error, non-zero exit or unparsable output → `null`), inheriting the install's cwd/env so a profile-level `.npmrc` (private registry / auth) is honoured by both the query and the add. A failed query or a guard rejection falls back to today's declared-range path without blocking onboard; a rejected exact-spec add (host compatibility preflight, a dist-tag that moved between query and add, or post-install rollback) retries the declared range once; and a post-install self-check rewrites the declared spec explicitly when a pinned companion did not land at the requested version (a bare add would leave the bad exact pin in the profile manifest). A new `DSH_TUI_COMPANION_LATEST` kill switch (`0`/`false`/`off` disables; unset means on) is read once in `bin/boot.mjs` before the TUI Config loads, mirroring `DSH_TUI_SKIP_HOST_CHECK`; with it off, zero dist-tag queries are issued. Documented in README (EN + zh-CN) and the `dsh-tui-pi-config` skill. Verified: two new suites — `test/companion-policy.test.mjs` (the full decision table) and `test/companion-latest.test.mjs` (seven fake-toolchain scenarios through `boot.mjs` / `onboard-core.mjs` on an isolated `DSH_HOME`) — plus the full unit suite (1508 pass; the four pre-existing history-viewer session-picker timeout failures unchanged).
- **Declare companion plugins metadata for host install-time hints.** `package.json` gains a pure-data `dsh.companions` array naming the three sibling plugins: `@aiwayds/dsh-subagent-registry` (required, subagent collaboration), `@aiwayds/dsh-dcp` (optional, dynamic context compaction) and `@aiwayds/dsh-topics-memory` (optional, session memory), each with a one-line purpose description. A host that reads the field can point users at `dsh plugin add <name>` right after adding tui-pi; no install hook is reintroduced, so pnpm 11 `strictDepBuilds` (ADR 0004) and the packaged-upgrade contract stay untouched. No automatic activation is performed.

## [2.38.1] - 2026-11-14

### Added
- npm packaged upgrade regression test pinning the upgrade path from the published baseline to the locally packed tarball — the published 2.38.0 baseline still carries the hook (historical fixture), and the locally packed tarball asserts the opposite: zero install-class hooks declared, no hook script shipped, bin entry points intact, upgrade exit 0 with no unapproved-build report (pnpm 11 `strictDepBuilds` background, see `dsh-subagent-registry#10`).
- `test/boot-onboard.test.mjs` — seven scenarios pinning the first-launch onboarding contract of `bin/boot.mjs` + `bin/onboard-core.mjs` with fake `dsh`/`npm`/`pnpm` shims on an isolated `DSH_HOME`: profile missing/behind/current, host install failure (three plain-language lines, exit 1, no stack trace), npm missing (Node.js hint), pnpm missing (step hint), and the fast path booting silently with no setup banner. Decision and full evidence in ADR 0004.

### Changed
- **The package ships no install hook at all; onboarding moved entirely to the bin's first launch.** `scripts/postinstall.mjs` is deleted and the `postinstall` key dropped: pnpm 11 turns `strictDepBuilds` on by default, so a dependency carrying an unapproved install script makes `pnpm add` exit non-zero (`ERR_PNPM_IGNORED_BUILDS`), and the dsh host's plugin manager rolls the install back — users see "update failed" for a package that is actually fine (`dsh-subagent-registry#10`). Eight sibling plugin repos were fixed the same day via the postinstall→prepare pattern; tui-pi could not follow it because its postinstall carries real setup work, so the hook is stripped instead. Behavior is equivalent — the postinstall and the bin's first launch always shared `runOnboard` in `bin/onboard-core.mjs`. pnpm users see no change (pnpm never sets `npm_config_global`, so they were already on the first-launch path); npm `-g` users move setup from install time to first launch — the first run downloads the 834 MB host (a few minutes) and a failure prints three plain-language lines and exits 1. Four bundled companion ranges are raised to their hook-free fixed versions: `dsh-subagent-registry` `^0.19.1` → `^0.20.1`, `dsh-llm-proxy` `^0.8.0` → `^0.8.1`, `dsh-mcp-adapter` `^0.8.0` → `^0.8.1`, `dsh-profile-switch` `^0.4.0` → `^0.4.1`. Already-installed machines are unaffected — the old hook only tripped while installing a new version. `scripts/link-dsh-closure.mjs` stays for the dev tree only (devDependencies closure linking); the published tarball ships no hook and never runs it. e2e 80-onboard pass A now drives `bin/boot.mjs` directly (pass B unchanged); see ADR 0004.

### Fixed
- **The 75/76 hard-stop chain breaks silently on the 0.2.2-rc.2 host when the registry plugin comes from npm.** npm's `@aiwayds/dsh-subagent-registry` 0.19.0 and 0.19.1 were both tagged before the sibling repo's rc.2 adaptation commit (`listChildren` → `listDirectChildren`, `waitForChildren` → `waitForTreeWork`, the activation-spec shape, the resume options — all selected behind the `waitForTreeWork` runtime probe), so on an 0.2.2-rc.2 host the plugin still loads but reads the pre-rc.2 seams: the child never surfaces on the live board, the Ctrl+G picker never opens, the mock jev records zero dispatches — 12 red assertions with no load error. Scenario 75 installs the VENDORED sibling build first again (the `run-e2e.sh` packing lane is revived: version bumped past the published copy so pnpm's hoisting materializes it), falls back to the npm pin only when nothing is vendored (fresh clone, CI, stale sibling). Both staleness generations are probed: `run-e2e.sh` refuses to vendor a build that still imports the moved `CodeRunFailedError` (rc.1 wave, dies at load) or lacks the `waitForTreeWork` probe in `lib/host-compat.js` (rc.2 wave, silent break), and scenario 75 re-checks the copy the profile actually resolves after the install — a stale install now fails loudly with the cause instead of red-herringing the ladder assertions.

- **80-onboard could die before writing its result file, dropping its counter from the total table.** The scenario re-arms `set -e` after each timed block (`80-onboard.sh:92/:119` pre-fix), and the `assert_*` helpers return 1 on failure — one failed pass-B assertion (the fresh-machine host install dying) exited the script before `summary()`, so `run-all.sh` aggregated a table with the scenario missing entirely. `set -e` stays off from the first timed block on (every step already handles its own failure), a launcher non-zero exit prints its log tail verbatim, and `run-all.sh` now lists every expected scenario without a result file as a missing row and fails the run on it — a scenario that dies can no longer vanish from the totals.

### Changed
- **The launcher surfaces how the npm child died instead of a bare "setup stopped".** `installGlobal` (bin/onboard-core.mjs) returns the child's death detail — spawn error code, signal, exit code — and both entry points print it: `dsh-tui-pi: dsh host install — killed by signal SIGKILL`. Context: on a 2 GiB podman VM, `npm install -g @deepseek-ai/dsh@0.2.2-rc.2` is SIGKILLed by the kernel OOM killer (exit 137) where the rc.1 closure installed fine; the failure contract becomes `{ ok: false, step, hint, detail }`. `run-e2e.sh` warns read-only when the podman machine has < 4 GiB, since 80-onboard's pass B OOMs there on the rc.2 closure — raising the machine memory stays a host decision (HOST-SIDE).

### Changed
- **Ride the dsh 0.2.2-rc.2 host closure.** devDependencies on the host closure move `0.2.2-rc.1` → `0.2.2-rc.2` (`dsh-settings`, `dsh-skill`, `dsh-user-questions`; the dev-only `@deepseek-ai/cordis` `4.1.0` pin already matches what the rc.2 closure ships). Peer floors stay untouched at `>=0.2.2-rc.1` — under the host's `includePrerelease` precheck the rc.1 floor already matches `0.2.2-rc.2`, and no rc.2-only API is consumed (R3 verdict: zero source changes). The ten bundled `@aiwayds` dependency ranges are leveled to the current release line so every range accepts its package's current npm-latest (9 raised, 1 already current): `dsh-ask-router` `^0.6.1` → `^0.7.0`, `dsh-dcp` `^0.13.1` → `^0.14.0`, `dsh-jev-core` `^0.1.5` → `^0.2.0`, `dsh-llm-proxy` `^0.7.3` → `^0.8.0`, `dsh-llm-stats` `^0.8.0` → `^0.9.0`, `dsh-mcp-adapter` `^0.7.2` → `^0.8.0`, `dsh-model-sync` `^0.8.0` → `^0.9.0`, `dsh-profile-switch` `^0.3.1` → `^0.4.0`, `dsh-web-search-anysearch` `^0.8.1` → `^0.9.0`; `dsh-subagent-registry` stays `^0.19.1`. Under 0.x semver a caret range does not cross a minor, so nine of the ten ranges excluded the version npm resolves today (the lockfile had been pinning older copies). `pnpm-lock.yaml` regenerated against `registry.npmjs.org`. Verified: tsc check clean against the 0.2.2-rc.2 closure, the full unit suite 1495/1495, and the real-host boot smoke (mount, 25s boot, legacy projection-cache-record migration, clean removal) on a 0.2.2-rc.2 scratch closure.

## [2.37.1] - 2026-11-06

### Changed
- Bump `@aiwayds/dsh-subagent-registry` to `^0.19.1` — picks up the #9 fix: no more bundle-in-use deadlock / default-preset flip on desktop/web profiles.

## [2.37.0] - 2026-11-06

### Added
- **Startup warning for plugins the host's compatibility gate skipped.** The boot preflight denies an incompatible plugin entry (`engines.dsh` or dsh peers unmet) with a stderr line only — invisible once the TUI owns the terminal — and the session starts with no sign the plugin is missing. The TUI now reports it: once the transcript renderer is up it asks the base `pluginManager` service for the bundle list and turns every `incompatible-version` rejection row into a persistent ⚠ transcript line with the package, the unmet requirements and the running host version (`plugin @aiwayds/feishu skipped: requires @deepseek-ai/dsh-settings >=0.2.2-rc.1 (host 0.2.1-rc.5)` — one line per rejected package, attention-colored like the keybindings warnings, buffered across theme rebuilds). Best-effort by contract: no `pluginManager` service (embedding host), a failed listing, or a payload without unmet requirements renders nothing — a clean profile stays silent. The wording is the new `plugins.skip.warning` key (all four locales).

### Fixed
- The e2e hard-stop scenarios pin the released `@aiwayds/dsh-subagent-registry@0.19.0` again. npm 0.19.0 carries the same `CodeRunFailedError` fix the scenarios had been sourcing from the vendored sibling build (version-bumped to 0.18.1 to defeat pnpm's hoisting), so scenario 75 collapses back to a plain `npm pack` of the pinned version; the vendoring mechanism stays in `run-e2e.sh` but no scenario consumes it anymore, and the 0.18.1 tarball in `e2e/vendor/` is kept only as a historical reference.

## [2.36.0] - 2026-11-05

### Added
- **Per-session external widget files + the Alt+W cycle signal.** The external widget dock filters its files to those suffixed with the running process's pid (`<plugin>.<pid>.lines`) — a sibling session's widgets must not render here — and the mount wipe is scoped to those same files, so a live sibling session keeps its dock. The `workflowWidgetCycle` hotkey is wired: Alt+W writes the dsh-workflow cycle signal (`dsh-workflow.<pid>.cycle.signal = next`) so the hotkey finally reaches the writer's cycler.

### Fixed
- **e2e hard-stop trio red on the 0.2.2-rc.1 image.** npm's `@aiwayds/dsh-subagent-registry@0.18.0` (latest — nothing newer exists to pin) statically imports `CodeRunFailedError` from `@deepseek-ai/dsh-tools`, an export the rc.1 host closure moved to the new `@deepseek-ai/dsh-tool-executor-ptc` package (`dsh-tools@0.2.2-rc.1` lib/ has zero hits; `0.2.1-rc.5` still ships it at lib/index.js:1047/:3810), so the published build dies at plugin load with `SyntaxError: The requested module '@deepseek-ai/dsh-tools' does not provide an export named 'CodeRunFailedError'` — the registry plugin never activates, 75/76's `use_agent` chain and 77's readiness probe all fail. Adaptation, same shape as the 0.2.1-rc.2 model-picker fix: `run-e2e.sh` packs the sibling `../dsh-subagent-registry` checkout (fixed over there in 612b6e0, not yet published) into gitignored `e2e/vendor/` when one exists and is built, and scenario 75 installs that tarball when present — with a staleness probe that refuses a build still importing the moved symbol, and the npm pin unchanged as the fallback (fresh clone, CI, stale sibling). The packed version is bumped one patch past the sibling manifest (0.18.0 → 0.18.1): scenario 10's tui-pi install already pulls the published copy into the profile and pnpm's hoisted install keeps the existing copy on a same name+version match — the container run showed the file: dependency recorded in the profile package.json while `node_modules` kept the broken npm content; only a distinct version makes the fixed build materialize. `E2E_SCENARIOS` is now forwarded into the container so a subset run needs no hand-rolled podman incantation. Once npm carries a fixed latest, deleting `e2e/vendor/` restores the pure-npm lane.

### Changed
- **Ride the dsh 0.2.2-rc.1 wave.** devDependencies on the host closure move `0.2.1-rc.5` → `0.2.2-rc.1` (`dsh-settings`, `dsh-skill`, `dsh-user-questions`); the plugin peer floors and the startup-guard floor move to `>=0.2.2-rc.1` — the migrated source genuinely requires the 0.2.2 host APIs, so on a 0.2.0/0.2.1 host the includePrerelease precheck passes but `/model` and the reload path break at runtime (contract ②: raise the floor only when the new host-specific API is truly used — it is). The source migrates onto the 0.2.2 host APIs, three breaking changes: `ModelSelectionRef` is gone from `@deepseek-ai/dsh-agent` — the bridge's `{current, assembled}` ref (the plugin only ever used `current`, and kept it in lockstep with the plain `selection` field) collapses into that field, and a live `/model` switch now routes through the host-owned durable selection (`agent.model.select()` on the bound agent; without a session the pick still rides `agentOptions` at create/resume); `installModelSelection` lost its ref parameter (now installs only the model-switch notice listener and returns its disposer); cordis renamed `Fiber._config` to `config` (reload path). Semantic note: on resume, a session's own recorded selection now wins over the plugin's pin/default seed — the host resolves recorded choices over live `agentOptions` — while an explicit in-process user pick still applies via `select()`. The committed lock's cordis peer instances resolve to 4.1.0 the same way as the sibling repos (model-sync / self-improve / topics-memory): an explicit `@deepseek-ai/cordis` `4.1.0` devDependency gives peer resolution an in-range instance — the rc.1 closure members peer-demand `~4.1.0` while the lock resolved every peer instance at the out-of-range 4.0.4 — so `pnpm install --frozen-lockfile` reproduces the tree the suite actually ran against. The remaining user-facing window descriptions follow the same floor: the README install section's compatibility-window sentence, the onboarding's baked-in fallback floor (`minHostVersion()`'s `0.2.1-rc.2` literal, used when the manifest is unreadable) and the host-guard's explicit-install guidance example (it named `0.2.1-rc.5`, a version the new floor rejects) now all read `0.2.2-rc.1`. Verified: full unit suite 1492/1492, typecheck against the 0.2.2-rc.1 closure, and the real-host boot smoke (mount, boot, legacy-record migration, clean removal) on a 0.2.2-rc.1 closure.
- **release.yml picks the host closure with ci.yml's prerelease-aware compare** — the leftover `sort -V` decision (which ranks an rc above a same-version stable once one lands on `latest`) is replaced by the same node comparator ci.yml uses, so the release gates against exactly the closure CI installs. Review hardening on top: the rc segments compare NUMERICALLY per dot segment (`rc.10` > `rc.2` — the plain string compare would pick the OLDER rc once an index reaches two digits; latent only, `latest` has always been a stable, and the pre-existing ci.yml copies keep the string form, so the two agree in practice today).
- **CI's dsh closure supply is rolling again** — the 2026-11-04 incident pin (closure locked to 0.2.1-rc.5 while the source caught up with the 0.2.2 wave) is lifted: the install step resolves the newest of the `latest` (stable) and `next` (rc) dist-tags at run time again, compared with the prerelease-aware node comparator (never `sort -V`, which ranks an rc above a stable of the same version), with the wave-clamped scratch install and the other-dist-tag fallback unchanged. The daily schedule is the rolling early-warning again.
- Switch license from MIT to Apache-2.0

## [2.35.0] - 2026-11-01

### Changed
- **Dependency wave: every bundled `@aiwayds` plugin range moved to the current npm-latest.** The load-bearing one is `dsh-subagent-registry` `^0.14.0` → `^0.17.0` — the old range excluded 0.15+, so the copy tui-pi resolves at runtime (the `agent-runtime.ts` probe) stayed on 0.14.1 while the profile's bundle row carried the newest; with `^0.17.0` pnpm dedupes and the probe composes against the same version the bundle registers. `dsh-model-sync` `^0.7.0` → `^0.8.0` and `dsh-web-search-anysearch` `^0.6.0` → `^0.8.1` had the same exclusion; the remaining seven ranges raise their floors to today's latest. devDependencies on the host closure move `0.2.1-rc.2` → `0.2.1-rc.5` (current latest/next). `@earendil-works/pi-tui` stays pinned at `0.85.1` (npm latest is 1.4.0, a major-version jump to be evaluated separately).
- `e2e/latest-profile/package.json` regenerated at the current npm-latest wave.

## [2.34.0] - 2026-10-30

### Added

- **Idle lock release (the lock half of the takeover contract).** The bridge used to hold its session's kernel write lease until the process exited or the session switched, so the phone's `/resume` degraded to a read-only watch whose queued follow-ups waited for a release that never came — the takeover's own premise ("the driver goes idle and we win the writer lock") had been dead since the vendored pid-file writer lock was dropped with the 0.1.5 host-lease migration. After `dsh-tui.idleReleaseSec` (default 600s; `0` = never; env `DSH_TUI_IDLE_RELEASE_SEC` as the middle fallback) of silence with no running turn and no live children, the write handle is disposed — the kernel lease frees with it, the transcript stays up. The next prompt OR command re-takes the SAME session id: every lazy-create funnels through `ensureSession`, so a slash command typed on a released session re-binds instead of silently minting a fresh one, and the display rebuilds through the new `onReattached` callback (the takeover's own resume+replay path) so the turns other surfaces wrote while the lock was free appear. A lease meanwhile won by another surface keeps the released state for a retry and fails the prompt with an actionable error. The knob ships in the `dsh-tui` settings schema + the `-config` skill (18 keys now) with the two new strings in all four locales. Verified: 6 new contract tests (release, same-id wake, owned-refusal retry, command-path wake, child-blocks-release, disable switch), the full unit suite 1492/1492, typecheck.
- **Launcher guard against shadowed host packages** — `dsh-tui-pi` / `dst` now checks, before booting, that the mounted plugin resolves every `@deepseek-ai/*` package it imports at runtime to the running host's own copy. A stray copy inside the profile — the classic is a bare-name `pnpm add @deepseek-ai/dsh-llm`, which lands the 0.0.1 stub that package's npm `latest` tag still points at — used to surface only as the loader's `SyntaxError: The requested module '@deepseek-ai/dsh-llm' does not provide an export named 'assistantStreamFirstTokenTime'` with the plugin silently not activating. The launcher now stops with both paths, both versions and the exact removal commands (`pnpm remove` when the copy is a declared profile dependency, `rm -rf` otherwise, then the re-mount). Copies newer than the host, dev `link:` checkouts and an unreadable host side only print a note and boot — the guard never blocks a working setup on a guess. Healthy profiles stay silent (11 packages, a few milliseconds); the package list is pinned to the compiled `lib/` imports by a test.

## [2.33.0] - 2026-10-28

### Changed

- **Host compatibility window declared: 0.2.1-rc.2 through 0.2.1-rc.4** — the onboarding's upgrade floor drops from rc.3 to rc.2: an rc.2 host now stays (the subagent companion degrades gracefully there via its host-compat guard) instead of being force-upgraded, while fresh installs still get the newest of the `latest`/`next` dist-tags (rc.4 as of this release). The development baseline moved to rc.4 — the rc.2→rc.4 dependency tower diff is additive-only, zero code changes required.

## [2.32.1] - 2026-10-28

### Fixed

- **Fresh installs got a host that is too old** — npm's `latest` dist-tag for `@deepseek-ai/dsh` lags the rc line (it pinned 0.2.1-rc.2 on 2026-10-28), and the onboarding installed from the bare package name; the dsh-subagent-registry companion (0.13.x) then crashed on the first `use_agent` with `ctx.subagents.start is not a function` — the `subagents.start*` APIs landed in rc.3. The onboarding now resolves the host as the newest of the `latest`/`next` dist-tags (the same rule CI and the e2e suite use), and when an existing host is older than the plugin's floor (0.2.1-rc.3) it upgrades it automatically with a progress line. The companion pin moved to `^0.14.0`, whose host-compat guard degrades gracefully on hosts missing the newer APIs instead of calling them.

## [2.32.0] - 2026-10-28

### Added

- **One-command install & launch** — `npm i -g @aiwayds/dsh-tui-pi` now prepares the machine by itself: the postinstall installs the `@deepseek-ai/dsh` host when missing (always via npm — when npm is not on PATH it prints what to install and stops; an existing host install is never touched), installs pnpm, and creates the `tui` profile with the plugin and its bundled companions, one short progress line per step; whatever cannot finish at install time (offline, no npm on PATH) is completed on the first launch. When pnpm ≥10 refuses a fresh profile add with `ERR_PNPM_IGNORED_BUILDS`, the onboarding approves the build scripts pnpm printed (they are this suite's closure-linker postinstalls, no-ops on published tarballs) into the profile's `pnpm-workspace.yaml` and retries the add once — user-written true/false decisions are never overwritten. The `dsh-tui-pi` launcher runs the same idempotent onboarding as a catch-up and fast-paths to a silent boot once the machine is set up.
- **`dst` alias** — a second global bin next to `dsh-tui-pi`; both point at the same launcher.
- **Profile version follow** — after a global upgrade of the package, the next launch re-runs the profile add to move the mounted copy to the new version; a profile newer than the global install (dev-upgraded ahead) is left untouched.

### Fixed

- **Local smoke resolved a stale dsh** — under `npm run` the smoke's child PATH led with this repo's `node_modules/.bin`, where a stale dev copy of `@deepseek-ai/dsh` (0.1.7-rc.1) resolved before the real global CLI, failed the plugin peerDependencies check and skipped the bundle, so the mount assertion saw a tree without the plugin. The smoke now strips the repo `.bin` segment and the `npm_config_*` variables from the child environment, and dumps the full composed output to `/tmp/smoke-dump-fail.txt` when the assertion fails.

## [2.31.0] - 2026-10-27

### Added

- **Interactive one-shot tool approvals (#4)** — the TUI now answers `approval/request` for its active session: a fail-closed panel shows the tool, reason, call ID and exact tool arguments (PgUp/PgDn scroll); deny is the default (Enter/Esc/Ctrl+C), allow-once requires selection and confirmation, pasted text cannot approve, questions and approvals share one dialog queue, and teardown cancels pending dialogs. By @jokkopucko.

### Fixed

- Ask-user dialogs opened through the shared dialog queue now propagate panel mount failures to the waterfall as errors (retryable by the model) instead of reporting them as a user decline; queue cancellation still declines, as before.

## [2.30.0] - 2026-10-26

### Added

- **Workflow widget panel (v2)** — the dsh-workflow widget now renders as a boxed todos-style panel pinned above the input: a summary title row (name, progress, live subagent count, token ledger), a 5-row tree window (top-level steps as branches, foreach children nested) with the RUNNING step kept centered, and a hotkey footer. The 250ms ticker drives the spinner animation and re-renders the file while a run is active.
- **Alt+W** — cycle the widget between concurrent runs (defaults to the oldest running; the signal rides the same file seam).
- **Alt+← / Alt+→** — pan the widget's horizontal viewport (rows are never wrapped; truncated content stays reachable).
- **Session-bound widget semantics** — the dock mount wipes stale `*.lines` at startup: a tui killed mid-run leaves its cleanup timer dead behind, and the residue no longer masquerades as a live run in the next session.
- **/hotkeys** — rows for the workflow overlay (Ctrl+K), the widget cycle (Alt+W) and the pan pair (Alt+←/→), in all four locales.

### Changed

- **Session retention defaults widened** — `retention.maxCount` 100→300, `retention.maxAgeDays` 30→90, `retention.minIdleHours` 24→72, and the `/resume` picker's display window moved in lockstep (`resume`/`RESUME_MAX_AGE_DAYS` 30→90 — the two windows are one product decision, "a quarter is the working set"). The startup janitor now keeps a quarter of session history by default; explicit `dsh-tui.retention.*` / `dsh-tui.resume.*` settings and the `DSH_TUI_*` env vars keep outranking the defaults.
- **Boot-smoke hardening** — the loader-error pattern list gains the `cannot set property "…" without provide` variant (it only knew the GET variant, so a boot whose plugin died on a property write stayed falsely green).

## [2.29.0] - 2026-10-21

### Added

- **Ctrl+K workflow overlay** — a generic driver over the dsh-workflow state machine: the keybinding opens the overlay, dispatch runs through the host's workflow engine and the i18n none-notice covers the no-workflow case (see the dsh-workflow plugin for the flows themselves).
- **External widget files seam** — sibling plugins (e.g. @aiwayds/dsh-workflow) can pin a live row into the todosDoc dock without this plugin knowing their domain: each plugin owns `$DSH_HOME/tui-widgets/<pluginId>.lines` and writes its current frame lines whenever its data changes (lines starting with `#` are metadata); the dock re-reads on mtime change and renders the merged lines, a vanished file renders as nothing. A dumb line renderer by design — no cordis service, since sibling scopes cannot see each other's provides (real-host verified).
- **Decode speed (tok/s) in the subagent viewer header.** Entering a child now shows its model's real generation rate next to the token spend: while a message is streaming, the live in-flight rate (`~87 tok/s` — estimated from the streamed deltas over the live window, tilde-marked because it self-corrects at settlement); otherwise the cumulative decode average over the child's settled messages. The window per message is first token → settlement — TTFT and tool time stay out, the same definition as the host's `sessionStats` projection — so the number is the model's actual decode speed, and it never renders as a meaningless `0 tok/s` (no timed traffic, no slot). The bridge accounts it per child off the durable `assistant/message` events (embedded stream + usage), so nothing new is subscribed and the accounting rides the existing 300ms viewer tick.
- **`/session` panel: decode speed + the models the session billed.** Two new rows on the same 20-row budget (the two token-count pairs share rows — `tok in/out` and `cache r/w` — so nothing was dropped): `speed` is the session-wide decode rate (Σ output tokens / Σ decode wall time), `models` lists every `request/header` route that actually billed a message with its request count, output tokens and per-model tok/s (`deepseek-v4-flash 2×12.3k 86t/s · hy3 1×500`). The models row reflects the routes really used (header snapshots from the log), which can differ from the current selection the `model` row shows — e.g. after a `/model` switch mid-session — and it survives resume (both fold back from replayed events like the rest of the stats).

### Changed

- **`/session` heading drops the stale "tokens: current route" claim** — the totals have been session-cumulative since the 0.1.7 cache-hit rework; the heading now reads plain `ⓘ session` (all four locales).

### E2E

- **New container scenario `78-session-stats`** — drives the new mock-llm `tps` phase (a scripted ~1.5s tick stream, so the decode window is real; every other mock phase answers in milliseconds, which would price a zero-width window) through a full turn and asserts the `/session` panel's merged rows (`tok in/out`, `cache r/w`), the rounded speed rate and the deterministic models row (`mock-chat 1×24 <n>t/s`).
- **Scenario `70-steer-injection` (host) asserts the viewer header rate** — after the picker→viewer open on a live child, the header must carry `~N`/`N tok/s` (polled up to 90s — the slot is legitimately absent while the child is still on round 0; skipped gracefully against a deployment that predates it). Its picker-footer needle and the boot-check whale marker were refreshed to the current UI.
- **Boot-smoke hardening** — the loader-error pattern list gains the `cannot set property "…" without provide` variant (it only knew the GET variant, so a boot whose plugin died on a property write stayed falsely green).

## [2.28.2] - 2026-10-20

### Fixed

- **`@deepseek-ai/dsh-settings` peer marked optional** — same exposure as dsh-llm-proxy 0.7.3: npm-class profile installs (desktop plugin managers) auto-installed the peer at `0.2.0-rc.2` (current stable dist-tag), whose exact old-tower dependencies shadowed the 0.2.1 host closure and tripped the compat preflight. pnpm-based profiles (the documented install path) were unaffected.

## [2.28.1] - 2026-10-19

### Fixed

- **Boot window no longer overlaps background hygiene.** The session-retention janitor now starts on a 3s unref'd timer after `apply` returns instead of during plugin apply, so its fs walk never shares the first-frame window (and the `Session retention: removed N` notice can no longer read as "boot hangs until the cleanup line prints"). The pass takes an `AbortSignal`: the teardown disposer aborts it and clears the timer, so `/quit` stops an in-flight prune at the next loop boundary instead of waiting behind one. One-shot-per-process semantics unchanged; nothing fires when nothing was removed.

### Fixed
- **`/model` opens on hosts that no longer advertise uncredentialed
  catalogs** (0.2.1-rc.2 runtime adaptation). The 0.2.1 line's llm
  adapters stop listing models for routes without a usable credential
  (`llm-deepseek-api-key` returns `[]` on `MISSING_CREDENTIAL`, the
  account route on signed-out; the 0.2.0 adapters advertised their
  static catalog regardless), so on a credential-less deployment every
  provider listed empty and `pickModel` dead-fell before mounting any
  overlay — the command silently did nothing. When the catalog
  aggregation comes back fully empty, the picker now best-effort
  resolves the active route through `resolveModelInfo` (a pure config
  read, credential-free) and opens on it; hosts that still advertise
  models are untouched (the arm only fires on a fully empty
  aggregation). Pinned by e2e 30-commands on the 0.2.1-rc.2 image.

### Infrastructure
- **Ride the 0.2.1 line** (0.2.1-rc.2 migration wave, zero code changes):
  the three `@deepseek-ai/*` devDependency pins (`dsh-settings`,
  `dsh-skill`, `dsh-user-questions`) move `0.2.0-rc.2` → `0.2.1-rc.2`,
  and the lockfile is regenerated along the rc.2 closure line. The
  `>=0.2.0-rc.2` peer floors are deliberately untouched — the release
  stays truthful for both the 0.2.0-rc.2 and 0.2.1-rc.2 host lines
  (host types reach this repo through the closure, not the pins). The
  bundle patch (`cordis.patch.yml`) is unchanged: all three patch
  targets (`session-projection-cache`, `session-query-sqlite`,
  `dsh-tool-ask-user`) still exist in 0.2.1-rc.2, verified by a real
  boot smoke against a scratch 0.2.1-rc.2 closure host (plugin tree
  composed, stock projection-cache row disabled in favor of the
  `tui-pi-projcache` wrapper, no loader warnings, clean removal).
- **CI: restore the rolling rc/stable closure selection.** Reverts the
  2026-10-17 pin to `latest` — the newest-of-latest/next dist-tag block
  is back, so CI typechecks and boots against 0.2.1-rc.2 (`next`) again
  and follows the line from here on.
- **e2e 66-retention-resume seeder follows the 0.2.1-rc.2 persistence
  backend export change.** `@deepseek-ai/dsh-session-persistence-jsonl`
  turned from a class default export into a cordis plugin
  (`{ name, Config, apply }`), leaving the seeder's
  `Object.create(JsonlSessionPersistence.prototype)` instantiation
  dead on the rc.2 closure. The seeder now resolves the exported
  `sessionFormatCatalog` through the backend entry (nested-or-flat
  agnostic) and ports the backend's own encoder glue verbatim
  (`encodeCurrentHeader`/`encodeCurrentEvent` + the two checksummed
  zstd frames) — the byte-identical chain the backend class itself
  calls, unchanged across the 0.2.0 and 0.2.1 lines. Fixture-only:
  product code never consumed the old export.

## [2.27.1] - 2026-10-08

### Fixed
- **The cross-session search chord is `Ctrl+Alt+F`, not `Ctrl+Shift+F`.**
  2.27.0 bound it to `Ctrl+Shift+F`, which pi-tui's built-in transcript
  search already owns — and this plugin's app-level input listener
  consumes keys BEFORE pi-tui's own bindings, so on kitty-protocol
  terminals (where the two chords arrive as distinct sequences) the
  transcript search's only opener became unreachable. e2e could not see
  it: tmux collapses both chords to the `Ctrl+F` byte, which pi-tui
  answers leniently — found while building the full-latest-wave podman
  run, now pinned by scenario 77's `Ctrl+Alt+F` assertion (tmux delivers
  that chord as the deterministic legacy `ESC+Ctrl+F` encoding).
  `Ctrl+Shift+F` is pi-tui's transcript search again everywhere;
  cross-session search answers to `/search` plus `Ctrl+Alt+F` (the
  encoding most terminals send natively; collides with nothing in
  pi-tui's default table). The README rows and the search feature page
  were also corrected — they had been rewritten to deny the transcript
  search exists, which is false: pi-tui ships it and it keeps working.

### Infrastructure
- **A latest-wave e2e lane** (`e2e/run-e2e-latest.sh` +
  `e2e/Containerfile.latest` + `e2e/lib/latest-entry.sh`): installs the
  PUBLISHED @aiwayds/dsh-tui-pi plus every sibling plugin at their
  npm-latest versions from the official registry (versions resolved per
  run; pnpm build scripts stay blocked except the native `koffi` /
  `node-pty` — published postinstalls are dev-tree linkers the tarball
  does not ship), then runs the whole scenario suite minus 10-install.
  The run surfaces two full-wave geometry facts, now handled: the
  ~22-row startup tree pushes the pixel whale banner out of a 36-row
  pane (TUI_ROWS is env-overridable; the latest lane runs 48 and
  50-resize-exit warns instead of failing its 80x24 banner check under
  E2E_FULL_WAVE), and /plugins' ~30-row table scrolls the own-package
  row below the fold (scenario 77 narrows with the panel's `/` filter
  before asserting). First full-latest-wave result: 303 pass / 0 fail /
  2 warn.

## [2.27.0] - 2026-10-08

### Fixed
- **The cross-session search chord moved to `Ctrl+Alt+F`** — the first
  cut bound it to `Ctrl+Shift+F`, which pi-tui's built-in transcript
  search already owns: this plugin's app-level input listener consumes
  keys BEFORE pi-tui's own bindings, so on kitty-protocol terminals
  (where the two chords arrive as distinct sequences) the transcript
  search's only opener became unreachable. e2e could not see it — tmux
  collapses both chords to the `Ctrl+F` byte, which pi-tui answers
  leniently. `Ctrl+Shift+F` is pi-tui's again everywhere; the
  cross-session search answers to `/search` plus `Ctrl+Alt+F` (the
  legacy `ESC+Ctrl+F` encoding most terminals send, colliding with
  nothing in pi-tui's default table).

### Added
- **`/plugins` — the plugin manager** (the terminal counterpart of the web
  profile's plugin page) over the base `pluginManager` service: a
  filterable bundle table (`↑↓` navigate, `/` filters), Enter toggles a
  bundle on/off, `d` uninstalls behind a one-line confirm, `i` installs a
  spec (npm name / git URL / path / tarball) through an `inspect` preview
  straight into `installBundle`. Every ChangeResult surfaces on the
  in-panel status line — `applied`, `takes effect at the next start`,
  `overridden`, `failed` with the management error; read-only and
  error-flagged rows refuse the toggle, installation-shipped bundles
  refuse the uninstall. A profile without plugin management reports it
  and stays usable.
- **`/search` + Ctrl+Shift+F — cross-session full-text search** over the
  base `sessionQuery` FTS5 index: type a query, get one row per session
  (best-match snippet + when + directory, titled through the title-snapshot
  batch), Enter resumes the hit through the exact /resume path (corrupt-log
  repair and write-lease fallback included), `n` pages deeper on the
  continuation cursor, `q` starts a new query. The wrapper searches
  user/assistant messages on the current surface, the same filters the
  web sidebar applies. Hits in subagent CHILD sessions stay listed with
  an `↳ ` prefix — in a subagent-heavy deployment most deep content
  lives in children, and dropping them made queries read "no hits" over a
  matching index (found on the real machine: the only wayfinder-matching
  message sat in a child) — and Enter opens a read-only cold browse of
  that child (`/history <id>`) instead of a resume, keeping the /resume
  recursion rule intact. The
  bundle's cordis.patch.yml now overrides the stock session-query-sqlite
  row — durable index file under `<dsh-home>/storages/session-query/`,
  `openAt: first-search` (zero boot cost; the engine reconciles
  incrementally per query) — so search works out of the box instead of
  the stock `openAt: never` refusal. The overlay also binds
  `Ctrl+Alt+F` (see the fix below — the first cut shipped it on
  `Ctrl+Shift+F`, which shadowed pi-tui's built-in transcript search on
  kitty-protocol terminals); both keys are remappable through
  keybindings.json and listed in /hotkeys.
- **The /settings Models provider rows gain an action menu**: Enter opens
  View profile (the old read-only viewer) / Replace API key
  (credentials.set only, no profile rewrite) / Edit route (hand-declared
  routes: the custom-provider form prefilled from the live profile, id
  locked, empty key keeps the stored one) / Remove provider (confirm →
  credential unset first, then the `providers.<id>` subtree unset — the
  web page's order). Catalog routes keep key-only editing (their
  endpoint/protocol/models come from the installed pi-ai catalog).

### Changed
- **The `/btw` overlay no longer pins the question above the answer** — the
  question and the answer are now ONE tail-pinned scrolled body: the view
  auto-scrolls with the streaming answer, and a long question scrolls up
  out of sight behind the `… N lines above` marker instead of eating the
  window (a wall-of-text question used to starve the answer to a 3-row
  sliver with the rest behind `… N lines below`). The full budget is the
  answer's now — the question is re-read by scrolling up (↑/↓ line,
  PgUp/PgDn page; scroll-up detaches from the tail, reaching the bottom
  re-attaches). Title, status footer and Esc semantics unchanged.
- **The `/model` `/` filter matches keywords, not one substring** — the
  query now splits on whitespace and AND-matches the tokens against the
  model name, id and provider (each token may hit a different field), so
  `glm flash` narrows straight onto the GLM Flash models instead of
  matching nothing. As the query narrows the list, the cursor now lands on
  the FIRST match instead of staying wherever navigation last sat (merely
  clamped into range) — the next Enter picks a visible result, not a row
  below the fold. Single-token queries keep the exact previous substring
  behavior.
- **Raise the dsh host floor to `0.2.0-rc.2`** (the 09-29 productization wave).
  The `@deepseek-ai/dsh-settings` / `dsh-skill` / `dsh-user-questions` peer
  floors move `>=0.1.7-rc.1` → `>=0.2.0-rc.2` and the devDependency pins
  follow (`0.2.0-rc.2`); the dev closure re-links against the global 0.2.0
  install. A zero-code-change re-pin by the impact audit's findings —
  SettingsForms / the firehose `SessionEventMap` / the message model are
  unchanged at the compile level, and the full unit suite (1433) plus the
  podman e2e scenario suite pass against the 0.2.0-rc.2 host unmodified.
  Verified, not changed, this wave (renderer paths, read-only):
  `ToolCallRecovery`'s conservative recovery rows (dsh-session `repair`) are
  plain `tool/result` events — `source: { kind: 'tool' }`, message-level
  `toolCallId`/`isError: true` plus an `error` payload — so every existing
  consumer already renders them: the ToolPanel settles them through the
  normal error path (`ToolOutcomeUnknownError` / `ToolNotStartedError`), the
  subagent viewer shows `✘ name: preview` (unknown callIds degrade to
  `tool:<id8>` or are ignored), and the occupancy estimator reads the flat
  text blocks defensively. The new `user-question-reply` MessageSourceMap key
  falls through `renderUserMessage`'s binary `kind === 'user'` branch to the
  `ⓘ` injected-context line — visible, never silent — and
  `renderDeveloperMessage`'s `[block.type]` catch-all still surfaces any
  future producer block.
- Deferred (deliberately not followed this wave): timed-ask integration —
  rendering `user-question-reply` as a real user bubble and an `attachWait`
  countdown — stays on the optional-follow-up list; the ten `@aiwayds/*`
  sibling dependency floors wait for the wave's sibling releases (0.x carets
  cannot cross a minor); the e2e hard-stop ladder's
  `dsh-subagent-registry` pin stays `0.12.1` until the 0.2.0-adapted
  registry ships.

## [2.25.0] - 2026-09-28

### Fixed
- **The authoritative-listing settle arm was unreachable — stale one-shots lingered on the live board.** `reconcileLiveWithProjection`'s loop-head `agentViews.has(childKey)` guard skipped every row that already had a view, so the "settle an inactive one-shot the listing reports" branch (the maxAgents-slot guard for a missed `turn/end`) could never fire — `agentViews.get(childKey)` below it was always `undefined`. The existence guard moves into the running/add arm; the settle arm now reaches existing views. Surfaced by the dsh 0.1.7-rc.2 audit's live-board long-tail analysis; test-pinned both ways.
- **Inline listing type rides the rc.2 shape.** `reconcileLiveWithProjection`'s inline `SubagentDescendantListEntry` now mirrors the rc.2 child/diagnostic union (`kind` discriminator, floor-safe since rc.1), and branch-diagnostic rows (`corrupt`/`unavailable`/`unsupported`) are skipped explicitly instead of falling through on absent fields.

### Added
- **Live-store sweep (`reconcileLiveFromStore`) — the corpus-level reconcile companion.** dsh 0.1.7-rc.2's `listDescendants` recurses parent CATALOGS instead of walking the complete Session corpus, so a child behind a corrupt/unreadable catalog branch — or without a catalog entry at all — is invisible to the authoritative listing with no diagnostic row of its own. Every still-working child necessarily resides in the process, so each reconcile tick now re-runs the shared child-adoption gate (factored out of the firehose discovery fold) over `sessions.list()` and adopts what both the firehose (burst-lost creation events) and the catalog walk missed. Merge discipline unchanged — only add, never resurrect (a settled view is skipped; children of previous runs are not resident after a restart). Cost is one header check per process-resident session per tick; no persistence read.

### Changed
- **`/model` rows aggregate by provider, alphabetical within.** The listing arrives as a `Promise.all` race across providers, so the picker's sections interleaved providers by resolve speed — a different shuffle every open. All three sections (Favorites, the main list, Hidden) now share one deterministic order through `compareListedModels`: providers alphabetically, then the MODEL column's label (name, falling back to id; id breaks label ties). Favorites are display-only sorting — the persisted `favoriteModels` list keeps its join order (favorite toggling is unaffected). Pinned by a jumbled-listing fixture test.

## [2.23.1] - 2026-09-24

> Entries below consolidated under 2.23.1: the 09-24 rc.1 wave tagged 2.22.0 → 2.23.1 back-to-back without retitling this section; the block covers all three.

### Fixed
- **`SESSION_LOG_FILE_NAMES` now carries the v4 artifact names** (`session.v4.jsonl[.zstd]`, dsh 0.1.7-rc.1's current Session format generation). Every store walk that stats the log — the retention janitor's mtime walk, the /resume size-floor and last-update map, `locateSessionLog` — was blind to every v4 session on an rc.1 host: the janitor never deleted aged sessions, and the resume byte floor judged every row as unknown-size. Surfaced by the podman e2e retention scenario (four "survived age rule" failures); a v4-name fixture test pins the list.

### Changed
- **e2e scenario suite rides the 0.1.7-rc.1 storage layout.** The settings assertions read the active profile's `cordis.patch.yml` (rc.1 removed the `~/.dsh/settings.yaml` sections; theme/login/limits persist through the per-entry profile patch now) with a structured upsert helper (`e2e/lib/patch-setting.mjs`); the retention seeder stamps Session format v4 (`encodeCurrent` refuses v3) and lays down `session.v4.jsonl.zstd` artifacts; the hard-stop ladder's registry pin moves to 0.12.1 (the leaf-deny fix — 0.12.0's stock deny list named the unregistered `ralph` and rc.1's fail-fast `tools.restrict()` aborted every dispatch); scenarios 69/71/75 run for real under the mock route instead of skipping on a stale settings.yaml probe. The e2e Containerfile no longer swallows a failed `npm install -g` behind `|| true` — a poisoned-but-cached layer made pnpm vanish for every later rebuild.
- **Sibling bundle ranges ride the 0.1.7-rc.1 wave.** All nine `@aiwayds/*`
  dependencies move to the newly published minors (`ask-router ^0.5.0`,
  `dcp ^0.12.0`, `llm-proxy ^0.6.0`, `llm-stats ^0.7.0`, `mcp-adapter
  ^0.5.0`, `model-sync ^0.6.0`, `profile-switch ^0.2.0`,
  `subagent-registry ^0.12.0`, `web-search-anysearch ^0.5.0`) — 0.x carets
  cannot cross a minor, so the floor bump is required for the wave's
  settings/message-model adaptations to install together.

### Added
- **Renderer support for the 0.1.7 message model.** `developer/message`
  events (the new tool-addition / tool-removal blocks) render as one
  system-class `ⓘ` line (`+name` / `-name`) in the transcript and join the
  remote-view durable rows; `system/message` stays non-conversational and
  renders nothing. Tool results follow the new role `'tool'` message shape —
  `toolCallId` / `isError` read at message level, content is the flat block
  list — everywhere (ToolPanel settle, subagent viewer, occupancy pricing).
- **The `/agents → l` limits panel mirrors the official subagent caps.** Two
  read-only rows show the dsh-subagent plugin's live
  `maxActiveSubagents` (default 8) and `maxDepth` (default 1) — read through
  the settings forms when the entry is loaded, annotated `n/a` when it is
  not — alongside this TUI's own `maxAgents` / `maxRounds` /
  `maxRoundsGrace` / fence toggles, which stay editable here. `AgentView.mode`
  accepts the catalog v1 `'unknown'` arm so catalog-derived children render
  tolerantly.
- **Session log V4 regression tests** (test/projcache.test.mjs): the
  projection-cache wrapper keeps V4-era records byte-identical, backfilled
  pre-V4 records stay schema-valid (fold-ineligible cache miss, never a boot
  failure), and the official `dsh-session-format-v3-to-v4` header migration
  edge runs and passes its target validator.
- **Plugin Manager metadata.** Added `icon.svg` and `locale/{en,zh-CN,ja,ko}.json` (`meta.title`/`meta.description` per the official `readPluginMeta` contract, which reads only the singular `locale/` dir — the bundled `locales/` i18n is untouched); `package.json` now declares the `icon`, files, and exports entries.

### Changed
- **Producer sources declare their own kind.** dsh 0.1.7 removed the shared
  `'plugin'` MessageSource kind; this plugin now injects its btw
  side-questions, maxRounds wrap-ups and Ctrl+G steers as
  `source: { kind: 'dsh-tui-pi', surface: … }` (src/source-kind.ts). The
  injection markers (`⚡`) recognize BOTH spellings, so pre-0.1.7 session
  logs replay with their markers intact on resume.
- `snapshotEvents()` call sites (replay/resume/fork/export/history viewer —
  15 hits) are annotated and kept on purpose: they re-consume raw events,
  which the 0.1.7 projection / `handle.read()` successor does not serve
  (soft-deprecated upstream, runtime unaffected).
- **Agent presets read the 0.1.7 registry; Cordis picker semantics updated;
  directory presets retired.** The `/preset` roster now comes from the host's
  `agentPresets` registry (`@deepseek-ai/dsh-agent-preset-registry`,
  `remoteExportList()` — the same face as the remote `agentPresets.list`
  RPC), so the roster follows the deployment's declared bundle-patch presets:
  `isDefault` is registry-provided (no longer guessed), the shipped order is
  `standard` / `ptc` / `minimal` / `cordis`, and a declaration that fails to
  activate stays listed with a ⚠ badge and its reason. `cordis` renders
  under its new upstream meaning — the plugin/preset **authoring** slot
  ("Creator"; the dynamic define/run tools were removed upstream) — and
  `ptc` rides the new PTC runtime (`workflow-ptc`/`ptc-runtime`). The `trust`
  field is gone (removed upstream with the old presets package). The 0.1.5
  directory scan (`agent.cordis.yml` + `preset.yml` roots) is dead upstream
  and survives only as a deprecated fallback for pre-0.1.7 hosts; on a 0.1.7
  host it finds nothing and `/preset` disables gracefully. **Users of
  directory presets:** re-declare yours as a bundle-patch row with the SAME
  id (see docs/features/preset-switch.md) — old directory presets are not
  read anymore, and sessions recorded under an id the registry no longer
  declares fail to resume. Switch / fork-at-turn / rememberPreset
  (workspace-presets.json) semantics are unchanged. The `/settings → Agent
  Presets` category now targets the registry's profile entry
  (`agent-preset-registry`: new-task default + picker toggle) instead of the
  removed `agent-presets` namespace.
- **dsh 0.1.7 settings migration — the configuration surface moved to the
  plugin's declared Config schema.** dsh-settings 0.1.7 removed the runtime
  `register` / watch API and the `settings.yaml` document. The plugin now
  declares its whole user-facing configuration as a static `Config` schema
  (every field `.volatile()`), the loader projects it into the settings
  surface, and `apply(ctx, config)` receives the live volatile references —
  all readers (`readThemePreference`, `readSubagentLimits`, `readModelPrefs`,
  …) go through `.get()` and no longer touch the settings service. The
  `dsh-tui` keys, defaults and semantics are unchanged.
- **Hot-reload rides `settings/document-updated`.** The 0.1.5 watch hook is
  replaced by the document-updated subscription: a committed volatile-only
  write (the `/theme` picker, `/settings`, `/language`, `/model` favorites,
  `/agents → l` limits) swaps the references in place and hot-applies with
  no restart — the old `'live'`/`'restart'` split is gone, everything is
  live. The `/settings` browser keeps its revision-guarded `mutate` write
  path and now lists settings-bearing plugin entries by their profile entry
  ids.
- **Entry id `dsh-tui` (was `tui-pi`)** in the bundle patch: the settings
  namespace IS the profile entry id under 0.1.7, so mounting as `dsh-tui`
  lets the one-time legacy import pick up every existing value. On the first
  0.1.7 boot the removed `~/.dsh/settings.yaml` is renamed
  `settings.yaml.imported` and its `dsh-tui:` section merges into the
  profile's `dsh-tui` entry config automatically — no user action needed.
- Dependency floor: `@deepseek-ai/dsh-settings` / `dsh-skill` /
  `dsh-user-questions` peers raised to `>=0.1.7-rc.1` (devDeps pinned
  `0.1.7-rc.1`).

## [2.21.0] - 2026-09-22

### Added
- **Scrollable answer window in the `/btw` overlay.** A long answer used to
  render as a fixed tail window (only the newest rows visible, `… N lines
  above`); the window now scrolls: `↑`/`↓` line-scroll, PgUp/PgDn page. The
  view stays pinned to the tail while streaming (newest rows always on
  screen); an explicit scroll-up detaches so you can read back through the
  answer while it keeps growing, and reaching the bottom re-attaches. Both
  ends of the overflow are named (`… N lines above` / `… N lines below`),
  and the footer carries an `↑↓ scroll` hint only when the answer actually
  overflows the window. Esc semantics unchanged — closing never stops the
  run.

### Notes
- Compatibility note (README): resuming under dsh 0.1.6 a session saved under
  0.1.5-rc.2 with reasoning content in subagent completion notices fails to
  serialize the first model request (upstream B-21, host-side data issue) —
  start a new session instead.
- CI hardening (no shipped-code change): the dsh CLI the CI installs is now
  the publish wave's own closure (npm overrides pin every `@deepseek-ai/*`
  range to its base version) with a dist-tag fallback, so an incomplete
  upstream publish wave can no longer redden CI.

## [2.20.0] - 2026-09-17

### Added
- **UI languages — one JSON file per language, Chinese first.** Every
  user-visible TUI string now resolves through an i18n catalog: flat
  `locales/<id>.json` files (`en.json` is the canonical byte-identical
  template; `zh-CN.json`/`ja.json`/`ko.json` ship fully translated — 638 keys
  each across the footer, panels, dialogs, pickers, settings browser, hotkeys
  manager, ask-user panel, subagent viewer, history/resume and every echo).
  `/language` **asks through the native ask-user panel** — the installed
  languages become one question (the current language first and tagged, so
  the panel's no-input timeout keeps it instead of switching); answering
  works on any registered surface (the TUI, or a phone through dsh-feishu)
  with first answer wins. `/language <id>` switches directly. The
  `/settings` browser's `dsh-tui.language` row opens an in-place picker
  instead of a raw text field. Switching applies live — the next
  repaint speaks the new language; the choice persists to the new
  `dsh-tui.language` key (18th key of the namespace, `applies: 'live'` via the
  settings watch hook, unknown ids fall back to `en`). Adding a language
  or partially overriding a shipped one needs zero code: drop `<id>.json` into
  `~/.dsh/locales/` — a same-id file merges per key over the bundled one, a
  new id registers as a new language (non-empty `name` + flat string entries;
  invalid files are skipped fail-open with a warning). Enforcement rides the
  test suite: every `t('…')` literal must exist in `en.json` (and vice versa),
  every bundled locale must carry exactly en's key set and per-key `{param}`
  placeholders. Known edges: `/settings` schema descriptions resolve at boot
  (restart to re-translate those), already-rendered transcript rows keep the
  old language until a rebuild, and command descriptions in the autocomplete
  list apply on restart.
- **Settings browser rebuilt — everything one level closer.** The `/settings`
  first level is now alphabetical: Agent Presets · General · Models · Plugins
  · TUI. The TUI namespace gets its own first-class category that drills
  straight into its fields (no intermediate namespace list), with the
  subagent knobs (`maxAgents` / `maxRounds` / `maxRoundsGrace` /
  `disableSubagent` / `registeredOnly`) collapsed under a **Subagent** group
  row (display-only grouping — settings.yaml paths never move). Settings
  namespaces registered by dsh plugins group under **Plugins**, so the
  catch-all *Other* category no longer appears. The Models category lists
  each configured provider with its **configured model ids as the value
  column** (empty when none are configured) and the API-key state in the
  description.

### Fixed
- **Quitting can no longer hang the terminal.** Ctrl+C×2 (and every other
  self-initiated exit) now goes through a guarded hard-exit: the exit is
  deferred one event-loop turn off the callback stack, and a Worker-thread
  watchdog SIGKILLs the process if the graceful exit has not landed within
  3 s. Root cause (caught live with `sample`): `process.exit` drained the
  libuv threadpool forever when a file-close completion raced the quit —
  the process hung after printing the resume hint, holding the terminal
  foreground with cooked mode restored but no shell to come back to.

## [2.19.0] - 2026-09-16

### Added
- **Ask User Question auto-answer timeouts — the panel never waits forever.**
  Every focused question carries a dual rule: an **idle window** (default
  5 min — any keypress restarts it, so an actively interacting user is never
  interrupted) and an **absolute cap** (default 10 min — fires even under
  continuous input). A firing timer auto-answers the focused question with the
  **recommended option** (first in the list, per the `dsh-tool-ask-user`
  contract), hops to the next unanswered question with fresh budgets, and —
  once nothing is left unanswered — settles the envelope directly (the review
  page is a human double-check an absent human cannot do); a review-phase
  timeout submits the answers already given. Safety and honesty guarantees:
  `plan-review` questions are **never auto-approved** (a non-approve option is
  picked instead), a half-typed sentinel buffer commits as the custom answer
  (the panel's existing commit-on-exit semantics), and every automatic pick is
  declared to the model in-band via a note in the answer's `custom` field
  (`Auto-answered after the no-input timeout: …`) — never silently passed off
  as a human choice. The panel footer shows a live `auto in m:ss` countdown
  while a timer is armed (riding the footer clock's 1s render, no extra
  timer), and a transient notice reports the auto-answer once it happens.
  Knobs follow the repo's standard precedence chain — settings.yaml
  `dsh-tui.askUser.{idleMinutes,absoluteMinutes}` > `DSH_TUI_ASK_USER_*` env >
  defaults; invalid settings emit one notice each, `<= 0` disables a rule, and
  both rules off reproduces the legacy wait-forever panel. Timers are
  re-read per ask (a committed settings change applies to the next question
  without a reload) and are fully inert when disabled — including never
  reading the injectable clock, so queue-clock tests stay aligned.

## [2.18.2] - 2026-09-14

### Changed
- **The `@aiwayds/dsh-profile-switch` floor is raised to `^0.1.2`** — the
  companion plugin's docs-only 0.1.2 (TUI pairing guidance, no-wiring install
  note) is the version this package is validated against; the previous caret
  range already resolved to it on fresh installs.

### Fixed
- **e2e scenario 22-search matches pi-tui 0.85.1's reworded placeholder** —
  the search overlay title changed from "Find transcript" to "Find in
  transcript" with the pi-tui 0.85.1 bump; the scenario needles still waited
  for the old wording and failed two assertions even though the overlay
  opened and worked. Test-infra only, no runtime change.

## [2.18.1] - 2026-09-14

### Fixed
- **`/profile-switch` + `/profile-cfg` no longer abort with "aborted due to
  timeout"** — the 2.16.0 extraction of the profile panels into the external
  `@aiwayds/dsh-profile-switch` plugin also dropped their names from the TUI's
  `MODAL_COMMANDS` set, but the TUI's submit dispatcher wraps *every* plugin
  command in the generic 90s guard, so the externally-registered commands
  fired it mid-configuration. Both names are re-whitelisted with
  never-aborting dispatch, plus a comment anchoring why externally-owned
  names must stay in the set.

### Changed
- **Theme picker layout** — the theme list renders as a single flex column
  sized to the widest theme label (floor 20, cap 28 columns) instead of a
  fixed ~40% share, so the live preview grows into the freed width (~98 of
  120 columns at the dual-pane threshold vs ~71 before). Row descriptions
  still exist and surface in the preview's title bar.

## [2.18.0] - 2026-09-12

### Added
- **Themes are now files** — the palette set moved from two hard-coded GitHub
  palettes to a `themes/` directory of 20 built-in JSON themes (10 light + 10
  dark: github, one, solarized, gruvbox, catppuccin, tokyo-night, ayu,
  material, nord, dracula, monokai, synthwave) with automatic discovery. A new
  theme registry (`src/theme/registry.ts`) parses the JSON contract (15
  required fields + 8 derived blend fields), scans the builtin `themes/`
  directory and the user theme directory, and merges user themes over
  built-ins by name. `/theme` now lists every registered theme, and
  `DSH_TUI_THEME` / `dsh-tui.theme` accept any registered theme name. Drop a
  `.json` file into `~/.dsh/themes/` (or `$DSH_HOME/themes/`) to register your
  own — same-name user themes override the built-ins. Invalid theme files are
  skipped with a warning, never a crash.
- **`/theme` live preview** — the picker is now a dual-pane overlay: the theme
  list on the left (flat two-level: `auto`, then every registered theme), and
  a mock chat page on the right that repaints with the SELECTED theme's real
  surface colors on every cursor move — user bubble, think panel, tool card,
  code block, assistant reply, input dock — so a theme is previewed before it
  is committed. Stacks vertically below 100 columns. Repeated `resolveTheme`
  calls now return the same bundle per palette (`WeakMap` cache), restoring
  `applyTheme`'s identity no-op guard.

### Changed
- **Unified slash-command registration** (`registerLocalCommand`): local
  dispatch and agent discovery registration (`ctx.commands.register`) share
  one helper — agentless bodies go through both, so autocomplete matches the
  web client.

## [2.17.0] - 2026-09-12

### Changed
- **`/profile-switch` + `/profile-cfg` now auto-mount with the TUI.** The bundle patch inserts `@aiwayds/dsh-profile-switch` (the ninth default dependency) directly, so upgrading profiles get the commands back with zero user action — no `bundles` edit needed. Profiles that also list the plugin explicitly are unaffected: its apply is idempotent across mounts (0.1.1).

## [2.16.0] - 2026-09-12

### Changed
- **Model profiles moved to the new [dsh-profile-switch](https://github.com/fan56/dsh-profile-switch) plugin.** `/profile-switch` + `/profile-cfg` are gone from this suite (panels, local stubs and MODAL_COMMANDS entries removed — the commands now come from dsh-profile-switch and work on the TUI *and* the web surface through the host's ask-user flow, instead of TUI-only panels). This plugin keeps the full read side: new sessions still seed from the `.dsh-profile` tree pin, `/agents` edits stay scope-aware of the pin, and the shared `$DSH_HOME/model-profiles.json` store is untouched. It now provides the `dshTuiModelSelection` bridge (its live selection ref) so dsh-profile-switch's switch applies to the current conversation live; without the bridge present that leg degrades to "next session", everything else works. `@aiwayds/dsh-profile-switch` now ships as a default dependency of this package — add it to your profile's `bundles` list to get the commands back.

## [2.15.0] - 2026-09-11

### Changed
- **The `/resume` display window widens from 7 days / 20KB to 30 days / 1KB, and the retention janitor's age window follows (7 → 30 days).** A real session idle for a fortnight (a handful of commands, a few KB on disk) used to vanish from the picker and could be deleted at startup before it was ever resumable. The 30d window covers a month's working set; the 1KB floor still hides e2e/demo stubs (~200B) while letting genuine short conversations through. Data and format are untouched — stored v0 logs still auto-migrate to the current generation on open. Both knobs stay configurable via `dsh-tui.resume.*` / `dsh-tui.retention.*` (settings > env > default).

## [2.14.0] - 2026-09-11

### Changed
- **dsh support floor raised to 0.1.5-rc.2.** `HOST_FLOOR` follows the 0.1.5 migration line: hosts below it get the startup warning and exit 1 (the `DSH_TUI_SKIP_HOST_CHECK=1` escape hatch still applies); rc.2 sits exactly at the floor and rc.1 now sorts below it. The dev closure and the e2e image ride rc.2 — a code-zero-diff re-pin of rc.1. READMEs and CONTEXT.md updated.

## [2.13.0] - 2026-09-10

### Changed
- **The Todos panel windows to 5 rows and auto-pages with the run.** The table used to render EVERY todo unbounded, so a 20-item plan boxed 20+ rows above the editor and squeezed the transcript. The visible slice is now re-derived per render by status priority — `in_progress` → `pending` → completed (done newest-first) — so each `todo/write` snapshot alone slides the window onto the newly active items: no timers, no keybindings, the status churn IS the paging. Rows keep their global plan numbers and a `· showing 4-8` header hint (range-compressed for scattered windows) accounts for hidden rows; lists of ≤5 render exactly as before. In the tail phase (fewer live rows than slots) the freshest ☑ rows fill in beside the frontier, keeping the window a pinned 5-row viewport that rides the active front to completion.
- **dsh closure moved to 0.1.5-rc.1** (dev pins, overrides, peer floors).
- **Live streaming rides `agent/assistant-stream` frames.** The 0.1.5 firehose delivers settlements only (`assistant/chunk` is gone). Start frames pin the attempt's turn/step; chunk frames drive the transcript typewriter, the think/tool phase machine, the occupancy estimate, and the child rows' live tail. A `streamDelta` replay op keeps the in-flight typewriter across theme/relayout rebuilds.
- **V3 session artifacts**: log discovery (`SESSION_LOG_FILE_NAMES`, remote-watch candidates) knows `session.v3.jsonl[.zstd]` and prefers the current generation over preserved legacy files.
- **Persistence seam normalization**: `list()` now returns `{header, revision, sizeBytes}` snapshots (`headerOf()` accepts both shapes); the removed one-shot `inspect` is replaced by `readPersistedSession` draining `open(id, 'read')` handles — /resume previews, /session info and the resume pre-check work on 0.1.5.

### Fixed
- e2e: default-model marker renamed `deepseek-flash`; the 66 seeder writes V3 headers via the new `encodeMaterialization` signature with audited-clean filler rows; `wait_pane` dumps the pane on timeout; the version assertion is generic semver.


## [2.12.0] - 2026-09-10

### Added
- **Synchronous spawn admission ledger — the maxAgents burst hole is closed.** The guard used to read the bridge's *async discovery* count, so every spawn call inside ONE assistant message read the same stale `live` value: a burst of six background `use_agent` calls defeated a cap of two, all six answering "Started background agent" (found live, session 9c777e88). Every allowance now records an in-flight ledger entry at grant time, and every newly discovered child consumes exactly one, so same-step bursts see each other and deny at the cap exactly. Credited-id reconciliation handles settle/discovery interleaving without phantom slots (a live-count delta would double-hold on a net-zero swap); a 30s TTL releases the slot of a spawn that failed after admission; children the guard never admitted (workflow/ralph provider spawns, foreign surfaces) can only consume a phantom entry — the estimate errs conservative, never above the cap.
- **The `subagent_status` model-facing board tool** — a read-only live board served straight from the bridge's real-time views and the policy's admission counters: cap headroom, per-child progress (rounds, tokens, context %, last tool, elapsed, retries), recent settles with outcomes, and the admitted/denied/pruned/in-flight counters. One call replaces probing spawn tools or re-deriving state from transcripts; registered host-level, so it is visible on every preset.
- **The `dsh-tui.registeredOnly` fence (the 15th settings key, default off)** — denies EVERY spawn tool except `use_agent` for TUI-scoped callers, so a child can only ever be backed by a registered agent definition (`~/.dsh/agents/*.md`). This closes the ad-hoc "implement \<task description\>" children that rode the native tools (found live the same day). Foreign surfaces stay fail-open; the fence reason outranks the cap reason; the knob is read live like every other. The denial teaches the equivalents — `background:true` for durable children, `resume`/`fresh` for continuation, parallel calls for fan-out — so the model redirects instead of retrying. `/agents → l` gains a fifth field row and an `r` shortcut; the bundled config skill documents the new key.
- **Runtime counters in the /agents limits panel** — the panel header shows `live · admitted · denied · pruned · in-flight (since TUI start)` when the policy handle is available.

### Changed
- The maxAgents denial message now directs the model what to do instead of only naming the cap: call `subagent_status` for the board, record the task with `todo_write` (pending), and dispatch it when a running agent finishes and frees a slot.

## [2.11.4] - 2026-09-10

### Changed
- The `@aiwayds/dsh-dcp` dependency floor moves `^0.7.0` → `^0.10.0` to pick up dsh-dcp 0.10.0 (the model-switch token-size gate for compaction notices) — same 0.x caret-boundary trap as the registry floor in 2.11.3: `^0.7.0` could never resolve past 0.9, so freshly installed profiles kept running dcp 0.9.x. The profile-side pin (`tui` profile) tracks the release per the rolling-latest policy.

## [2.11.3] - 2026-09-09

### Fixed
- **The round ladder was never wired** — THE "maxRounds is ignored" root cause: `bridgeCallbacks.onRoundCount` was assigned after `bridgeCallbacksWithTakeover` (a spread copy) had already been handed to the bridge, so the bridge held a callback object whose `onRoundCount` stayed `undefined` and the policy never saw a single round — no wrap-up injection ever fired, in any surface, since the knob shipped. The assignment now targets the object the bridge actually holds. Found by the new container e2e (scenario 75), not by unit tests (they call the policy directly).
- **`⏻` hard-stop records no longer race event folds** — the record moved from the view object (whose snapshot-spread updates raced the cancel's own `turn/end` and observably lost the field) to an authoritative per-bridge map, composed onto `getAgentViews()` output at read time.

### Added
- **Scenario 75-hard-stop** (container-only, offline via the mock LLM): dispatches a `deep: 0` agent whose frontmatter `maxRounds: 5` overrides the global `3 + grace 2`, whose mock persona never complies with the wrap-up, and asserts the full ladder end to end — wrap-up injected at 5 (⚡), force-stopped at 7 (⏻ stopped on the picker row, marker row `round 7 + grace exhausted, cap 5` in the viewer transcript, `⏻ hard-stopped @7` on the header), parent turn completing with the cancelled child's result. Also exercises the per-agent cap tier through the registry contract and the `/subagents` picker path.

## [2.11.1] - 2026-09-09

### Fixed
- The `@aiwayds/dsh-subagent-registry` dependency floor moves `^0.8.0` → `^0.10.0`: the per-agent round-cap tier needs the registry's `readAgentMaxRounds` contract export (introduced in registry 0.10.0), and a `^0.8.0` range can never resolve a 0.x minor beyond 0.9 — under it the probe silently degraded every dispatch to the global cap. The degradation path itself stays: an older registry (or a failed probe) still means the global cap, never a crash.

## [2.11.0] - 2026-09-09

### Added
- **The maxRounds hard-stop ladder** — the wrap-up injection is now stage 1 of a two-stage ladder, not a plea that can be ignored forever: a child that keeps burning rounds past `maxRoundsGrace` further rounds (default **7**, `dsh-tui.maxRoundsGrace`, `0` = warn-only, the historical behavior) is force-stopped by code — `cancel({kind:'user'}, {keepInbox:true})`, so a one-shot run settles `aborted` with its partial output in the parent's tool result while a continuable child's session and inbox survive for resume. Not an execution: a hard-stopped child is inspectable (Ctrl+G) and resumable, and its stop is reported through a new `⏻` marker on the compact line, the picker row, and a synthetic in-transcript marker row (`⏻ hard-stopped by maxRounds policy (round N + grace exhausted, cap M)`). The wrap-up message now warns the child about the grace window. Per-child caps resolve once and freeze (a mid-run settings edit never moves the goalposts between warn and stop).
- **Per-agent round caps** — an agent `.md` frontmatter `maxRounds` key (positive integer, fail-loud like `thinking`/`background`) overrides the global round cap for children dispatched under that agent, via a new registry contract export (`readAgentMaxRounds(label, dir)`: exact agent name first, then a unique display name; any ambiguity/absence/older-registry falls back to the global cap — a lookup failure can only narrow the resolution, never widen the limit). The lookup is lazy (at the child's first cap crossing, label→roster) and consumed through the existing dynamic probe seam.
- **Model route in the subagent surfaces** — the Ctrl+G viewer header is now two-to-three lines: identity+status, a route line (`provider/model · think level · mode`, the subagent transport demoted to the tail and only shown when it is not `spawn` — the old single line conflated the LLM route with the transport under one `provider` field), and the activity/budget line. Sources: the child's `request/header` call config (every child, one-shot included) or the continuable descriptor v3 route fields. The Ctrl+G picker row gains the model short name (`· hy3`).
- **Viewer/picker management keys** — `k ×2` in the transcript viewer stops that child (double-press confirm, same arm as `x ×2`); `s` in the Ctrl+G picker toggles rounds-descending sort ("which child burns hottest"); `K` in the picker stop-alls (`cancelAllChildren`); the picker footer documents both.

### Fixed
- **The maxAgents guard now covers TUI-descended children** — the guard (and the `subagent/start` prune) previously failed open for any caller without the surface marker, but the marker is only provided on the session setups the TUI itself runs: host-materialized children carry none, so a `deep ≥ 1` agent's spawn calls and any workflow fan-out under a TUI root were invisible to the cap. The enforcement scope is now "belongs to this TUI": a marked caller OR a live ancestor chain that roots at one (`session.header.parentSession` walk through `ctx.agents`, bounded at 4 hops with cycle protection; a broken chain or a foreign root — feishu, web — stays fail-open). The prune's ownership check rides the child's parent ancestry, so a foreign-rooted child is never pruned even when the cap is full.
- **Live counts reconcile against the authoritative listing** — the 600ms reconcile now also corrects the firehose-folded live view with `SubagentRuntime.listDescendants` (projection-backed, no event dependency): burst-parallel spawns are counted within one tick instead of overshooting the cap until events arrive, and a child whose events never bubble is registered (its rounds then come from the log scan) instead of staying invisible; one-shot children the listing reports inactive settle off the live board instead of holding a maxAgents slot forever. Merge only adds/settles — never removes, never resurrects a settled continuable.
- The maxAgents denial no longer points at a `list_agents` tool that does not exist in the distribution.

## [2.10.0] - 2026-09-09

### Added
- **Preset memory, per workspace**: the last `/preset` selection committed in a directory is remembered and becomes the next launch's selection in that directory — including the session-composition leg (`bridge.setAgentPreset` is seeded at startup, so the FIRST session of the day records `meta.agentPreset` and composes under the remembered preset instead of silently falling back to the server-side default). The toggle is `dsh-tui.rememberPreset` (default **on**; `false` in settings.yaml restores always-server-default); the toggle is read live, so a `/settings` change applies without a restart, and the store itself lives plugin-side at `$DSH_HOME/workspace-presets.json` (keyed by the session backend's project key — the model-profiles.json precedent: atomic tmp+rename writes, self-healing normalize, never fatal; a stale id whose preset was renamed/removed degrades to the stock default-selection behavior). Committed switches record (fresh, fork, and degraded-fork paths alike); a failed commit never records.
- **Stop-everything confirmation dialog**: the double-Esc stop no longer auto-fires after a 200ms window — that confirmed the press *timing*, never the *intent*, and the gesture's reach had grown to every running subagent. The second Esc now opens a dialog that states the blast radius (main turn generating? N subagents running?) with `Stop everything` (preselected; `1`/`Enter`) and `Cancel — keep everything running` (`2`/`Esc`). While the overlay is up the keymap yields it every app key, so a mashing user cannot double-commit. Replaces the old STOP_CONFIRM_MS timer, the held-key abort notice and the third-press fast path.

### Fixed
- **The Esc stop went blind exactly when only subagents were running**: the keymap's running gate read only the parent agent's mid-turn status, so with background/continuable children keeping the LLM busy after the parent turn ended, double-Esc resolved to a no-op and Ctrl+C cleared the editor — nothing could stop the burn. The gate now reads `bridge.hasRunningWork()` (parent status OR any live child), and the stop itself enumerates: `cancelAllChildren()` cancels every live child through the in-process registry handle (`ctx.agents.get(id)?.cancel({kind:'user'}, {keepInbox:true})` — the same idiom the maxAgents prune uses, since the wire `session.cancel` refuses subagent-owned sessions and a plain parent cancel only kills foreground children riding the tool-call abort signal). The Ctrl+C stop rides the same everything-stop.
- **The subagent viewer's `x ×2` never stopped anything** — it closed the panel (the footer honestly said `x ×2 close`, but with the stop paths above dead it read as a broken stop). It is now the per-subagent stop: on a RUNNING child the double press cancels that child (registry handle, `keepInbox`), shows a `⏹ canceling this subagent…` notice and keeps the panel open so the status flip is visible; on a settled child it keeps the close shortcut; when the cancel finds nothing live (a raced/vanished handle) it closes rather than dead-keying. The footer is now state-dependent (`viewerFooter`): `x ×2 stop` while running, `x ×2 close` when settled.

### Changed
- The bundled `dsh-tui-pi-config` skill's key table grows the `rememberPreset` row (13 keys) and gains troubleshooting entries for the stop dialog and preset memory; README (en/zh-CN) keyboard and configuration sections document the new stop semantics and the preset memory.

## [2.9.1] - 2026-09-09

### Changed
- The bundled skill is renamed `dsh-tui-pi` → `dsh-tui-pi-config` (ecosystem-wide convention: config/usage-guide skills end with `-config`). Bundled skills are registered in-process with zero on-disk footprint — updating the package and restarting dsh migrates the name automatically; the old `/dsh-tui-pi` slash invocation stops resolving. README skill mentions updated.

## [2.9.0] - 2026-09-08

### Added
- **内置技能（bundled skill）**：插件随包注册 `dsh-tui-pi` skill（`skills/dsh-tui-pi/SKILL.md`，经 `ctx.skills.registerProvider`，与 dsh-vault / dsh-llm-proxy 同款机制；顶层 `inject` 相应加入 `'skills'`）。用户在会话里问 TUI 主题/面板/footer、子代理并发与轮数、模型收藏与隐藏、会话保留清理或 `/resume` 过滤时，agent 自动加载指南；指南核心是一段 ask_user_question 交互式配置向导——只问三题（主题 auto/light/dark、面板高度 `'1'`/`'5'`/`'7'`/`'10'`/`'all'`、并发 `maxAgents` 4/8/0），代写 settings.yaml 顶层 `dsh-tui:` 段（只写问过的键），细调项指向全键表（12 键 / 15 叶子值 + 全部 `DSH_TUI_*` 环境变量，retention/resume 组优先级 settings.yaml 显式值 > env > 默认）与排障条目。包随 `files` 新增 `skills/` 发布；`@deepseek-ai/dsh-skill` 以 peer（`>=0.1.2-rc.1`，optional）+ dev（`0.1.2-rc.1`）声明。
- **README（en/zh-CN）「配置 / Configuration」一节补全**：此前沿用段落只覆盖 retention/resume 加 panelHeight/iconSet/cacheHitMode 一笔带过——`theme`、`maxAgents`、`maxRounds`、`disableSubagent`、`footerHints`、`favoriteModels`、`hiddenModels` 七个键从未文档化，现以全键表补齐（含默认值与作用），并指向内置 skill。
- 新增 `test/skill.test.mjs`：provider 注册、候选元数据（500 字符路由预算、resourceBase 指向打包的 skills/ 目录）、get() 去除 frontmatter、硬编码 description 与 SKILL.md frontmatter 反漂移断言、`stripFrontmatter` 边界。

## [2.8.3] - 2026-09-08

### Fixed
- **Background subagent runs now show their registered nickname instead of a permanent `subagent <id8>`** — a background continuable child (dsh-subagent-registry's `use_agent` background leg, any native continuable spawn) gets its identity `subagent/descriptor` written as part of the child's **constructor seed**, and constructor seeds do not emit on the `session/event` firehose (dsh-session's `firstLiveSeq` contract). The bridge's label refinement lives on the firehose path, so it never fired for exactly the runs users need named: the live Agents board and Ctrl+G kept the anonymous discovery label forever, making a registered agent's background run indistinguishable from an anonymous spawn. Foreground one-shot children were unaffected — their descriptor is appended at runtime and streams fine. The fix routes the refinement through `reconcileChildRounds`, whose incremental scan of the child's authoritative in-process log already runs every 600ms and sees seed events: it now folds the descriptor with the same rules as the event path (provider/mode always; label only when present, so anonymous native spawns keep their honest `subagent <id8>`), gated on an actual change (already-refined views are a no-op, no extra `onLive`), and re-emits the live board once per tick when something changed. Children recovered after a TUI restart refine the same way.

## [2.8.2] - 2026-09-07

### Fixed
- **The footer hint no longer advertises the removed `Tab` preset binding** — the hint bar's preset segment still read `Tab: preset` after 2.7.0 unbound the key (a deliberate no-op since the confirmed three-way switch landed), so the footer told every user to press a dead key. The segment now reads `/preset: switch`, pointing at the only switching path; the width guards and the stale 103-column comments were brought along.

## [2.8.1] - 2026-09-07

### Fixed
- **Shipped presets are discovered from the running dsh install, not from hard-coded global prefixes** — `resolvePresetRoots()` probed exactly four absolute paths (homebrew / `/usr/local`), so on any other install layout (nvm-managed node, a custom npm prefix, pnpm global) the `/preset` roster went silent: only user presets from `~/.dsh/.agent-presets/` showed and every dsh-shipped preset (standard / minimal / cordis / ptc) vanished (#3). The `--profile tui` in the report was context, not cause — a profile changes which plugins load, never where the host's presets package lives. The shipped root now resolves dynamically: walk up from the running dsh entry script (real path'd past the bin shim) probing `<dir>/node_modules/@deepseek-ai/dsh-agent-presets/presets` — the same physical copy the host itself composes sessions from, so the roster always matches the ids a `/preset` switch can apply; then a module-closure resolve from the plugin (monorepo dev runs); then the old four-path probe as a last-resort fallback. Reconstruction of the reporter's nvm-style off-prefix install is covered end to end in `test/preset.test.mjs`.

## [2.8.0] - 2026-09-07

### Added
- **`dsh-tui.cacheHitMode` — choose what the footer CH segment reports** — `lastMessage` (the new default): the latest assistant message's own cache-hit rate (cacheRead ÷ (input + cacheRead + cacheWrite) of that single request), matching the pi-tui / pi-powerline-footer footer semantics; `session`: the previous session-cumulative rate over the whole session's input traffic. The mode is read live on every footer render, so a `/settings` change applies on the next repaint; the CH segment hides until the selected mode has a sample. Bridge stats gain `lastMessageCacheHitRate` (per-message rate; reset on `/new`, rebuilt by replay, untouched by route changes — a usage-less message leaves the previous sample standing).
- **e2e `71-cache-hit` scenario** — the footer CH mode verified end-to-end in the container: the mock LLM gains `E2E_CH_TRIGGER` phases whose usage carries OpenAI `prompt_tokens_details.cached_tokens` (mapped to cacheRead by pi-ai's adapter); two scripted turns bill 90% / 20% per-message (55% cumulative over the fresh session), and the scenario asserts no CH before usage → `CH90.0%` after turn one → `CH20.0%` in the default lastMessage mode (stale 90% and cumulative 55% both absent) → an external `cacheHitMode: session` settings.yaml edit flips the same segment to `CH55.0%` live, no restart.

## [2.7.1] - 2026-09-05

### Changed
- **/history: oversized turns truncate instead of stalling** — a turn whose assistant content exceeds `MAX_DETAIL_LINES` (4000 source lines) builds only the budgeted prefix and ends with a dim `… <N> more lines truncated — /resume <short-id> for the full turn` marker; selection of pathological turns no longer freezes the panel on a full Markdown parse.
- **a resize no longer kicks the /history list out of filter input** — `rebuildListPanel` re-engages the engaged filter on the rebuilt TablePanel (query, cursor and input mode all survive; new public `TablePanel.beginFilterInput()`).
- **Clean-uninstall documentation and coverage** — README/README.zh-CN gain an Uninstall section (removal steps + the full on-disk artifact inventory), and the boot smoke gains an uninstall leg asserting `dsh plugin remove` reconciles the profile tree back to stock.

### Fixed
- `turnSeedSlice` now slices at the SELECTED fold's own end seq — a damaged log with duplicate turn numbers no longer cuts a fork short at the first match.
- Dead references to the retired HANDOFF.md removed from AGENTS.md / README / README.zh-CN.md; dead `else` branch in the history browser's picker cancel path removed.

## [2.7.0] - 2026-09-05

### Changed
- **BREAKING: `Tab` no longer cycles agent presets** — the `preset-cycle` app binding is removed (Tab is unbound, with no replacement); an entry referencing `presetCycle` in `~/.dsh/keybindings.json` is ignored with a warning notice now. Preset switching is `/preset`'s explicit flow only.
- **/preset switching is a confirmed action that takes effect immediately** — with a live session, every switch path (picker `Enter`, `/preset <name>`, `/preset next`) opens a confirmation dialog (*Switch preset to \<name\>?*; *Restart session on \<name\>?* when the target is already selected) with exactly three options: **Fork & switch** — the new session on the preset is SEEDED with this conversation (the log through the last completed turn, compaction included; the transcript replays it and the old session stays resumable via `/resume`); **Fresh start** — a new empty session on the preset (the same detach path as `/new`); **Cancel** — nothing changes. Without a live session the selection applies directly (the first submit already creates the session on it). This removes the old footgun where the footer's preset silently disagreed with the live session until the next session happened to be created. New `src/preset-dialog.ts` (pure reducer + panel, the fork seed slicer, and the injectable `performPresetSwitch`); bridge gains `forkCurrentSession` (seeded `agents.create` + rebind; the teardown runs first — the TUI surface service cannot host two live agents — so a failed fork leaves the old session detached but resumable via `/resume`); `cyclePreset` → pure `peekNextPreset`.

- **/history: fork at turn (`f`)** — the browser can now branch a NEW session at the selected turn and switch to it: the new session is seeded with the browsed session's events through that turn's `turn/end` (inclusive — the state as the turn finished; the in-flight turn stays out), under the CURRENT preset selection (no preset change), and the transcript replays the carried history. Works on live sessions and cold-read (`/history <id>`) sessions alike — fork any stored session at any turn without resuming it. A confirmation dialog (*Fork at turn N?*) carries the semantics (turns through N of M; later turns stay in the current session, resumable via `/resume`); a failed fork keeps the browser open with the error and never touches the original session. New `src/history-fork.ts` (pure reducer + panel) and `turnSeedSlice`; rides the bridge's seeded `forkCurrentSession`.

## [2.6.0] - 2026-09-05

### Added
- **`/history` — the read-only two-pane history browser** (ADR 0003, CONTEXT.md "History browser"): the left pane lists the browsed session's completed turns (turn number + user-message preview, seq order — a list, not a tree), the right pane shows the selected turn's user prompts, step replies (Markdown) and per-tool call summary; `Enter`/`c` refills the editor with the turn's prompt (plain `setText`, never submitted), `s` swaps the browsed session through a `/resume`-style picker, `[`/`]` page the detail. Bare `/history` snapshots the current live session (no live updates while open); `/history <sessionId>` cold-reads any stored log via `sessionPersistence.inspect` — no writer lock, no resume, no agent activation. New `src/history.ts` (viewer + session picker) and `src/history-turns.ts` (pure `SessionEvent[] → completed Turn[]` fold), 33 tests.

### Changed
- **/history: fixed-window geometry + two-pane focus model** — the browser mounts at 90% × 85% of the terminal and renders exactly its line budget (short turns pad blank rows, long ones scroll; a selection change can no longer resize the window — only a terminal resize re-derives it), and the keyboard gains a focus model: `→` moves it to the detail pane (↑/↓ line-scroll, PgUp/PgDn or `[`/`]` page; `/`, `c`, `s`, Enter inert there), `←`/Esc steps back, Esc grades detail → list → applied-filter-clear → close, and focus is visible — the list's ▸ cursor demotes to `›`, the detail title turns accent bold with a `← list · ↑↓ scroll` footer hint.

## [2.5.0] - 2026-09-03

### Changed
- **companion plugins ride their rc/stable-line releases** — all eight bundled dependency floors move to the versions published alongside the dsh rc/stable policy change: `@aiwayds/dsh-ask-router ^0.4.0`, `@aiwayds/dsh-dcp ^0.7.0`, `@aiwayds/dsh-llm-proxy ^0.4.0`, `@aiwayds/dsh-llm-stats ^0.5.0`, `@aiwayds/dsh-mcp-adapter ^0.4.0`, `@aiwayds/dsh-model-sync ^0.3.0`, `@aiwayds/dsh-subagent-registry ^0.8.0`, `@aiwayds/dsh-web-search-anysearch ^0.3.0` (pnpm-lock converged in the same change)
- **dsh host floor moves to the rc/stable line: `>= 0.1.2-rc.1`** — the peerDependencies range (`@deepseek-ai/dsh-user-questions`), the devDependencies pin, and the startup host-version guard's `HOST_FLOOR` all leave the alpha line (the guard's unsupported-host upgrade hint now reads `npm install -g @deepseek-ai/dsh@next`)
- **CI, release and e2e retire the `@alpha` dist-tag** (policy 2026-09-03) — ci.yml, release.yml and e2e/run-e2e.sh resolve the newest of the `latest` (stable) and `next` (rc) dist-tags at runtime, never hand-pinned; when a stable 0.1.2+ lands on `latest` it wins over the rc by plain semver compare. The e2e Containerfile drops the `DSH_VERSION=alpha` default (empty default + an explicit required-build-arg guard; `run-e2e.sh` forwards the resolved version as `--build-arg`)
- **README declares rc/stable-only support** — `Requires dsh >= 0.1.2-rc.1`; the alpha line is no longer supported (ADR 0002 marked superseded)

## [2.4.0] - 2026-09-03

### Added
- **startup host-version guard** — `apply()` resolves the `@deepseek-ai` closure version the plugin actually loads against and compares it against the peer floor (`0.1.2-alpha.4`, kept in lockstep with the peerDependencies range); an older host (the shipped 0.1.1-rc.2 stable line included) gets a one-line warning with the found version and the `npm install -g @deepseek-ai/dsh@alpha` upgrade path, then a clean exit (code 1, no stack trace) instead of raw TypeErrors deeper in boot. An unresolvable or unparsable closure version fails open with a warning (the guard is a human-readable exit, not install validation); `DSH_TUI_SKIP_HOST_CHECK=1` opts out. New `src/host-version.ts` (parse/compare on the semver subset dsh ships) + `test/host-version.test.mjs` 7 cases.

## [2.3.0] - 2026-09-03

### Added
- **e2e: two scenarios close the biggest default-feature gaps in the podman suite** — `69-btw` drives `/btw` end-to-end offline over the 68 mock route (idle paths: bare `/btw` usage text, the idle-rejection notice, the `--model` argument error; busy paths under a ~42s mock main turn: the framed overlay with the side model label, `Thinking…` → streamed answer, `btw queued (position 1)` + the overlay's `· 1 queued` status, the `Not kept in the session` badge, the promote-under-overlay notice, the live reopen via bare `/btw`, the screen-level not-persisted proof after Esc, and the Last-btw review); `74-profiles` covers the 2.2.0 model-profiles surface with zero model traffic (`/profile-switch` seeded roster → apply + `.dsh-profile` binding → the `● work` marker → `p` unpin; `/agents` scope-aware edits land in `model-profiles.json` under the pin with the frontmatter untouched, and in the agent file itself without it). `lib/mock-llm.mjs` gains two body-keyed phases — `E2E_BTW_Q` (checked first: the side call's snapshot embeds the main prompt) and `E2E_BTW_MAIN`'s slow tick stream.

### Changed
- **dependency floor: `@aiwayds/dsh-subagent-registry ^0.7.0`** — 0.7.0 adds continuable background dispatch (`use_agent` gains `background: true`, returning a durable subagent id immediately) and the `ask_agent` follow-up tool (steer a running child or get the reply from a finished one; `askToolName` config, default `ask_agent`); pnpm-lock converged to the published 0.7.0 and the dev type closure moved to dsh 0.1.2-alpha.5 (the peer floor stays `>=0.1.2-alpha.4`)

## [2.2.0] - 2026-09-02

### Added
- **per-workspace agent model/thinking composition** — an agent's runtime model/think values compose at spawn time from the frontmatter baseline plus the pinned profile's per-agent overrides, via the `@aiwayds/dsh-subagent-registry@^0.6.0` contract (`composeAgentRuntime` / `workspaceProfileName` / `readModelProfilesDoc`; a built-in equivalent covers the registry's absence); non-empty entries override, empty/missing/null values fall back to the baseline

### Changed
- **profile apply no longer writes global agent frontmatter** — `/profile-switch` binds the tree (`.dsh-profile`) and composes at spawn instead of rewriting `~/.dsh/agents/*.md`, so a profile applied in one workspace no longer leaks into every other workspace (the cross-workspace crosstalk fix)
- **`/agents` edits are scope-aware** — with a workspace profile pin, model/think edits land in the profile's per-agent overrides (`model-profiles.json`) with the frontmatter bytes untouched; unpinned trees keep writing the frontmatter baseline; the dead `planAgentApply` write-plan path is removed and agentsDir resolution aligns to `$DSH_HOME`
- **dependency floor: `@aiwayds/dsh-subagent-registry ^0.6.0`** — pnpm-lock converged to the published 0.6.0 in the same change
- **docs** — CONTEXT.md floor claims updated to the actual `>=0.1.2-alpha.4` peer floor; README's dangling ADR 0002 link repaired

### Fixed
- **e2e: the 66-retention-resume seeder resolves the host persistence backend dynamically** — probes `npm root -g` for the nested and npm-flat global layouts instead of hard-coding one, and fail-fasts with both candidates before touching fixtures (a seeder miss used to make the janitor "removed" checks pass vacuously)

## [2.1.1] - 2026-09-02

### Changed
- **e2e docs** — scenario table restored for `22-search` / `60-preset`; the container host now resolves from the rolling `@alpha` dist-tag (was the stale `0.1.2-alpha.3` pin), overridable via `--build-arg DSH_VERSION=<version>`

### Fixed
- **the podman e2e suite is green again on the current host line** — the `66-retention-resume` seeder passes the `dsh-session-persistence-jsonl@0.1.2-alpha.4` materialization contract (`encodeMaterialization({ meta }, events)` storage descriptor; the bare-meta call shape was the alpha.3 contract)

## [2.1.0] - 2026-09-02

### Added
- **default dependencies now bundle `@aiwayds/dsh-mcp-adapter`, `@aiwayds/dsh-model-sync`, `@aiwayds/dsh-llm-proxy` and `@aiwayds/dsh-web-search-anysearch`** — installing the package puts them into the profile's `node_modules`; activation still follows the profile's `bundles` list. The READMEs now recommend installing `@aiwayds/dsh-llmwiki-memory` (OKF topic memory for dsh)

### Changed
- **dependency floors bumped to the current npm latest** — ask-router `0.3.0`, dcp `0.6.0`, llm-stats `0.4.0`, subagent-registry `0.5.0`; pnpm-lock regenerated in the same change

## [2.0.2] - 2026-09-02

### Fixed
- **the projection-cache boot-crash fix now covers plain `dsh --profile tui` boots, launcher or not** — 2.0.1 shipped the migration only behind the `dsh-tui-pi` launcher's preflight, but product users start dsh directly and never ran it. The bundle patch now disables the stock `session-projection-cache` row (guarded by `name`, so a renamed future row is skipped with a warning, never disabled blindly) and inserts a wrapper entry (`tui-pi-projcache` → `@aiwayds/dsh-tui-pi/projcache`) that re-exports the stock module unchanged but runs the record migration at module-evaluation time — the one hook the loader reaches strictly before the stock plugin's `Service.init`, so the legacy records are backfilled on disk before the domain opens and the first post-upgrade boot survives instead of crashing. The wrapper entry mirrors the stock row's `writeEveryEvents`/`writeIntervalMs` config (the schema requires them). The migration core moved to `src/preflight-projcache.ts`, shared by the wrapper and the launcher's CLI preflight; the boot smoke now seeds a legacy record into its scratch home and asserts the rescue (boot survives, record backfilled, backup written)

## [2.0.1] - 2026-09-02

### Fixed
- **Boot crash on dsh 0.1.2-alpha.4 with legacy session_projcache records**: the `dsh-tui-pi` launcher now runs a preflight migration (`bin/preflight-projcache.mjs`) before `exec dsh`, backfilling `identity.isSeeded: false` and `identity.inheritedEventCount: 0` on every legacy record under `<DSH_HOME>/storages/session_projcache/sessions/` — alpha.4 fail-fasts on those fields at storage-open time and old records (0.1.1-rc.2 era) crashed the whole boot. Each rewrite is backed up next to the original and applied atomically; already-migrated records are left byte-identical; unparsable records are skipped with a warning; any preflight failure is swallowed so startup is never blocked.

## [2.0.0] - 2026-09-02

### Changed
- **BREAKING — dsh host floor `>= 0.1.2-alpha.4`, rc-line support dropped** (ADR 0002; adapted against `0.1.2-alpha.3`, the closure re-tracked to `0.1.2-alpha.4` before shipping): all rc/alpha dual paths and feature-detection are gone, single-target alpha only
  - ask-user answers on the Agent-scoped `'user-questions/request'` cordis waterfall only — the rc-era `ctx.userQuestions.registerProvider` slot (and its `DUPLICATE_PROVIDER` yield + `isDuplicateProviderError` classifier) is deleted; the dsh-ask-router surface path is unaffected
  - dsh-settings removed the `settingsNamespace()` runtime helper: the `dsh-tui` / `llm-pi-ai` / `llm-deepseek` / `agent-default-model` namespaces are plain literals now (type-level brand check via `SettingsNamespaceInput` + host-side runtime validation)
  - `permissionPresets.current()`/`set()` take the `Session` (alpha.3 folds knob state through the session projection) instead of the raw event array
  - the ask-user guidance system-prompt section rides `systemPrompt.getSectionOrder('PTC_ONLY')` instead of the hardcoded numeric order 112 (alpha.3 replaced the numeric constants with `getSectionOrder`/`getContextOrder`)
  - the `'todo/write'` event type comes from `@deepseek-ai/dsh-tool-todo` (moved out of dsh-session in alpha.3) via its SessionEventMap augmentation
  - preset discovery probes only the `@deepseek-ai/dsh-agent-presets` package layouts (the pre-alpha `<dsh install>/config/agent-presets` probe and the `metadata.yml` legacy fallback are gone; alpha ships `preset.yml` only), and the English mapping drops the `code` id — the shipped alpha roster is standard/minimal/cordis/ptc
  - peers: `@deepseek-ai/dsh-user-questions` `0.1.1-rc.2` (exact) → `>=0.1.2-alpha.4` (floor); devDependencies pin `0.1.2-alpha.4`; pnpm-lock regenerated in the same commit
- **CI/resolution moves to the rolling `@alpha` dist-tag** (ci.yml + release.yml) — `latest` still points at the rc line the plugin dropped; the daily schedule stays so alpha.4+ drift surfaces within a day; new `scripts/smoke-boot.mjs` boots the packed plugin in a scratch dsh profile (mount + loader-clean boot proof) as a CI gate; e2e container pins `DSH_VERSION=0.1.2-alpha.3`

## [1.3.1] - 2026-09-01

### Added
- **`@aiwayds/dsh-llm-stats@^0.3.0` ships as a default dependency** so fresh installs of the TUI profile carry the stats plugin out of the box; activation still follows the profile's `bundles` list

## [1.3.0] - 2026-09-01

### Added
- **slash-command output containing a GFM table renders as a real table** — `renderCommandEcho`'s success branch (extracted as `appendCommandText`) routes captured output through the pi-tui Markdown component when it contains a GitHub-flavored-markdown table, so plugin reports like `/llm-stats` draw framed, styled tables instead of raw pipe rows. A new `hasGfmTable` gate keys on a strict multi-column separator row, so ASCII dashed rules (`|------|`) and plain-text command output keep the unchanged fallback; session replay shares the same path. +4 messages tests (16 → 20, full suite 1112)

### Changed
- the generic slash-command guard (wedge protection) raised from 30s to 90s — slow but legitimate commands (model-backed handlers, network round trips) no longer get clipped; whitelisted modal commands keep the never-aborting signal
- `/wiki` and `/vault backup|restore` are whitelisted from the generic command guard — both outlasted the 30s `AbortSignal.timeout` and died with a spurious "aborted due to timeout" while the panel stayed open

## [1.2.4] - 2026-08-31

### Added
- per-feature docs gain the second demo batch (real config, real model) embedded via GitHub user-attachments — footer, think & tool panels, subagents, DCP and themes
- a preset-switching guide (`docs/features/preset-switch.md`, linked from both READMEs) covering the entry points (Tab / `/preset`), the shipped roster, and the two mechanics that routinely surprise: a switch is read only at session create (existing sessions need `/new`; `/resume` ignores the selection), and a preset gates only the agent-plane composition — profile-plugin tools like `use_agent` stay visible on every preset

## [1.2.3] - 2026-08-31

### Fixed
- `/profile-switch` is workspace-scoped — switching used to persist the profile's default model through the global agent-default-model (`settings.yaml`) and drive every panel's ● current marker from the machine-wide pointer, leaking into every other workspace; Enter now writes/rebinds a clean `.dsh-profile` for the current directory tree (hand-decorated files are refused, never clobbered), other trees keep their own binding or the global default, and the global default model remains `/model`'s write. +3 tests (bind/bound), 1108 green

### Changed
- README feature sections split into per-feature docs (`docs/features/<name>.md`); the in-repo demo-video embed experiment was reverted — `*.mp4` stays gitignored, videos move to GitHub user-attachments

## [1.2.2] - 2026-08-31

### Fixed
- the startup plugin tree resolves each user plugin's installed version from the profile root — the resolver anchored at this plugin's own module URL, so `link:`-mounted checkouts read the repo's dev `node_modules` (stale labels, e.g. subagent-registry 0.3.0 vs the installed 0.4.0) and plugins outside the dev closure rendered without a version at all
- `@aiwayds` runtime dep floors relaxed from exact `0.3.0` pins to carets — subagent-registry `^0.4.0`, dcp `^0.5.1`; the exact pin made fresh installs pull a stale nested copy whose version the plugin tree then reported

### Removed
- the deprecated `dsh-model-sync` mount — upstream archived it on 2026-08-28, and the stale bundle-patch insert crashed the whole plugin tree at boot (`ERR_MODULE_NOT_FOUND`) once a profile dropped the package

## [1.2.1] - 2026-08-30

### Added
- the startup plugin tree shows each user plugin's installed version (`├─ @aiwayds/dsh-feishu@0.5.0`) — resolved from the profile's own install tree by walking up from the specifier's resolved entry to the nearest package.json (bare specifiers and dev `file:`/path entries both work; an `exports` field that hides package.json cannot break it). Best-effort: an unresolvable plugin renders its plain name as before; base rows stay collapsed and unversioned

## [1.2.0] - 2026-08-30

### Added
- **Fullscreen transcript search** (`Ctrl+Shift+F`) — pi-tui ships the search wiring itself (input overlay anchored top-right, `enter`/`ctrl+g` and `shift+enter`/`ctrl+shift+g` navigation, escape to close) over the layout root's primary ScrollView, which is our transcript. Dispatch order keeps the app key chain safe: TuiAltScreen's viewport listener registers in its constructor, before the app-level Esc/Ctrl+C chains, so while the search is open enter/escape/ctrl+g are consumed modally. The footer hint bar gains a toggleable `Ctrl+Shift+F: search` segment (default on, `dsh-tui.footerHints.search`; the default hint grows 117 → 140 columns). e2e: new `22-search` scenario drives open/query/navigate/close/reopen over a real PTY
- **Fullscreen selection copy lands in the system clipboard** — releasing a drag selection copies through our clipboard ladder (native `pbcopy`/`wl-copy`/`xclip`/`xsel`/`clip` + OSC 52 with a verified success path) via TuiAltScreen's `copySelection` option; pi-tui's bare-OSC-52 fallback shows "Copied!" while leaving the system clipboard untouched on macOS Terminal.app and tmux without passthrough. `DSH_TUI_COPY_ON_SELECT=0|false|off` keeps selection visual-only (default on, matching the always-copy behavior pi-tui 0.84.2 always had; any other value stays on so an invalid setting can never silently disable the feature). Mouse-mode ownership is unchanged (dsh writes the button-motion set; `DSH_TUI_MOUSE` still governs it)
- **User-message image attachments render in the transcript** (`src/attachments.ts`) — dsh records attached images in user content as `ImageBlock`s whose attachment is a content-addressed reference (attachmentId embeds the sha256; bytes live under `$DSH_HOME/attachments/v1/objects/`). The transcript renders a muted placeholder the moment the event arrives and swaps it for a pi-tui `Image` component once `readImageFile` delivers the verified bytes — a real bitmap on kitty/iterm2 terminals (Kitty, Ghostty, WezTerm), the component's text fallback (shortened filename + mime) elsewhere. A failed load (missing object, corrupt digest, metadata mismatch) degrades to a muted `unavailable (<code>)` note; the transcript never blocks or throws. Session replay covers images automatically (resume feeds historical `user/message` events through the same path); the session echo of a locally submitted prompt still dedupes the text bubble but renders attachments that arrived from other surfaces (web / feishu); at most 8 bitmaps per message, extra blocks collapse into a `+N more` line
- **LaTeX → Unicode math rendering** in assistant messages — pi-tui's Markdown component (since 0.84.0) renders `$...$` inline and `$$...$$` display LaTeX as terminal-friendly Unicode (`e^{iπ}+1=0`, `∫₀¹ x dx`); assistant text already renders through that component, so this arrives with the dependency bump. Pinned by tests against the plugin theme; known upstream quirk (pi shares it): a literal `$$` pair in prose is consumed as display-math delimiters

### Changed
- **`@earendil-works/pi-tui` `0.84.2` → `0.84.4`** — brings the image-heavy-output V8 string-limit crash fix (prerequisite for image rendering), terminal capability overrides (`PI_HYPERLINKS` / `PI_IMAGE_PROTOCOL` / `PI_TRUE_COLOR` env), `copyOnSelect` selection handling, terminal word-selection joiners for double-click (paths and kebab-case tokens stay whole), and the markdown table-cell style-prefix fix. Mouse parsers and StdinBuffer are byte-identical between the two versions (verified by diff and a coalesced-input probe)
- **CI closure pin `@deepseek-ai/dsh` `0.1.0-rc.8` → `0.1.1-rc.2`** (ci.yml + release.yml) — CI now typechecks against the same closure as dev machines. The rc.8 closure predates the dsh attachment subsystem (`dsh-attachment` / `dsh-attachment-local`), so the new image-rendering import would fail the gate; rc.2 ships it (196-package closure, matches the link-dsh-closure source)

### Fixed
- the mouse-garbage diagnosis corrected (no behavior change): the upstream input path splits coalesced SGR mouse chunks per sequence (StdinBuffer, verified empirically), so the 1.0.x "escapes pi-tui's single-sequence parsers" theory was a plausible mis-attribution — the shipped button-motion default remains the right mitigation under cmux regardless, since idle-motion bursts simply stop existing

## [1.1.0] - 2026-08-30

### Added
- `/btw` — by-the-way side questions while the main task runs: one tool-less one-shot model call (same model as the session unless `--model provider/model` overrides the route) over a read-only recent-conversation snapshot (`DSH_TUI_BTW_CONTEXT_MESSAGES`, default 6, clamped 0–50), streamed into a temporary framed overlay. Nothing enters the session log, the inbox, or any main-line model request; Esc closes the overlay without stopping the call — the finished exchange lands in an in-process last-btw slot and bare `/btw` reopens it (the live run, or the last exchange once settled). One side call at a time with a bounded queue (5); `/new`, `/resume`, a remote takeover and the stop gesture cancel the running call and drop the queue; the idle main line refuses `/btw` (a normal prompt is strictly better there — tools, history, full context). Snapshot filtering keeps real user prompts only, so `agent.inject()` synthetic context (file notices, skill content) never crowds the dialog window. Placement rationale: `docs/adr/0001-btw-tui-owned-command.md` (TUI-owned command, not an independent plugin)
- 51 unit tests for the btw decision layer (arg parsing, snapshot assembly, single-flight queue, stream consumption, controller cancel/queue races); e2e: the node dist tarball pulls through the npmmirror binary mirror (nodejs.org is unreachable from the e2e container's network; `ARG NODE_DIST_BASE` switches back)

## [1.0.8] - 2026-08-29

### Changed
- the `cordis` preset label is `Cordis` (the preset id / framework name) instead of 1.0.7's `Create` — the official 创造模式 reads as a rendering, and the id is what the ecosystem knows

## [1.0.7] - 2026-08-29

### Fixed
- the footer brand segment showed upstream's Chinese-only preset display names (`dsh(标准模式)`) to every user once 1.0.6 unlocked `preset.yml` metadata on rc-era hosts. The roster now maps the shipped preset ids to English names — `standard`→Standard, `minimal`→Minimal, `cordis`→Create, `code` (rc) / `ptc` (alpha)→PTC — and falls back to the official string for anything unmapped (a renamed or newly shipped preset keeps its official display name until mapped). `/preset <name>` accepts the official name too (new `officialName` entry field)
- corrected the metadata file precedence: `preset.yml` is the canonical display-metadata file on current rc and alpha hosts alike (`METADATA_FILE` in `@deepseek-ai/dsh-agent-presets`); `metadata.yml` is legacy and is only read when `preset.yml` is absent. The previous "metadata.yml wins" order was based on a wrong assumption and never matched shipped layouts

### Added
- unit-test coverage for the English-mapping hit and official-string fallback, preset.yml-first metadata precedence with the legacy `metadata.yml` fallback, and official-name matching via `/preset`

## [1.0.6] - 2026-08-29

### Fixed
- alpha-era (v0.1.2-alpha+) host support for the standalone ask path: when `ctx.userQuestions.registerProvider` is absent, register a claim-scoped `'user-questions/request'` cordis waterfall answerer instead of silently degrading to NO_PROVIDER (asks for other sessions delegate via `next()`; rc-era behavior unchanged)
- preset roster on alpha-era hosts: probe the shipped presets inside the `@deepseek-ai/dsh-agent-presets` package (nested and flat install layouts) in addition to the rc-era `dsh/config/agent-presets` root, and read `preset.yml` metadata (rc `metadata.yml` still wins when both exist)

### Changed
- raised the `@aiwayds/dsh-ask-router` dependency floor to `^0.2.0` — older ask-router releases crash on load on alpha-era hosts

### Added
- 5 unit tests (waterfall answerer claim/delegate/dispose, preset.yml metadata, dual-layout root probing) via a new `__setPresetRootOverride` test seam

## [1.0.5] - 2026-08-29

### Changed

- **`@aiwayds/dsh-model-sync` dependency floor `^0.1.1` → `^0.1.4`.**
  model-sync 0.1.3 crashes every dsh boot (cordis 4 rejects its bare
  `ctx.commands` read without a declared inject; fixed in 0.1.4, which
  registers `/model-sync` through a `ctx.inject` sub-fiber). The floor
  bump guarantees a fresh install of dsh-tui-pi can never resolve a
  boot-crashing model-sync. Existing trees that already pinned 0.1.3 in a
  lockfile need `npm update @aiwayds/dsh-model-sync` (or pnpm equivalent).

### Added

- **System-clipboard bridge for the ask-user sentinel editor**
  (`src/clipboard.ts`, `src/ask-user.ts`, `src/tui.ts`). The
  `Type something.` free-text input now round-trips with the OS clipboard
  (documented here for the first time — this code has shipped unannounced
  in the 1.0.2–1.0.4 tarballs):
  - `Ctrl+Shift+C` (kitty-CSI-u `\x1b[<c>;<m>u`, modifier 6) writes the
    sentinel buffer through OSC 52 in parallel with the platform's
    `pbcopy` / `wl-copy` / `xclip` / `xsel` / `clip`, and shows a short
    `Copied` hint under the panel; an empty buffer is a silent no-op.
  - **Right-click while editing** short-circuits the SGR right-click press
    *before* it reaches pi-tui (which would otherwise start a selection
    drag) and pipes `wl-paste` / `xclip` / `xsel` / `pbpaste` / PowerShell
    into the same buffer; a missing binary is cached per-platform for the
    rest of the run so the right-click path stays snappy.
  - **Bracketed paste** (`?2004`) is sanitized through the same rules the
    right-click path uses: every `CR`/`LF`/`CRLF` run folds to one space,
    C0/C1 control bytes (including `ESC`) are dropped, tabs expand to four
    spaces, and the buffer is capped at 16 KiB. A pasted paragraph lands
    as one space-separated run, never a stack of newlines.
  - OSC 52 writes larger than 64 KiB are skipped (the local command alone
    is relied on) so a pathological paste can't spam the terminal with a
    multi-MB escape run. Every I/O seam is injectable through
    `ClipboardImpl`, so `test/clipboard.test.mjs` covers the full ladder
    without spawning a single real process.

## [1.0.4] - 2026-08-29

### Fixed

- **Registry recovery release.** npm 1.0.3 was published from an
  un-versioned working tree on 2026-08-28 and its git history was removed;
  it also bundled a TUI-side `/model-sync` registration whose final home is
  the `@aiwayds/dsh-model-sync` plugin (0.1.3+ registers the command itself
  through the shared dsh command registry, which every interactive UI
  discovers automatically). 1.0.4 re-publishes the v1.0.2 tree — zero code
  changes — so `^1.0.x` ranges resolve to a clean release. npm 1.0.3 is
  considered superseded; pin `1.0.2`/`1.0.4` if a range still picks it up.

## [1.0.2] - 2026-08-28

### Added

- **`@aiwayds/dsh-model-sync` ships as a default dependency and mounts
  itself by default** (`package.json` `^0.1.1`; `cordis.patch.yml` bundle
  entry `id: dsh-model-sync`). The standalone plugin owns the automatic
  sync of the built-in routes' model lists — keeping the configured
  `llm-pi-ai` provider routes in step with each gateway's `/models`
  endpoint through add-only merges written via the official settings seam —
  with no TUI command involved. It carries its own bundle patch
  (`@aiwayds/dsh-model-sync/cordis.patch.yml`); the dependency only puts
  the package into the profile's `node_modules` so that patch has something
  to mount, and `cordis.patch.yml` documents the rule: do NOT also list
  `@aiwayds/dsh-model-sync` in a profile's `bundles` — the duplicate mount
  would crash the loader — remove that entry from the profile instead.

### Changed

- Package and suite bookkeeping follow the removal: version 1.0.2, and the
  suite stands at 1037 → 1020 tests across 56 → 55 files — the deleted
  `test/model-sync.test.mjs` carried the 18 `/model-sync` cases.
- Docs follow the removal: both READMEs drop the `/model-sync` row from
  the command table, add a paragraph pointing at the companion plugin, and
  re-count their `pnpm test` reference to 1020 / 55 files;
  `AGENTS.md`'s quality gates re-count 1020 / 55 files and drop the
  model-sync line from the per-file tally; `e2e/README.md`'s autocomplete
  caveat cites `usage` instead of the retired `models-sync` command; the
  dev-upgrade examples move to 1.0.2.

### Removed

- The built-in `/model-sync` command (`src/model-sync.ts`,
  `test/model-sync.test.mjs`). Model-list syncing is now owned by the
  standalone `@aiwayds/dsh-model-sync` plugin, which this package depends on
  and mounts by default via its own bundle patch — no TUI command needed. If
  a profile's `bundles` also list `@aiwayds/dsh-model-sync` explicitly,
  remove that entry: the duplicate mount would crash the loader.

## [1.0.1] - 2026-08-28

### Changed

- **README rewrite around feature highlights** (`README.md`,
  `README.zh-CN.md`). Both READMEs now lead with a feature TOC and
  impact-first structure (README.md 552→207 lines, README.zh-CN.md
  mirrored 222-line shape):
  - **Cache-hit definition corrected to session-cumulative rate** in both
    languages, matching the v0.27.0 implementation in `src/session.ts`:
    `ΣcacheRead ÷ (Σinput + ΣcacheRead + ΣcacheWrite)`, session-wide, with
    `output` never in the denominator and route (`request/header`
    provider/model) changes no longer resetting the counter.
  - **Demo videos restored as bare user-attachments MP4 URLs** (ask-user
    and Feishu panels) so GitHub renders them inline as `<video>`; the
    dead asciinema link (410 Gone) was removed.
  - **Feishu/Lark companion section promoted** to a standalone section
    right after Ask User Question in both READMEs and its entry added
    to the Features TOC; the Companion-plugins list keeps the other
    plugins.
  - **`Ctrl+O` pending-queue hotkey row** added to the keyboard-shortcut
    table.
  - **Test count corrected to 1038 / 56 files** in both READMEs and in
    the `pnpm test` reference.

No code or behavior change in this release — pure documentation. The
underlying v1.0.0 behavior is unchanged. `pnpm check` and `pnpm test`
(1038 / 56) pass unchanged.

## [0.25.1] - 2026-08-26

### Added

- **`@aiwayds/dsh-ask-router` is now a default dependency** (`package.json`).
  The router owns the single user-questions provider slot and fans every ask
  out to the interaction surfaces bound to the asking session (TUI panel,
  Feishu card, ...) — first answer wins. It is useless outside this plugin's
  ecosystem, so it ships along; it still must be listed under the profile's
  `bundles` (before the UI bundles) to activate, and its absence changes
  nothing (the panel falls back to owning the slot directly). The Feishu
  companion (`@aiwayds/dsh-feishu`) remains an OPTIONAL surface: install it
  when phone-side cards should join the routing.

## [0.25.0] - 2026-08-26

### Added

- **The ask-user panel joins multi-surface routing** (`src/ask-user.ts`,
  `src/index.ts`). With `@aiwayds/dsh-ask-router` installed,
  `registerAskUserProvider` registers the panel as a router surface —
  claim matches the asking agent's session, and `settled()` closes a
  losing panel through the existing abort path — instead of taking the
  single provider slot; every ask then renders on all claiming surfaces
  and the first answer wins. Without the router the standalone provider
  path is unchanged. `AskUserPanelDeps` gains an optional `getSessionId`
  wired to the bridge.
- **Resume adopts an already-live session** (`src/session.ts`). A session
  created (or resumed) by another surface in the same process — the feishu
  bot's `/new`, for example — is live in the agent registry, and
  `agents.resume` refuses live sessions, so `/resume` could never enter
  it. `resume()` now checks the registry first and adopts the live agent:
  both surfaces drive one instance, and the adopted handle's dispose is a
  no-op because the agent belongs to its creator. The create/resume setup
  installers do not re-run on attach (a bot-created agent carries its own
  model selection), so `/model` hot-switching and APPEND_SYSTEM do not
  apply to such sessions yet.

### Fixed

- **Mouse motion no longer leaks into the editor under cmux** (`src/mouse-mode.ts`,
  `src/tui.ts`). pi-tui's multiplexer probe does not know cmux, so outside
  tmux/zellij/screen it enables all-motion mouse tracking (`?1003h`); a
  fast-moving pointer then coalesces into one stdin chunk that escapes
  pi-tui's single-sequence SGR parsers and gets typed into the input editor
  (visible as `^[<35;x;yM` runs). dsh now owns the terminal mouse modes —
  `TuiAltScreen` is constructed with `mouse: false` and dsh writes the
  sequences itself, enabled after a successful start and disabled on dispose.
  New `DSH_TUI_MOUSE=buttons|all|off` (default `buttons`: the button-motion
  set pi-tui itself picks under tmux — clicks, wheel, drag-selection, and
  scrollbar dragging keep working; idle pointer movement reports nothing).
  `all` restores the previous behavior, `off` disables mouse entirely.

## [0.24.1] - 2026-08-26

### Fixed

- **Child-session round-count reconcile actually runs again** (`src/session.ts`).
  `reconcileChildRounds` read the sessions service via property access
  (`ctx.sessions`), which throws "cannot get property without inject" on a
  real cordis Context — the name is not in this plugin's inject list. The
  throw was swallowed by the interval's catch, so every reconcile tick
  failed silently and the round-count recovery for child sessions never
  executed: agents resumed behind the scenes kept showing stale round
  counts instead of being corrected from the session log. The service is
  now read via `ctx.get('sessions')`, which returns `undefined` for an
  absent service — the graceful no-op path. The test harness now shapes
  the fake ctx the real way (services through `ctx.get`).

## [0.24.0] - 2026-08-26

### Changed

- **Footer CH rate is now session-cumulative** (`src/session.ts`). The
  cache-hit percentage describes the whole session's input traffic —
  `Σ cacheRead ÷ (Σ input + Σ cacheRead + Σ cacheWrite)` — instead of
  being segmented per provider/model route with counters reset on every
  route change. Output tokens stay out of the denominator (cache hit is
  an input-side metric; a cache write counts as this request's miss), so
  a long answer can no longer dilute the rate, and switching model or
  provider mid-session keeps the counters running. The session boundary
  remains the only reset point: `/new` and a replayed `/resume` still
  zero every incremental stat. Aligns the TUI footer with the dsh-feishu
  card footer.
- e2e: new `68-ask-user` scenario covering the one-question tabs flow
  and the Ctrl+T fold, backed by a mock-llm server; the scenario carries
  a host guard (outside the e2e container it warns and exits 0) because
  it would otherwise persist its mock route into the live `~/.dsh`
  settings.

## [0.23.0] - 2026-08-25

### Changed

- **Ask-user panel: one question at a time with tabs** (`src/ask-user.ts`).
  Multi-question overlays no longer flatten every question into one table;
  the panel shows exactly one question block at a time, with a tab strip
  under the title (`[1] · 2✓ · 3` — brackets mark the focused tab, ✓ an
  answered one). `←`/`→` (and Tab/Shift-Tab) switch tabs; revisiting an
  answered tab lands the cursor on its answer. Answering a single-select
  tab (option or committed free text) auto-advances the focus to the next
  unanswered tab, or onto the `⏎ Confirm answers` row once everything is
  answered — multiSelect tabs never auto-advance. The review page is
  unchanged, and its jump-back now re-focuses the reviewed question's tab.

### Added

- **Ask-user panel: Ctrl+T fold-to-strip**. The questions panel can block
  the transcript it stacks on while the user thinks; Ctrl+T collapses it
  to a 3-line strip (borders + one summary line carrying the phase, tab
  position and answered count) and the same key unfolds it. While folded
  only the toggle and the Esc chain act (double-Esc still declines, and an
  armed decline takes over the strip so the 200 ms window is visible);
  folding mid-edit commits the sentinel buffer like the ↑↓ arrow-exit.

## [0.22.1] - 2026-08-25

### Fixed

- **No operator trace writes raw stderr into the TUI frame anymore — all
  five traces ride one shared notice bridge** (`src/notice-bridge.ts`,
  new; `src/retention.ts`, `src/sessions.ts`, `src/theme-settings.ts`,
  `src/ask-user.ts`, `src/tui.ts`, `src/index.ts`). The plugin runs
  in-process with the TUI, which owns the terminal for the alt-screen
  render, so every bare `console.warn` was pasting raw stderr bytes onto
  the frame and scribbling over the session body. The five converted
  call sites: the session-retention result line, invalid
  `dsh-tui.retention.*` settings values (one per field), invalid
  `dsh-tui.resume.*` settings values, the `dsh-tui` settings-namespace
  registration failure, and the missing `ctx.userQuestions` service
  warning. Each now goes through `emitNotice`: delivered immediately as a
  transient muted notice stacked above the footer when the TUI's sink is
  registered, held pending (bounded FIFO, order-preserving) until the
  sink registers after the first frame — a startup batch of config
  warnings surfaces as stacked lines instead of one replace-on-arrival
  line — and silently dropped when no sink ever registers (headless).
  There is deliberately NO flush timer and NO stderr fallback: a timer
  firing after a slow-starting TUI entered the alt-screen would write raw
  bytes over the frame — the exact failure this fixes. `/reload` safety
  comes from ESM module-cache eviction plus each producer's own one-shot
  guard; a reload that fails and rolls back leaves still-pending messages
  to be consumed exactly once (≤ 1 batch) by the restarted TUI. Message
  text keeps its readable body but drops the `[dsh-tui-pi]` bracket
  prefix — a muted in-TUI notice does not need the log-source tag.

## [0.22.0] - 2026-08-25

### Added

- **Startup session-log retention janitor** (`src/retention.ts`). On
  startup the plugin walks the session store and removes stale session
  logs before they grow unbounded: the age rule deletes logs older than
  the window and always keeps newer ones, while the count rule trims the
  oldest beyond a keep-limit behind a 24h idle guard; the current session
  and an in-flight /resume target are exempt and never occupy slots.
  Thresholds are dual-layer configurable — settings.yaml `dsh-tui.retention.*`
  explicit values take precedence over `DSH_TUI_RETENTION_MAX_COUNT` /
  `_MAX_AGE_DAYS` / `_MIN_IDLE_HOURS` env over defaults — and setting
  `DSH_TUI_RETENTION_MAX_COUNT=0` (or its settings counterpart) at the
  winning layer disables the janitor entirely, the escape hatch for
  long-lived read-attach processes. The result line goes to stderr only,
  and the pass is fire-and-forget behind a per-process one-shot.
- **Startup config summary + exit resume hint** (`src/startup-info.ts`).
  The welcome banner gains a best-effort readout line (mcp count, skills
  installed/total, collapsed plugin tree) plus the profile root row, so
  the effective configuration is visible at a glance; on clean exit the
  TUI prints a pi-style hint naming the exact `/resume` command to pick
  the session back up in the next shell.
- **DeepSeek brand icon asset** (`assets/deepseek-icon.svg`). The official
  DeepSeek whale logo (brand blue #4D6BFE) is added to the repo for future
  branding/README use; it is not referenced by code yet. Source: DeepSeek
  (deepseek.com) brand asset; © DeepSeek.

### Changed

- **The /resume picker filters what it displays** (`src/sessions.ts`).
  Rows for sessions that have been inactive beyond `maxAgeDays` or whose
  logs are smaller than `minBytes` are hidden from the picker, keeping it
  focused on live work instead of stubs and archaeology. The knobs share
  retention's dual-layer chain — settings.yaml `dsh-tui.resume.*`
  explicit > `DSH_TUI_RESUME_MAX_AGE_DAYS` / `_MIN_BYTES` env > defaults
  (7 days / 20KB) — resolved each time the picker opens.
- **/resume column layout: DIR capped, SESSION flexes**
  (`src/sessions.ts`). The DIR column is capped at 32 columns instead of
  swallowing wide store paths, and the SESSION column takes the freed
  space as its flexible tail, so long titles survive narrow terminals.
- e2e hardening around the new startup surface: the autocomplete
  assertion now matches the completion-row shape (bracketed kind badge +
  slash value) rather than bare command-name substrings, which the
  startup summary's `skills` token used to hit permanently;
  `esc_until_gone` relaxes to six rounds of Esc + 1.5s with a stuck-pane
  dump on failure; a new `66-retention-resume` scenario covers the
  janitor and the display filter end-to-end against zstd-frame fixtures.

### Fixed

- **Skill installation is idempotent** (`src/skills-manager.ts`).
  Re-applying an unchanged skill symlink is now a no-op (including
  relative-target equivalence), different-source or physical-destination
  installs are refused instead of clobbered, dangling-link repair is
  gated to ENOENT/ELOOP, and one failing item no longer aborts the
  remaining pending changes in the batch.

## [0.21.0] - 2026-08-25

### Added

- **`/login` custom provider support** (`src/custom-provider.ts`,
  `src/login.ts`, `src/settings.ts`). The provider picker gains a
  "Custom provider…" entry (also reachable as `/login custom`) for
  enterprise/third-party gateways pi-ai does not ship — the web Models
  page's add-custom-provider counterpart. Selecting it opens a chained
  six-field form (route id → display name → API protocol → base URL →
  model list → masked API key) that composes the hand-declared
  `llm-pi-ai.providers.<id>` profile (`api`/`baseURL`/`models`/
  `displayName` + derived `apiKeyEnv`) and commits through the same
  `commitProvider` chain as a catalog login; the route's models appear in
  `/model` without a restart. Field validation is pure and unit-tested
  (slug ids with collision guard against catalog + configured routes,
  protocol membership, http(s) URLs, de-duplicated model ids).
- **maxRounds wrap-up injections are now visible** (`src/session.ts`,
  `src/dsh-events.ts`, `src/live-widgets.ts`, `src/subagent-viewer.ts`).
  A `dsh-tui-pi`-sourced injection into a child (the maxRounds wrap-up, a
  Ctrl+G steer) stamps the child's view (`injectedAt`): the compact
  running-agent line, the Ctrl+G picker row and the viewer header show a
  `⚡` marker, and the viewer transcript renders the injected message as
  `⚡ <text>` (instead of the generic `ⓘ`) — a silently-ignored wrap-up is
  now distinguishable from one that never fired.

### Changed

- **Ask-user questions render as a docked panel, not a floating popup**
  (`src/ask-user.ts`, `src/tui.ts`, `src/index.ts`). The questions panel
  now mounts in a new dock slot directly above the chat input (the
  Todos-panel bordered-box look) instead of a framed overlay: it takes
  keyboard focus while open, the app keymap treats it exactly like an open
  overlay (Esc/Ctrl+C/app keys yield to the panel — Esc never arms the
  running-task stop from inside the modal), and the scroll window derives
  from the dock budget (terminal rows minus editor/footer/transcript
  reserve). Focus returns to the current editor on close; a capturing
  overlay open beneath is dismissed on open (the question is a hard modal).
- **maxRounds wrap-up delivery is routed by the child's live status**
  (`src/subagent-policy.ts`). The injection used `followup()` — queued as
  the child's next TURN — so a running child could burn many more rounds
  inside its current turn before the wrap-up landed (the cap visibly never
  bit). A running child now takes `steer()` (consumed at the next step
  boundary, i.e. the very next LLM round-trip), matching the Ctrl+G steer
  routing; an idle-but-unsettled child still takes `followup()`. The
  message is a directive English wrap-up naming the limit and forbidding
  further tool calls (the soft one-line request was routinely ignored).
- **/resume orders sessions by last update, newest first**
  (`src/sessions.ts`). The picker used creation time; a session the user
  touched recently now surfaces above newer-created stale ones. The
  last-update source is the jsonl log file's mtime (best-effort walk of
  `$DSH_SESSION_ROOT` / `$DSH_HOME/sessions`; unknown roots or non-jsonl
  backends degrade to the previous createdAt ordering). The WHEN column
  is retitled `Updated` and shows the effective sort time.
- **The registered-subagents iron rule ships in the default
  APPEND_SYSTEM.md template** (`templates/APPEND_SYSTEM.md`,
  `src/append-system.ts`). "When the user says 'subagent', they mean the
  registered subagents only; never use unregistered subagents" is now
  Core rule 6 of the shipped orchestrator template, and
  `ensureAppendSystemFile` appends it idempotently (case-insensitive
  phrase check) to pre-existing files that do not phrase it yet — a
  hand-edited rule is never duplicated.

## [0.20.1] - 2026-08-24

### Fixed

- **Pending badges are pruned on EVERY turn end** (`src/index.ts`). The
  transcript sweep for stranded routed-badge echoes (`⏳ queued` / `↪ steer`
  ghosts) used to run only when a turn ended `aborted`/`error`. Two more
  end reasons strand badges just as permanently: `blocked` (the pre-step
  rejecter removes the claimed batch from the inbox without ever producing
  a `user/message`) and an empty-enter `completed`. The sweep now runs on
  all turn ends; it stays safe because its alive-check resolves only echo
  message ids that are gone from BOTH inbox boundaries (next-step ∪
  next-turn), so entries still queued for a later turn keep their pending
  badge and remain claimable.
- **Queue-panel refresh failures surface instead of going silent**
  (`src/queue-panel.ts`, `src/messages.ts`, `src/index.ts`). The live
  panel's tick swallowed every `readItems` error, so a persistent failure
  left the panel silently showing stale data forever. Consecutive failures
  are now counted: at the third (`QUEUE_REFRESH_FAIL_THRESHOLD`) one
  warning is raised per streak — an in-panel "may be stale" notice line
  plus a durable ⚠ warning in the buffered transcript via the new
  `renderNotice(…, 'warning')` level — and any successful tick resets the
  counter so a later outage can warn again. Transient single-tick blips
  never warn and a persistent outage never spams.

## [0.20.0] - 2026-08-24

### Added

- **Submit routing dialog while the agent runs** (`src/route-dialog.ts`,
  `src/index.ts`). Submitting a prompt mid-turn now opens a two-option
  overlay — "Queue as follow-up" / "Steer now" — instead of silently
  queuing: ↑↓ or `1`/`2` select, Enter confirms, Esc cancels and restores
  the draft into the editor untouched (nothing is sent). An idle agent
  keeps the direct-send path.
- **Race fallback for steering** (`src/steer-flow.ts`). A chosen "Steer now"
  re-checks the driver status at flush time; when the turn ended in between
  (or the steer primitive rejects), the message automatically degrades to a
  queued follow-up with an info notice stating the actual route taken.
  Delivery runs deferred out of the keypress stack (subagent steer-input
  timing defense).
- **Pending-message queue panel** (`src/queue-panel.ts`, Ctrl+O). Lists every
  pending (unclaimed) prompt from the live agent inbox — next-step steering
  (`↪ steer`) and queued follow-ups (`⏳ queued`). On an entry: `d` removes it
  (core `Inbox.remove`; a claimed/removed item reports not-found and the list
  refreshes), `s` promotes it out of the queue into an immediate strict
  steer — with the same race fallback, so a promote racing the turn end
  stays queued as a follow-up and says so. Esc closes; the list re-reads
  live (~300 ms). The binding registers in the app keymap layer and the
  `/hotkeys` `keybindings.json` contract (remappable).
- **Pending badge on routed echoes** (`src/messages.ts`). A prompt routed
  while the agent runs echoes locally with a display-only badge prefix on
  its bubble (`⏳ queued · …` / `↪ steer · …`). When the agent's inbox claims
  the message, the SAME bubble restyles back to the ordinary user bubble in
  place (no new line), theme rebuilds reflect the consumed state, and the
  badge never enters any persisted text.

### Changed

- `/hotkeys` now lists seven app keys (new `queuePanel`, default Ctrl+O).
- The ` ● last-request` line under the editor now tracks model prompts only —
  slash commands and cancelled routing dialogs no longer leave stale residue.
- Degrade notices share one wording source (`steer-flow.ts` constants) across
  the dialog path, the queue panel and the transcript mirrors.
- **Ask-user overlay: separated confirm zone, inline selection marks, word
  wrap** (`src/ask-user.ts` + new `wrapText` in `src/text.ts`). The
  `⏎ Confirm answers` row now sits in its own block, split from the question
  list by a blank line; the dedicated State column is gone — options carry
  their selection inline (`●` selected / `○` unselected, `✓` on the confirm
  row once every question is answered); and long question headers, option
  labels, descriptions and details word-wrap to the pane width (CJK-aware,
  grapheme-safe) instead of being clipped at the terminal edge.

### Fixed

- **Badge terminal states (no more ghost badges)** (`src/messages.ts`,
  `src/index.ts`). A pending badge previously had only one exit — the claim
  event. Now every other ending resolves the bubble explicitly: a revoke in
  the queue panel turns it into a faded struck-through `✕ canceled · …` line,
  a delivery that failed for good becomes `✘ not delivered · …`, and a turn
  aborted/failed prunes echoes whose messages no longer exist in the inbox.
  All terminal states restyle the SAME bubble in place, survive theme
  rebuilds via the replay op, and matching keys off the delivered message id
  first (trimmed text only as fallback).
- **Degrade flips the badge** (`src/index.ts`, review S3). A steer that
  raced into a degrade used to keep advertising `↪ steer`; the bubble now
  flips to `⏳ queued` in place (dialog path and queue-panel promote alike)
  so it tells the truth until the follow-up is claimed.
- **Promote double-failure can no longer orphan a message**
  (`src/steer-flow.ts`, review S2). Promote removes from the inbox before
  delivering; if steer AND its built-in follow-up fallback both failed, the
  message was left neither queued nor delivered. One recovery `followup` of
  the original object now re-queues it first; only when even that throws
  does an error surface — stating plainly that the message was NOT delivered
  and must be submitted again.
- **Multi-line draft survives a routing-dialog cancel** (`src/index.ts`,
  `src/route-dialog.ts`, review S1). Esc restores the RAW submitted text
  (the trimmed form mangled drafts with leading/trailing blank lines), and
  the dialog's draft preview folds onto one clipped row instead of breaking
  the overlay layout with raw newlines.
- **Queue-panel live-refresh timer has no leak path** (`src/panels.ts`,
  `src/queue-panel.ts`, review S4). `PanelHost` now disposes its panel
  component on close AND on replace (plus the half-mounted-overlay error
  path), and the panel closes itself when its session-validity gate
  (`shouldStayOpen`) turns false mid-view instead of ticking against a dead
  inbox.
- **Ask-user focus preemption no longer orphans flow overlays**
  (`src/index.ts`, review S6). Every overlay close funnels through a guarded
  refocus: while another capturing overlay (the ask-user panel preempting
  the route dialog / queue panel) still holds the keyboard, focus stays with
  it instead of being yanked to the editor, leaving the underlying panel
  visible but keyboard-dead.

## [0.19.1] - 2026-08-24

### Changed

- **Footer cache-hit stats are now per provider/model route**
  (`src/session.ts` + `src/footer.ts` + new
  `test/session-header-reset.test.mjs`). A `request/header` event whose
  provider or model VALUE differs from the running baseline restarts the CH
  accumulators (`inputTokens` / `cacheReadTokens` / `cacheWriteTokens` and
  the derived `cacheHitRate`) — a new route owns a fresh prompt cache, so
  mixing its tokens into the previous route's totals diluted both sides'
  rates. Same-value headers (a resume re-emitting an identical header) keep
  the totals growing; the first header only establishes the baseline.
  Route-independent stats (`outputTokens`, `msgCount`, `toolCallCount`,
  context occupancy) survive the reset untouched. Replay feeds persisted
  header events through the same `applyEvent` case, so a resumed session
  re-segments its history identically to the live run (double-replay is
  idempotent). The README's DCP section documents the new semantics.
- **/session panel token scope note** (`src/sessions.ts`). With tokens now
  per-route-segment, the panel title reads `ⓘ session · tokens: current
  route` — the note rides on the existing title line (no extra row: the
  panel stays height-budgeted for a 24-row terminal), while messages/events
  remain session-wide. Regression tests cover both the reset semantics (6
  cases incl. live/replay parity and route-independent survival) and the
  title note. Suite total 687 across 41 files.

## [0.19.0] - 2026-08-24

### Added

- **Ask-user scrolling window** (`src/ask-user.ts` + `test/ask-user.test.mjs`).
  pi-tui overlays are hard-clipped at `maxHeight` (`tui.js` `slice(0, maxHeight)`),
  so on short terminals or with many questions the tail options were off-screen
  while the cursor could still reach them — the "unselectable" bug. The body
  now renders through a scroll window that follows the cursor:
  `clampScrollWindow` (new pure function, semantics aligned with
  `skills.ts clampScrollOffset`) slides the offset so the cursor row is
  always visible. The window size adapts to the live terminal: new pure
  helper `askUserMaxVisibleForRows(termRows, maxHeight)` parses the overlay
  `maxHeight` budget like pi-tui's `parseSizeValue` then subtracts the
  fixed chrome (`ASK_USER_VIEW_OVERHEAD = 10` for the two borders, title,
  table chrome, footer rule, blank line, footer, and a hint of slack),
  matching `skills-manager.maxVisibleRows()`. A 24-row terminal resolves to
  9 (the prior constant), larger terminals scale up, unknown row counts
  fall back to `ASK_USER_MAX_VISIBLE`. While content overflows the
  footer gains a `(n/m)` position readout so the user can see the total
  option count at a glance.
- **Per-question numbered options with cursor marker** (`rowNumber` /
  `rowIndexForNumber` shared vocabulary). Every selectable row now renders
  `▸ 1. staging` / `  2. production`, with the sentinel row continuing the
  numbering and the confirm row keeping its fixed `⏎` glyph. `1`-`9` now
  jump straight to that row within the current question and follow the
  same confirm path as Enter — toggle a multi-select option, open the
  sentinel for editing, or auto-submit on a single-select. Out-of-range
  digits and digits on the confirm row are ignored; the footer hint
  gains `· 1-9 pick`. The numbering vocabulary is the same for the
  rendered prefix and the key-to-row reverse lookup, so the two stay in
  sync by construction.
- **Question / choice visual separation**. Each question header (and its
  optional detail) is now followed by a muted `─` divider line that
  visually fences the option block from the header above and the next
  question below. Headers stay `selectable: false`; the divider is its
  own content line that participates in the scroll window. Option
  descriptions are rendered on a separate muted, indented line aligned to
  the label's first column — labels no longer hard-truncate against their
  description via concat-clip, and `foldText` folds any embedded `\n`
  into a single space before `clipToWidth`.

### Fixed

- **Unreachable options on short / wide overlays**: see Added — the scroll
  window eliminates the "cursor reaches a row that isn't visible" case.
  The footer `(n/m)` now reflects what the user actually sees (cursor row
  out of total selectable rows, headers excluded) — same metric the
  review page uses, so the two views agree.
- **Navigation off-by-one**: `moveCursor` used to pass `cursorIndex + direction`
  to `nextSelectableIndex`, but the latter already scans from
  `from + direction`, so each arrow press skipped two rows. The bug had
  been masked for years by the initial cursor landing on the unselectable
  header row (index 0), where the first `↓` happens to land on index 2.
  The reducer now passes the raw cursor index, and `initialState` snaps
  the cursor to the first selectable row so the `▸` marker and Enter /
  digit targets are real from the start.
- **Digit select into a windowed sentinel**: the in-progress edit row
  now participates in `clampScrollWindow` anchoring (`editingAnchor`,
  accent bold) instead of relying on the `selected` flag — so jumping to
  a sentinel that's just outside the window opens the editor with the
  row actually visible and the footer readout in sync.
- **Header render order**: the bolded header line previously wrapped
  `clipToWidth(BOLD + text + RESET)`, which violates the iron rule
  "clip plain text before applying ANSI". It now clips the plain text
  first and then wraps the surviving segment in `BOLD`/`RESET`. A
  repo-wide scan found no other offenders.

## [0.18.1] - 2026-08-24

### Fixed

- **Startup crash on real profiles**: the cordis plugin declared
  `inject = ['agents', 'commands']` while its effects also accessed
  `ctx.userQuestions` (ask-user provider registration) and `ctx.systemPrompt`
  (the ask-user guidance section). Cordis throws on property access for a
  service missing from `inject` — it does not yield `undefined` — so on any
  real profile the TUI died at startup. The inject array now declares all four
  services (`agents`, `commands`, `userQuestions`, `systemPrompt`).
- **Regression guard**: new `test/plugin-inject.test.mjs` statically asserts,
  against `src/index.ts`, that both regression services stay injected and that
  every direct `ctx.<member>` access in the plugin entry is either an injected
  service or a known non-service Context member — so a future service touch
  cannot land without updating `inject`. Suite total 654 across 40 files.

## [0.18.0] - 2026-08-23

### Added

- **Ask User Question** — the model can now pause mid-turn and ask the human
  structured questions through dsh's `ask_user_question` tool
  (`@deepseek-ai/dsh-tool-ask-user`, newly mounted by this profile's
  `cordis.patch.yml`). The TUI hosts the answering side via a new provider on
  the `ctx.userQuestions` capability seam (`src/ask-user.ts`): one framed
  overlay flattens every question into option rows plus a `Type something.`
  free-text sentinel row; single-select replaces, multi-select toggles.
  A single question submits immediately on Enter; two or more route through
  a review page (every answer listed and editable in place) before
  `Submit answers` commits. Two Esc presses within 200 ms decline — every
  question receives a declined envelope — and any external overlay close
  (theme swap, `/reload`, agent abort) settles as declined too, so the tool
  call can never hang. A system-prompt section (`order: 112`) nudges the
  model toward conservative use: only genuine decision points, 1–3 questions
  with 2–4 mutually exclusive options per call. Inspired by
  [juicesharp/rpiv-ask-user-question](https://github.com/juicesharp/rpiv-ask-user-question).
- The new pure logic is unit-tested without a terminal by
  `test/ask-user.test.mjs` — 31 new tests covering state reducers, answer /
  declined envelopes, the double-Esc state machine, flat-row layout math,
  cursor movement over unselectable header rows, and both render views —
  suite total 600 across 39 files.

### Fixed

- **Ask User review round**: the request's abort signal
  is now honored — an aborted tool call closes the overlay and settles
  declined instead of leaving a zombie overlay that swallowed every keypress.
  A lone question answered only by typed free text (no options) could never
  reach submission; committing the sentinel edit now submits, symmetric with
  the option fast path. A lone multiSelect question no longer auto-submits on
  the first toggle — it gets a Confirm row so several options can be picked,
  and Enter on an incomplete confirm/submit row flashes a hint; committing a
  free-text answer jumps the cursor to the next unanswered question. Holding
  Esc no longer fires the decline gesture: key auto-repeat below a 50 ms gap
  is ignored by the double-Esc state machine. Provider registration failures
  other than the upstream `DUPLICATE_PROVIDER` are rethrown loudly instead of
  being swallowed silently (a missing `ctx.userQuestions` service degrades
  with a warning), and `@deepseek-ai/dsh-user-questions` is declared in
  peer/dev dependencies; typechecking resolves them via the global dsh
  closure relink (CI installs global dsh and relinks before running the
  check — a bare fresh clone cannot resolve `@deepseek-ai/*` on its own).
  Theme hot-swaps now
  apply live to open overlays (theme passed as a getter through
  `wrapFramedOverlay`), upstream `detail` text renders muted under its
  question header, and three dead-code spots were removed. Regression
  coverage grew from 31 to 55 tests (`test/ask-user.test.mjs`, including a
  fake-TUI interaction layer for the overlay and provider wiring) — suite
  total 624 across 39 files.
## [0.17.0] - 2026-08-23

### Added

- **Steer a running subagent from its transcript viewer** (`Ctrl+G` → pick a
  child → `Enter`). The transcript footer gains `· Enter steer`; pressing it
  opens a multi-line steer input overlay built on the pi-tui `Editor` with
  `disableSubmit`, so the panel owns Enter: `Enter` sends, `Shift+Enter`
  inserts a newline, `Esc` cancels back to the transcript with nothing
  injected. Delivery is routed by the child's live `Agent.status`
  (the public `'idle' | 'running'` signal from `@deepseek-ai/dsh-agent`
  runtime-types): `running` → `agent.steer()` (consumed at the next step
  boundary), `idle` but unsettled → `agent.followup()` (its own ordinary
  turn). A missing registry handle or a settled child never opens the box —
  the viewer shows "This subagent has ended — steering unavailable" instead,
  and the same liveness re-check runs at flush time, so a child that settles
  while the message is being typed is refused too. Mirroring the maxRounds
  wrap-up fix, the injection runs in a `queueMicrotask` callback — never on
  the synchronous keypress stack — and only a successful send closes the box;
  a throwing primitive keeps it open with an inline ✘ error so the draft can
  be retried. Success returns to the transcript with a transient
  "Steer message sent" notice (retired by the next keypress; it steals a body
  row rather than growing the overlay). Injected messages carry
  `{ kind: 'plugin', plugin: 'dsh-tui-pi' }` source, same as the maxRounds
  wrap-up. Viewer-internal keys stay hardcoded (not remappable through
  keybindings.json), like every other in-panel hint. +20 tests
  (subagent-viewer 15 → 35): route decision matrix, ended-path
  no-injection with feedback, message content/source shape, and the input
  panel's deferred/retryable/cancelled submission plus notice rendering and
  the exact-overlay budget.

## [0.16.2] - 2026-08-23

### Fixed

- The `maxRounds` wrap-up injection no longer dies silently on the append
  publication window, and a failed attempt no longer abandons the cap for
  that child forever. `onRoundCount` runs inside a child `session/event`
  observer — while the store-mounted session is mid-append — so the old
  synchronous `agent.followup()` reentered that in-flight append through its
  inbox splice and threw ("session append cannot reenter while another
  append is being published"); the contained observer dispatch swallowed the
  error and the already-set `injected` flag made the loss permanent. The
  followup now runs in a `queueMicrotask` callback (steer/inject are not an
  alternative: they ride the same splice → append path). The callback
  re-checks liveness at flush time (`ctx.agents.get(childId) !== agent` or a
  settled child aborts), marks `injected` only after a successful followup,
  and leaves it unset on failure so the next counted round retries. A
  pending injection is also cancelled by `dispose`. All prior
  semantics hold: `maxRounds <= 0` never injects, counts below the cap never
  trigger, each child is injected at most once, settled children are never
  re-awakened.
- Regression coverage in `test/subagent-policy.test.mjs` (19 → 23 tests):
  one drives the real path end to end — a SessionStore-mounted session, a
  real Inbox splice over it, and the policy invoked synchronously from a
  `session/event` listener — asserting the `agent/inbox/spliced` event lands
  with a pending inbox message after the microtask flush; another proves a
  throwing followup keeps the cap unarmed until a retry succeeds.

## [0.16.1] - 2026-08-23

### Fixed

- The subagent compact row no longer shows `↻N≤M` after a successful retry.
  `dsh` emits no event when a retried request lands, so the bridge itself
  clears the `retries` / `maxRetries` counters at two points: an
  `assistant/message` proves the round-trip succeeded (it folds into the
  existing per-event `agentViews.set` so it cannot clobber the token /
  lastLine / rounds / contextTokens updates), and a `turn/start` on a
  continuable child resets the previous run's counters. The latter split is
  driven by `outcomeCleared = view.outcome !== undefined` plus
  `retryCleared = view.retries !== 0 || view.maxRetries !== undefined`, so
  retries are dropped unconditionally on every turn start (safe for fresh
  views where they are already 0) while outcome/endedAt stay gated by
  `view.outcome !== undefined`. The `AgentView.retries` /
  `AgentView.maxRetries` doc comments are updated to reflect the new
  semantics (0 = no active / pending retry in the current turn).

## [0.16.0] - 2026-08-23

### Added

- The `/model` picker gains three in-panel keys. `f` toggles the favorite
  flag on the cursor model — the list reorders live with favorites pinned
  on top behind a divider row. `h` toggles hidden — hidden models move to
  a dim Hidden section at the bottom of the list (with a count header), and
  the hide is guarded so the last still-visible row cannot be hidden away.
  `/` engages a session-local substring filter matched case-insensitively
  against name, id and provider.
- Favorite/hidden selections persist under the dsh-tui settings namespace
  as `favoriteModels` / `hiddenModels` string lists (`provider/id` keys).
  Each toggle flushes immediately, best-effort: a deployment without the
  settings service keeps the reordered/hidden state for the session only.
  The picker works on local copies of the lists, so cancelling the overlay
  never writes anything on its own.
- `TablePanel` grows selectable-row predicates so structural rows (the
  favorites divider and the Hidden header) render without being
  selectable, plus an optional footer hint row; the picker advertises
  `↑↓ navigate · Enter select · f favorite · h hide · / filter · Esc back`.

### Changed

- Row assembly, filter matching and the toggle/hide-guard helpers moved
  into the new pure module `src/model-list.ts` (data-in/data-out, no TUI
  imports), unit-tested by `test/model-list.test.mjs` — 21 new tests,
  suite total 569 across 38 files.

## [0.15.1] - 2026-08-22

### Fixed

- The `disableSubagent` guard now denies the native `subagent` tool only for
  sessions this TUI created or resumed, failing open for everything else.
  Previously the guard was process-global (plain-context dsh semantics), so
  installing this plugin into a web profile would also have disabled the
  built-in subagent inside Web UI sessions. The bridge now marks its agent
  scope with a surface key in both session setups (create and resume — dsh
  runs setup on the resume path too); the guard reads the calling agent's
  marker via `exec.agent` and passes unmarked callers through to the
  `maxAgents` cap check. Session meta was not usable as the carrier: dsh's
  session store folds only its known header fields into the durable
  `SessionHeader`, silently dropping custom fields at create time. The
  per-session spawn-tool hide (`tools.restrict`) is unchanged. Known semantic
  edge: children spawned by a TUI session through `use_agent` carry no
  marker, so their own plain `subagent` calls are no longer denied — the
  documented fail-open trade-off.
- The surface key is written with cordis `provide`, not `set`: on a real
  Context, `set` of a name that was not provided first throws ("cannot set
  property ... without provide"), and the marker is installed inside the
  session setups — a throw there would have rolled back every session
  create/resume. Regression-tested against a real `@deepseek-ai/cordis`
  Context (provide → get roundtrip + guard read-back).
- Boundary convergence: the `maxAgents` cap denial now carries the same
  surface-marker condition as the fence, so it too only fires for sessions
  this TUI created or resumed. The live-children count stays global; an
  unmarked agent sharing this process spawns freely even over the cap.

## [0.15.0] - 2026-08-22

### Changed

- The TUI now starts with the `standard` agent preset selected when the roster
  supplies one (`initialPresetIndex`), falling back to the first-scanned entry
  otherwise. This is a local selection only: before user interaction with
  `/preset` or `Tab`, no `meta.agentPreset` is sent at session create, so the
  server-side default (`agent-presets.default`) still governs.
- README documents `/preset`, the `Tab` preset-cycle shortcut and the startup
  default-selection behavior.

## [0.14.1] - 2026-08-22

### Fixed

- Preset roster now loads correctly: scan the filesystem directly (shipped
  root at `<dsh>/config/agent-presets/` and user root at `~/.dsh/.agent-presets/`)
  instead of relying on the `agentPresets` service which is inaccessible from
  the TUI plugin fiber.

## [0.14.0] - 2026-08-22

### Added

- Agent preset switch via **Tab** key: cycles through the deployment's agent
  presets; the footer brand segment shows the current selection as `dsh(<name>)`.
  The chosen preset is applied to the next blank session on first submit.
- `/preset` command: bare opens a picker overlay, `<name>` switches directly,
  `next` cycles forward (same as Tab).
- `presetCycle` keybinding in `/hotkeys` (default: Tab, remappable via
  `keybindings.json`).
- New `src/preset.ts` module: `fetchPresetRoster` (from `ctx.apiProxy`),
  `cyclePreset`, `currentPreset`, `findPresetByName`, `formatPresetLabel`.
- e2e scenario `60-preset`: graceful degradation when no presets are configured.

### Changed

- Footer hint bar now includes `Tab: preset` segment.
- `FooterDataSource` gains `getPreset(): string | undefined`.
- `DshSessionBridge` gains `setAgentPreset()` / `isSessionBlank()`; session
  creation passes `meta.agentPreset` to `ctx.agents.create()`.

## [0.13.0] - 2026-08-22

### Changed

- The `/session` info panel now renders in the same FW auto-table style as
  every other panel (`autoColumns` + booktabs rules from `src/panels.ts`):
  a fitted FIELD column, a flex VALUE column that clips instead of wrapping,
  and the shared theme fns. Same data rows — the session row now shows the
  full id (the flex column clips it rather than hiding it); the row data is
  locked by `sessionInfoRows` unit tests.

### Removed

- The empty-editor double-Esc binding that opened `/session`. An idle Esc is
  now always a no-op (pi's anti-misfire behavior); `/session` opens via the
  slash command only. The running-task double-Esc stop and the Ctrl+C /
  Ctrl+D / Ctrl+L / Ctrl+G chains are unchanged.

## [0.12.0] — 2026-08-21

### Added

- Usage-frequency sorting for slash completions (commands and skills share
  one list): most-used entries float to the top, and a keyword-filtered
  result keeps the frequency order of what remains. Ties break
  alphabetically; with an empty usage table the list degrades to the
  previous name-only order. Counts persist in
  `$DSH_HOME/tui-command-usage.json` (default `~/.dsh/`): atomic
  tmp+rename write on each use event, tolerant load (missing/corrupt file
  yields an empty table, never an error), and a 500-entry cap pruned by
  count. Concurrent dsh instances merge safely — each write re-reads the
  file and applies only its own baseline+delta, so one process no longer
  erases another's increments. Commands count on successful execution;
  skills count when a submitted `/name` gesture resolves against the live
  user-invocable registry (unknown names never count). New
  `src/usage.ts` + `test/usage.test.mjs` (26 cases); the suite stands at
  520 tests across 35 files.

## [0.11.0] — 2026-08-21

### Added

- `/model-sync`: imports discoverable models into a custom provider's
  stored model list. Discovery goes through `LlmRuntime.discoverModels`
  (the same seam as settings' "Fetch available models"); new ids are
  appended after the existing entries without reordering them, and a
  sync that finds nothing new skips the settings write entirely
  (no-op = zero mutations). Named catalog routes are not sync targets
  and are redirected to `/models-sync` with an accurate error message.
  The handler resolves the llm runtime via `ctx.get('llm')`, so it works
  on the live command fiber and degrades to an unavailable-runtime error
  when no LLM runtime is mounted. `test/model-sync.test.mjs` carries 18
  cases; the suite stands at 493 tests across 34 files.

### Changed

- `/skills-manager` is renamed to `/skills`: same standalone skill browser
  (`src/skills-manager.ts` keeps its filename), now registered under the
  shorter name in both channels and in `MODAL_COMMANDS`. The editor token
  charset drops `:`, mirroring dsh-commands' COMMAND_NAME exactly.

### Removed

- `/skill` (singular): the skill-invocation picker command is gone from both
  registration channels, `MODAL_COMMANDS`, and the `submit()` intercept;
  `pickSkill` and the `parseSkillCommand`/`skillGesture`/
  `skillCompletionQuery` helpers behind it are deleted. User-invocable
  skills remain reachable by typing their native `/name ` gesture directly
  (harness tool-skill injects the content) and still appear as `[s]` rows in
  the `/` autocomplete.

## [0.10.6] — 2026-08-21

### Changed

- `templates/APPEND_SYSTEM.md`: rule 3 (review gate) now carries a small-task
  exception — when facts are already confirmed and the remaining work is pure
  implementation, dispatch a sub-agent and skip the review pass (target
  ~6 min); review stays mandatory for design/code changes, risky operations,
  and unverified assumptions.

## [0.10.4] — 2026-08-21

### Changed

- `/logout` now unsubscribes the provider completely: it removes the stored
  API key **and** the `llm-pi-ai` provider profile from settings.yaml
  (`{op:'unset', providers.<id>}`). Until now only the key went and the
  profile stayed, so the provider's models kept listing in `/model` (the
  llm-pi-ai adapter registers a route per profile key; a picked model would
  have failed at request time with MISSING_CREDENTIAL). With the profile
  gone, the route deregisters and the models leave `/model` immediately; a
  re-`/login` re-subscribes and serves the installed pi-ai catalog's
  current model list.
- The logout candidate's key ref now comes from the profile's own
  `apiKeyEnv` when it names one (falling back to the derived ref) — a
  hand-edited profile pointing at a custom ref no longer unsets an
  unrelated key while leaving the real one stranded. Hand-declared routes
  (no installed catalog entry) keep their profile on logout
  (`removed-key-only`): `/login` cannot re-create their
  api/baseURL/models, and the result text points at `/settings` to drop
  the provider instead. Ordering contract (new `commitLogout`,
  unit-tested): a failed key removal never touches the profile, and a
  failed profile removal never undoes the key removal
  (`removed-incomplete` reports it and names the `/settings` recovery
  path). A revision-conflicted profile removal re-reads the section and
  reports success when the profile is already gone (concurrent removals
  converge). 486 tests (+11: the commitLogout ordering outcomes, the
  apiKeyEnv/declared candidate plumbing, and `handDeclaredLogouts`).

## [0.10.3] — 2026-08-20

### Changed

- Tables now use the auto layout everywhere: every column EXCEPT the last
  fits the widest of its uppercase title and its cells (capped); the last
  column runs to the right edge and clips (never wraps). The `/settings`
  SETTING column replaces the 0.10.1 50% split (a long label is capped so
  VALUE keeps a floor); `/model` flips to MODEL auto │ PROVIDER-to-edge;
  `/resume` is SESSION/WHEN auto │ DIR-to-edge; the login picker, the
  Ctrl+G sub-agent picker and the `/agents` table (name/model/deep now
  content-fitted instead of hand-tuned) follow the same policy. New
  `autoColumns` helper; 475 tests (auto layout + settings cap covered).

## [0.10.2] — 2026-08-20

### Changed

- Tables are now sealed with the booktabs trio: a TOP rule (`─┬─`) directly
  under the panel title (the gap row that showed only the frame's side
  borders is gone), the header, the MID rule (`─┼─`), the rows, and a
  BOTTOM rule (`─┴─`) closing the table — junctions on one vertical line
  with the `│` column separators. Applies to every panel (settings browser,
  Skills submenu, TablePanel pickers, FieldPanel windows); single-column
  lists keep the rules without junctions.

## [0.10.1] — 2026-08-20

### Changed

- `/settings` rows: the value column now starts at 50% of the panel width
  (a fixed half split — the flex label column pushed values to the far
  right edge). 473 tests (one new: the 50% separator-position contract).

## [0.10.0] — 2026-08-20

### Changed

- Every selection overlay now speaks one table language (the TodosPanel
  look, minus the index column): `●` title, UPPERCASE subtle header row, a
  `─┼─` rule under it with junctions exactly under the `│` column
  separators, width-exact padded cells, and the ▸ + accent BOLD selection.
  Migrated off pi-tui's SelectList: `/model` (both stages), the effort,
  `/theme`, `/permission` and skill pickers (selectors.ts), `/resume`
  (sessions.ts, now SESSION │ WHEN │ DIR columns), the `/login` logout
  picker, the agent model picker inside `/agents`, and the Ctrl+G sub-agent
  picker (now a live-refreshing SUB-AGENT │ STATS table).
- `/settings` browser rows render as SETTING │ VALUE with the header + rule
  (the old two-space gap read as floating text); lists whose values are all
  empty (menu-only levels) collapse to a single column. The Skills submenu
  drops its index and state-text columns for an ON (●/○) │ SKILL table.
- FieldPanel windows (`/hotkeys`, the `/agents` fields/limits windows)
  render as FIELD │ VALUE tables with the header + rule.
- `padCell` now ends clipped cells with `…` (the old hard clip hid that
  content was lost); clipped headers/rules/rows are width-clamped on narrow
  terminals (the flex column's floor could push them past the overlay).
- TablePanel gains an optional `title`, `maxVisible` and a `selectedRow()`
  getter, and reserves the marker slot in its width budget (rows no longer
  overflow the overlay by the marker's 2 columns).
- 472 tests (was 467): new coverage for `fitColumnWidth` /
  `tableHeaderLine` / `tableRuleLine`, the TablePanel/FieldPanel header +
  rule + separator contract, the SettingsListPanel single-column collapse,
  and the ellipsis clip.

## [0.9.4] — 2026-08-20

### Changed

- Dependency bump: `@aiwayds/dsh-dcp` 0.5.0 -> 0.5.1 (fixes `/compact` and
  `/dcp compact` crashing with `Cannot read private member #triggerLabels
  from an object whose class did not declare it` — cordis hands services to
  consumers through derived receivers, and dcp 0.4.0+ private state
  brand-checked against them; 0.5.1 switches to symbol keys).  No test
  changes; 467 tests unchanged.

## [0.9.3] — 2026-08-20

### Changed

- Dependency bump: `@aiwayds/dsh-dcp` 0.4.0 -> 0.5.0 (message-count
  semantics + per-session stats; verified under dsh 0.1.0-rc.8 via live
  `/dcp --help` smoke).  `@aiwayds/dsh-subagent-registry` 0.1.3 and
  `@earendil-works/pi-tui` 0.84.2 were already the latest published.
- README (en/zh) now states supported dsh versions explicitly: 0.1.0-rc.7
  and 0.1.0-rc.8.  rc.8 coverage: unit tests with both `execute()` mock
  signatures plus a tmux e2e smoke (startup, `/model`, `/settings`,
  `/dcp --help`); rc.7 coverage: the 0.9.0/0.9.1 development baseline —
  the arity shim keeps the rc.7 call path identical to 0.9.1's direct
  invocation.  No test changes; 467 tests unchanged.

## [0.9.2] — 2026-08-20

### Fixed

- **Slash commands crash with dsh 0.1.0-rc.8** (`Cannot read properties of
  undefined (reading 'aborted')`).  `@deepseek-ai/dsh-commands` rc.8 inserted
  an `images` parameter into `CommandRuntime.execute()` before `signal`
  (rc.7: `execute(agent, line, signal)`; rc.8: `execute(agent, line,
  images, signal)`).  The TUI's direct 3-arg call passed `signal` into the
  `images` slot, leaving the handler's `invocation.signal` undefined.  Added
  `executeCommand()` compat helper with runtime arity detection
  (`execute.length >= 4`) that inserts an empty images array when needed;
  the rc.7 path is byte-identical to the old direct 3-arg call.  Known
  limit of arity probing: a future `execute()` gaining a default parameter
  or another inserted parameter would misroute — re-check this signature
  first if slash commands break after a dsh upgrade.  458 -> 467 tests.

## [0.9.1] — 2026-08-20

### Fixed

- **`auto` icon-set false negative on terminals with built-in Nerd symbol
  fallback** (Ghostty, WezTerm — on every platform, not just macOS).  The
  font-directory / fc-list scans only see installed font files, so they
  correctly report "no Nerd Font" when none is installed system-wide — but
  these terminals ship a built-in Symbols Nerd Font fallback and render
  U+E0B0 without any system-installed Nerd Font.  The probe now
  short-circuits to `true` when `TERM_PROGRAM` matches the whitelist,
  before touching the filesystem; the directory scans remain the fallback
  path for all other terminals.  Residual gap, accepted: tmux 3.3+
  rewrites TERM_PROGRAM to `tmux` inside panes, so the whitelist does not
  apply there — the probe falls through to the conservative (tofu-free)
  scan; under tmux set `dsh-tui.iconSet` explicitly.  457 → 458 tests.

## [0.9.0] — 2026-08-20

### Added

- **Subagent discovery: budget-aware header gate + persisted-header safety**.
  In-process children (spawn and fork-driven alike) are created through
  dsh's `childSessionMeta`, which writes `origin: 'subagent'` AND a
  `delegationDepth` budget (>= 1) together, so the origin marker alone
  already identifies them; the gate additionally admits an origin-less
  header that carries a positive budget as a defensive fallback (label
  `fork <id8>` — current dsh does not produce this shape). Crucially, BOTH
  this gate and `/resume`'s `isResumableSessionHeader` judge the budget BY
  VALUE (`> 0` / `=== 0`), never by field presence: the jsonl persistence
  backend materialises `delegationDepth: 0` on every restored header (write
  `?? 0`, read back unconditionally), so a presence test would (a) pull
  user-facing `Session.fork` conversations and other restored non-children
  onto the live board / Ctrl+G, and (b) filter EVERY persisted session out
  of `/resume` (empty picker). `/resume` excludes exactly the delegated
  children (`origin: 'subagent'` or budget > 0) and keeps root sessions and
  user-facing forks resumable. Two regression tests pin the persisted
  shapes (jsonl round-trip materialises `delegationDepth: 0`; a restored
  depth-0 fork with a tracked parent must stay off the board). 455 → 457
  tests.
- **DCP compaction visibility inside subagents**: dsh-dcp appends one
  `user/message` `notice`-form row per committed compaction on the child's own
  log (`source: { kind: 'plugin', plugin: 'dsh-dcp', form: 'notice', summary }`).
  The Ctrl+G transcript now renders that row with a `🧹` marker — distinct
  from the generic `ⓘ` — and the picker rows carry the per-child compaction
  count (`🧹 N×` in the description). Every tracked child shows its
  compactions the same way.

### Changed

- **Icon-set self-adaptation (方案 C)**: the TUI's only Private-Use-Area
  glyph — the powerline separator U+E0B0 in the footer — renders as a tofu
  box on terminals without a Nerd Font. A new `dsh-tui.iconSet` setting
  (`auto` | `nerdfont` | `plain`, default `auto`) adapts the risky glyphs
  (U+E0B0 → ▸, ⏹ → ■, ⭘ → ●): `auto` probes for a Nerd/Powerline font once
  at startup (Linux `fc-list -q` per candidate, macOS font-directory scan,
  Windows/other → plain; zero dependencies, memoised, never throws —
  src/font-detect.ts) and renders the powerline glyphs when found, the safe
  Unicode stand-ins otherwise; `nerdfont`/`plain` pin the set. The footer
  separator, the ⏹ stop notices and the ⭘ subagent glyph route through
  accessors (src/icons.ts, `applyIconSet` called at startup and on every
  hot-applied `iconSet` change), so a `plain`/no-font resolution swaps them
  everywhere without flicker. A ~170KB font subset (ASCII + U+E0B0 + the
  whole project glyph set; OFL sources Hack Nerd Font + Noto Sans Symbols,
  `assets/fonts-gen.mjs` regeneration script) ships in `assets/fonts/` and
  is packed into the npm package; `node scripts/install-font.mjs` installs
  it and best-effort flips the terminal (macOS iTerm2 via PlistBuddy on the
  default bookmark, Linux GNOME Terminal via gsettings + kitty/alacritty/
  wezterm config files backed up first; Terminal.app/SSH/Windows skipped) —
  or set any Nerd Font by hand (README → Fonts). 419 → 439 tests.
- **Subagent "rounds" now count assistant messages, not completed turns**:
  a round is one `assistant/message` (one LLM round-trip) on the child's own
  session events, so a one-shot child — which lives its whole life inside a
  single turn and therefore never advances `turn/end` — shows live round
  progress instead of a frozen 0. The bridge's counter, the `maxRounds`
  wrap-up injection, the viewer/picker `rounds N/M` displays and the
  `reconcileChildRounds` session-log fallback all count `assistant/message`
  now; `turn/end` keeps only its settle/clear-when-done duty. The compact
  running-agent line gains a `round N/M` meta segment (the `/M` part only
  when `maxRounds > 0`, read live). `maxRounds` default raised 50 → 75
  (headroom for heavy delegated tasks under the new, always-advancing
  message count; the user picked 75 over the initial 100). The once-only
  wrap-up injection holds even when the wrap-up's own reply pushes the count
  past the cap. 398 → 401 tests.
- **Context usage now prices the current occupancy, not the cumulative
  spend**: the footer's Context segment and the subagent compact rows'
  `X/Y` numerator was the session-wide `inputTokens` total ÷ window — a
  value that only grows, so a long session could show 175% while the actual
  last request was 33%. The numerator is now the LATEST request's billed
  context (input + cache read + cache write + output, from the most recent
  `assistant/message` usage snapshot) plus a CJK-aware token estimate
  (`estimateTextTokens`, ported from `@aiwayds/dsh-dcp`'s `lib/summarizer.js`
  — CJK scripts at ~2 chars/token, ASCII at 4) of every message appended
  after it, since those enter the next request. The footer percent caps at
  100 (the window is a hard ceiling, like the web client's StatsLine); a
  compaction shows its effect on the next request, which the display then
  follows down. The cumulative four buckets stay the `/session` panel's and
  the viewer's number (unchanged semantics). Streamed `reasoning-delta`
  chunks are priced into the pending estimate alongside `text-delta` —
  `usage.outputTokens` includes reasoning tokens at snapshot time, so the
  live estimate stays consistent with that accounting — and a usage-less
  `assistant/message` (adapter reported no usage) no longer zeroes the
  display: the last billed baseline and the accumulated pending estimate
  are kept until the next billed message replaces them. 401 → 419 tests.
- **Slash-completion badges shortened to `[c]` / `[s]`**: the dropdown tags on
  every completion row (`/model`, `/agents`, …) and the `/settings` Skills
  rows now read `[c]` for registry commands and `[s]` for skill rows (was
  `[cmd]` / `[skill]`). The badge alignment contract is unchanged (both tags
  are 3 columns wide, so `BADGE_WIDTH` needs no padding).
- **Skill rows render entirely italic in the slash dropdown**: the
  editor-inline autocomplete styles each skill row as one `\x1b[3m…\x1b[23m`
  italic span covering the whole label (badge + `/name`) and the description
  (the same SGR pi-tui's `MarkdownTheme.italic` emits; off-coded so the
  selected row's backdrop survives); command `[c]` rows stay completely plain
  (zero ANSI). The escapes are width-zero to pi-tui's text utilities, so rows
  still align and truncate exactly like the plain ones — and a truncated
  italic label self-closes: pi-tui 0.84.2's `truncateToWidth` terminates any
  truncated result with a full `\x1b[0m` reset (finalizeTruncatedResult), so
  the dropped `\x1b[23m` never leaks past the row (regression-tested against
  the real SelectList). The `/settings` Skills panel keeps the plain `[s]` tag
  (its row-line is a fixed-column plain-text contract). 394 → 398 tests.

### Fixed

- **Subagent round count no longer inflates when a streamed event lands after
  the session-log reconcile**: the `reconcileChildRounds` fallback derives a
  child's count from its authoritative session log, and the event path counts
  streamed `assistant/message` events. When the log got a message first and
  that message's own streamed event then arrived late, the old event path did
  `current + 1` on the reconcile-derived value — and because the reconcile
  only ever moves the count up, the +1 was permanent (per-child "rounds" and
  the `maxRounds` wrap-up both drifted high). The event path now keeps its own
  absolute streamed ledger and the displayed count is `max(streamed,
  reconciled)`, aligned with the reconcile's only-upward semantics; reseed /
  torn-down handling is unchanged.
- **Redundant `assistant/chunk` guard removed**: the inner
  `if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta')` in
  the child chunk fold was always true (the outer guard already narrowed it);
  the pending-estimate pricing now runs unconditionally inside that branch.
  439 → 455 tests.

## [0.8.3] — 2026-08-20

### Fixed

- **Dark canvas + light-themed host terminal rendered dark (unreadable)
  unstyled text**: editor input, unselected picker rows and autocomplete
  rows print with the TERMINAL default foreground (the 0.8.0 give-up),
  which is dark text when the host terminal is light-themed (e.g. Ghostty
  "TokyoNight Day") and invisible on the dark canvas. The canvas decorator
  now owns the default FOREGROUND too: the theme's `fgDefault` is
  re-injected after every color-clearing reset (full resets restore bg+fg,
  `\x1b[39m` fg only, `\x1b[49m` bg only), so unstyled content always
  matches the painted canvas no matter what the host terminal looks like.
  pi itself never paints a canvas, so its unstyled text always matched the
  visible background — painting one means owning both channels.
  `DSH_TUI_TRANSPARENT=1` keeps both channels off. 392 → 394 tests.

## [0.8.2] — 2026-08-20

### Fixed

- **Canvas holes after background-clearing resets**: 0.8.0/0.8.1 only
  painted the erase sequences (BCE), so any cell written after a full SGR
  reset (`\x1b[0m`, `\x1b[m`, combined `\x1b[0;…m`, `\x1b[49m`) inside a
  row fell back to the terminal default background — invisible with the
  dark theme on a dark terminal, glaring holes after switching to light
  (whale-banner gaps, styled-text tails). The decorator now re-injects the
  canvas after every background-clearing reset, mirroring the old patched
  `paintCanvasRow` semantics; color-sets whose params merely contain a 0
  channel (e.g. `\x1b[48;2;0;121;107m`) are not treated as resets
  (regression suite ported from the patched-build tests). 389 → 392 tests.

## [0.8.1] — 2026-08-20

### Fixed

- **Plugin boot crash on npm-installed dsh**: the npm-distributed dsh
  closure (0.1.0-rc.6 ~ rc.8) is missing `@deepseek-ai/dsh-client-schema-form`
  (its in-repo consumers declare it only as a workspace peer — see
  deepseek-harness discussion #3471), and our static import of it took the
  whole plugin down at boot on every fresh npm-dsh install (Homebrew dsh
  carries the package, which is why macOS kept working). The three helpers
  the settings browser uses (`rehydrateSchema` / `nodeAtPath` / `getPath`)
  are now vendored in `src/schema-model.ts` (MIT, attribution in the module
  header); their only runtime dependency, `@deepseek-ai/schemastery`, is
  present in every dsh closure. New schema-model test suite; 386 → 389
  tests.

## [0.8.0] — 2026-08-20

### Changed

- **Removed the pi-tui patch — repo and npm installs are now identical.**
  `patches/@earendil-works__pi-tui.patch` (applied via pnpm
  `patchedDependencies`, which never propagated to consumers) is gone; the
  package runs pristine `@earendil-works/pi-tui@0.84.2` from npm.
- **Canvas background rebuilt on BCE**: the full-screen theme background is
  now painted by `src/canvas-terminal.ts`, a write-stream decorator around
  the terminal handed to `TuiAltScreen`. It prefixes the canvas SGR before
  every erase-line (`\x1b[2K`) / erase-screen (`\x1b[2J`) sequence —
  terminals with back color erase fill the erased regions with that
  background, so the whole screen (including blank rows) carries the theme
  color and a `/theme` switch recolors it in one forced full redraw
  (`requestRender(true)`; a diff render would skip content-unchanged rows).
  The alt-screen exit dump passes through unpainted, so quitting leaks no
  background to the shell. `DSH_TUI_TRANSPARENT=1` still reverts to the
  see-through canvas.

### Removed (intentional cosmetic regressions vs the patched build)

- Editor `textColor` hook: typed input uses the terminal default foreground
  (matches pi itself, whose editor input is unstyled).
- SelectList `unselectedText` hook: unselected picker rows render plain;
  the selected row keeps its full-row `canvasSubtle` backdrop and bold text.
- Autocomplete list box frame (`┌─┐`): back to the upstream bare list.
- Reverse-off cursor close (`\x1b[27m`): moot without `textColor`.

### Tests

- theme-canvas suite rewritten for the decorator: CanvasTerminal unit tests
  (erase-boundary injection, transparent passthrough, exit shutoff),
  TuiAltScreen-driven integration tests, and a startTui/applyTheme e2e in a
  child-process fixture (hijacking `process.stdout.write` inside a
  `*.test.mjs` file corrupts node:test's own reporting stream under process
  isolation). editor-theme suite deleted with the `textColor` hook.
  392 → 386 tests / 28 → 27 files.

## [0.7.2] — 2026-08-19

### Fixed

- **Blank screen on any unpatched-pi-tui install** (fresh `DSH_HOME`s, npm
  consumers, containers): the repo patches pi-tui (`setCanvasBackground` +
  canvas row painting) via pnpm `patchedDependencies`, which **never
  propagates to consumers** — a pristine `@earendil-works/pi-tui` has no
  `setCanvasBackground`, so `startTui`'s unconditional call threw inside the
  render effect and the TUI died silently: no banner, no error, process
  alive, only the pty's own input echo on screen (the `dsh --profile tui
  --help` "hang" from the 0.7.1 container report was this, not a boot
  stall). The canvas call is now feature-detected: unpatched builds degrade
  to the transparent canvas (the pre-0.6.0 look) instead of crashing;
  repo/patched installs keep full canvas painting. Regression test added
  (`startTui survives a pi-tui build without setCanvasBackground`).
- Pinned the meta-package dependencies to exact versions
  (`@aiwayds/dsh-dcp` `latest` → `0.4.0`,
  `@aiwayds/dsh-subagent-registry` `latest` → `0.1.3`) so installs are
  reproducible and can't drift into an untested future release.

## [0.7.1] — 2026-08-19

### Fixed

- **Plugin install fails on pnpm 11** (`ERR_PNPM_IGNORED_BUILDS`): the
  published `postinstall` script was a no-op for consumers (the `src/` guard
  exits immediately), but pnpm 11's default `strictDepBuilds=true` treats any
  ignored build script as a hard error — exit code 1 prevented dsh from
  registering the plugin in `dsh.profile.bundles`, leaving the TUI running a
  headless `dsh-base`-only tree (blank screen, no banner). Removed the
  `postinstall` lifecycle hook from the published manifest; the closure linker
  now runs as `precheck` (repo dev flow only). Also dropped `pnpm-workspace.yaml`
  from the published files (consumers don't use it).

## [0.7.0] — 2026-08-19

### Added

- **`/login` and `/logout` slash commands** — the terminal counterparts of
  pi's credential management, built on the Models category's add-provider
  flow. `/login` opens the searchable provider directory
  (already-configured routes included, so a re-login can overwrite a key),
  collects the API key through the masked editor, and commits the provider
  profile + credential exactly like the web Models page. An optional
  argument names the provider: `/login openai` jumps straight to the key
  editor on a unique exact/prefix match and opens a picker filtered to the
  matches otherwise. `/logout` lists the providers with a stored credential
  and removes only the key on selection — the settings.yaml provider entry
  stays, matching pi's logout semantics (auth is dropped, the model
  configuration is kept; the provider reads as "API key missing" afterwards).

### Changed

- **`/settings` panels migrated to the project's select-panel FW**
  (`src/panels.ts` + `src/frame.ts`): every list level (categories,
  namespaces, schema fields, the Models category) renders through the new
  `SettingsListPanel` — accent BOLD title, whole-row selection, PgUp/PgDn
  paging, footer with scroll info — replacing the last pi-tui `SettingsList`
  usages and the hand-written `listTheme` backdrop. Submenus (`EditField`,
  reset confirmation, read-only viewers, the Skills panel, the add-provider
  flow) share the same title/footer/color conventions, so `/settings` now
  visually matches `/agents` and `/hotkeys`. Search (type-to-filter, Esc to
  clear) and every write path (revisioned `settings.mutate`, secret masking,
  reset-to-defaults, provider credential commits) are unchanged.

## [0.6.0] — 2026-08-19

### Changed

- **Brightened dark palette** with better contrast (todo header and theme
  popup border fixes included).
- Footer's last-request echo shows only the first line of the user input —
  multi-line content no longer wraps the footer area.
- Added `repository` and `keywords` package metadata for dsh-plugin hub
  discovery.

## [0.5.0] — 2026-08-18

### Added

- **Bundle of the full dsh plugin suite**: `@aiwayds/dsh-subagent-registry` is
  now a dependency, so installing `@aiwayds/dsh-tui-pi` pulls the whole set —
  TUI + subagent registry (`use_agent` tool) + DCP compaction. No
  `@deepseek-ai/*` package is declared (they resolve to the single dsh closure
  via the profile fallback), keeping the cordis module identity intact.
- README rewrite: screenshot as a terminal recording (gif), feature sections
  (footer / think & tool blocks / subagents / DCP), npm install flow and a
  troubleshooting table; Chinese mirror (`README.zh.md`).

## [0.4.3] — 2026-08-18

### Changed

- **dsh-dcp mounting moved out of this bundle** into the dsh-dcp package itself
  (its own `cordis.patch.yml`, shipped since `@aiwayds/dsh-dcp@0.2.0`). This TUI
  still depends on `@aiwayds/dsh-dcp` (latest); to activate it, add dsh-dcp to
  the profile bundles (`dsh plugin add @aiwayds/dsh-dcp`). Mounting it here as
  well would duplicate the entry id and crash the loader.

## [0.4.2] — 2026-08-18

### Added

- **Ship the deterministic compaction backend `@aiwayds/dsh-dcp`** (dependency,
  tracked as `latest`). The bundle patch now disables the default LLM
  summarizer (`compaction-basic`) and mounts dsh-dcp in its place, so every
  profile that bundles this TUI gets zero-LLM compaction out of the box —
  `/dcp`, automatic pressure compaction, and overflow recovery included. See
  [dsh-dcp](https://github.com/fan56/dsh-dcp) for the backend's knobs.

## [0.4.1] — 2026-08-17

### Changed

- **Think/tool activity moved out of the transcript into fixed panels above
  the chat input** (like the Todos panel): the transcript is now chat-clean
  (user bubbles, assistant text, notices, echoes only). One `ThinkPanel` and
  one `ToolPanel` exist for the whole run — every event refreshes the same
  panel in place, and a panel with no content renders zero rows (hidden). A
  reasoning delta feeds the think panel; a tool call refreshes the tool
  panel (pending); a matching result settles it (✔/✘, frozen time, result
  tail); results for other parallel callIds are ignored; a text delta, an
  assembled message, a user message or a turn end hides the finished phase.
  Panels are self-drawing components — terminal resizes and theme
  hot-switches re-lay them out without any rebuild.
- **`dsh-tui.panelHeight` gains `'1'` (the new default)**: the panel renders
  ONE borderless row — block identifier + elapsed time + the last content
  line (live-refreshed), right-truncated at the terminal width, never
  wrapped. `'5'/'7'/'10'` keep the boxed panel (header row now also carries
  the elapsed time); `'all'` keeps the full body with the 200-line streaming
  tail and the 2000-line tool-result cap.
- **The bottom running-agent line shows content, not tools**: the child's
  latest line is the live-refreshed last line of its streamed assistant
  text/reasoning (folded from a bounded per-child buffer, updated per
  chunk; the assembled message is authoritative) — tool invocations no
  longer overwrite it with `⚙ <name>`. The tail takes everything the row
  has left and is truncated at the right edge; the agent name caps at 40%
  of the space the meta leaves.
- **Delegation spawn tools no longer open a tool block**: `use_agent`
  (and the `subagent`/`subagent_fork`/`workflow`/`ralph` family) surface
  their children in the running-agent lines below the editor — showing the
  same work again as a tool panel above the input would duplicate it. A
  delegation call clears any stale settled tool panel, and its result never
  reopens one.
- Test suite: panels/box/height/cap/narrow/theme coverage moved to
  `live.test.mjs` (driven through `LiveWidgets.applyEvent`); the count
  stands at **317 tests** across **25 files**.

## [0.3.0] — 2026-08-17

### Added

- **Submitted-message history (`↑` / `↓`)** — the chat editor now browses
  back through the messages you've submitted, shell-style: `↑` recalls the
  most recent prompt and walks further back, `↓` moves forward again, and
  past the newest entry it restores your in-progress draft. The history holds
  up to **500 entries**, dropping the oldest ones beyond that. It survives a
  theme hot-swap (the editor is rebuilt on switch, and its history — including
  the mid-browse cursor and pre-browse draft — is reseeded into the
  replacement). The history is in-memory for the current TUI run: it does
  **not** survive `/reload` or a restart. Submitted slash commands (`/theme`,
  `/hotkeys`, …) are recorded too. The browse itself is the pi-tui `Editor`
  native up/down history path; this work populates it on submit and lifts the
  base's hard-coded 100-entry cap to 500.
- **Test suite** grew to **297 unit tests** across **24 files**, with
  `history.test.mjs` (13 tests: the 500-cap, duplicate dedup, arrow
  browse/walk, draft restore, copy-on-read `getHistory()`, single-entry and
  multi-line recall, and mid-browse rebuild draft survival, plus a `FOOTER_HINT`
  ≤ 103-width guard), `editor-theme.test.mjs` suites, and canvas regression
  tests.

### Fixed

- **`pnpm install` no longer breaks the build** — the three `@deepseek-ai/*`
  packages that were declared in `package.json` (`dsh-settings`,
  `dsh-client-schema-form`, `schemastery`) are no longer declared: they are
  host-provided by the dsh CLI (the public registry only has stale rc.1
  versions and pulls a private `dsh-type-meta` → 404), and resolving a second
  local copy split `@deepseek-ai/cordis` into two instances, breaking the
  `settings` type augmentation (`Property 'settings' does not exist on type
  'Context'`). A `postinstall` script (`scripts/link-dsh-closure.mjs`) now
  points every `node_modules/@deepseek-ai/*` at the global dsh closure after
  every install, so `pnpm check` stays green with no manual symlink repair.
- **Powerline footer CH segment invisible (white-on-white)** — the app-owned
  canvas's background re-injection (`paintCanvasRow`) misread the `0` channel
  of truecolor SGRs (`48;2;0;121;107` cache-teal) as the reset param and
  painted the canvas over the segment: white background + white text in light
  themes. The pi-tui patch's `sgrClearsBackground` now treats 3x/4x color-sets
  (ANSI, truecolor, 256-color) as never clearing the background.
- **Dark theme leaking light colors** — the chat editor's input rows were
  unstyled (terminal default foreground), so typed text was black-on-black on
  the dark canvas. The patched `EditorTheme` gains an optional `textColor`
  hook that paints input rows with the theme body color (light text on dark);
  the cursor closes with `ESC[27m` (reverse-off) so the themed foreground
  survives a mid-text cursor. Agent label dots also get bright dark-theme
  variants instead of the dim light-theme hexes.

## [0.2.0] — 2026-08-17

### Added

- **Subagent viewer (`Ctrl+G` / `/subagents`)** — an 80% two-level panel over
  the tracked children: a picker (running first, then the five most recently
  settled) whose rows show status glyph, label, delegation mode, rounds
  against the cap, token spend and elapsed time, then a live transcript panel
  for one child's buffered event log (300 ms tick, tail-follow scroll,
  double-`x` or `Esc` to close). The picker refreshes live on a 300 ms tick —
  rounds, tokens and elapsed no longer freeze at open time — and re-reads the
  round cap every tick, so a `maxRounds` change hot-applies while it is open.
- **Subagent fine-grained control** (via `/agents` → `l`, both settings live-
  read at every decision):
  - `maxAgents` (default 4, `0` = unlimited): a `tools.guard` denies the
    model-facing spawn tools once the cap is reached, listing the running
    labels in the deny reason; a workflow/ralph fan-out is pruned on
    `subagent/start`.
  - `maxRounds` (default 50, `0` = unlimited): when a child reaches the cap,
    the TUI queues one wrap-up request as its next turn — never interrupts
    work in flight, never repeats per child, never re-awakens a settled child.
    No force stop.
- **`/agents` manager** — a four-column table (name / model / deep /
  description) over the agent definition markdown files (`~/dsh/agents`,
  seeded from `~/.zcode/agents` on first run), with a fields window for
  editing model/thinking/deep, a 40-line prompt viewer, and the subagent
  limits panel. `deep` defaults to 1; `0` disables spawning children.
- **`/hotkeys`** — a select-panel browser of the effective app-key table:
  each key is a row (custom overrides starred), `Enter` prompts for a new pi
  key id (empty input resets to default), and a commit writes
  `keybindings.json` and applies live — no `/reload` needed.
- **App-owned canvas background** — every rendered row is painted with the
  palette's canvas color (via a pi-tui `TuiAltScreen` patch), so a theme
  switch recolors the whole screen including the background — the fix for the
  frozen-background look inside multiplexers like cmux/gostty where the pane
  background belongs to the terminal. `DSH_TUI_TRANSPARENT=1` reverts to the
  see-through canvas.
- **Terminal-following auto theme** — `auto` refines its startup guess by
  querying the terminal itself (CSI `?996n` color-scheme, then OSC 11
  background) and follows live light/dark switches via CSI 997 push
  notifications while `auto` stays selected; an explicit light/dark pin opts
  out.

### Changed

- **Keyboard handling aligned with pi**: `Esc` stops the running task only as
  a deliberate double-press (a popup open always closes itself first; a
  non-empty editor does nothing), `Ctrl+C` cancels on first press and quits on
  a second within 500 ms, `Ctrl+D` quits only on an empty editor, `Ctrl+L`
  opens the model picker, `Ctrl+G` opens the subagent viewer. Held-key
  auto-repeat never quits/stops — an 80 ms repeat floor plus a 200 ms confirm
  window guard both.
- **`/model` think stage defaults the picker to the model's current effort**.
- **Test suite** grew from 185 to **277 unit tests** across 21 files, with new
  suites for the subagent viewer, the subagent policy, the select-panel
  framework (`panels.ts`), keymap, hotkeys, and the canvas theme.
- `pnpm check` (tsc) stays at 0 errors.

### Fixed

- **Subagent picker rounds shown incorrectly**: the picker used to snapshot
  its rows once at open and never re-read turn counts, so a running child's
  `rounds N/M` froze while the transcript panel live-updated — the two levels
  were asymmetric. The picker now rebuilds its rows on the same 300 ms tick.
- **/reload input deadlock** (0.1.1-era regression, shipped in 0.2.0):
  awaiting the old fiber's teardown before re-applying the plugin so the new
  terminal never loses raw mode / stdin.
- A `pnpm install` now regenerates the three type-check symlinks
  (`dsh-settings`, `dsh-client-schema-form`, `schemastery`) into local `.pnpm`
  copies, splitting the cordis module identity and breaking `pnpm check` — the
  README documents the re-link command.

## [0.1.1] — 2026-08-16

### Added

- Popup frames (`FramedOverlay`) on every overlay: shared top/bottom border.
- Redesigned "paper feel" palettes (GitHub light/dark, WCAG AA) and live
  theme hot-switching (`applies: 'live'`, external-edit watch, `DSH_TUI_THEME`
  pinning).
- Live Todos widget + running-subagent activity blocks.
- Provider-first Models settings with the add-provider flow (mirrors the web
  Models page, live provider directory).
- `/model` think-stage defaulted to the model's current effort.

### Changed

- `/settings` categories aligned with the web settings page; UI text is
  English-only with CJK-safe width clipping.

## [0.1.0] — 2026-08-15

Initial release.

### Added

- pi-style terminal UI for DeepSeek Harness: alt-screen scrollable transcript,
  docked status/editor/footer, markdown messages, slash-command autocomplete.
- GitHub light/dark themes aligned with `cmux-theme.sh`.
- Powerline footer (provider / model+thinking / context / cache-hit / msgs /
  tools), cwd+git-branch editor top border, last-request widget.
- Commands: `/model /think /session /resume /new /settings /export /permission
  /theme /reload`.
- Boxed think/tool panels with height config (`dsh-tui.panelHeight`).
- `APPEND_SYSTEM.md` convention support (`~/.dsh/APPEND_SYSTEM.md`) with
  idempotent `dsh-tui-pi:todo-lifecycle` section maintenance.
- Event-driven incremental state with O(1) render — no render-time session-log
  re-scan.

[0.3.0]: https://github.com/fan56/dsh-tui-pi/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/fan56/dsh-tui-pi/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/fan56/dsh-tui-pi/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/fan56/dsh-tui-pi/releases/tag/v0.1.0
