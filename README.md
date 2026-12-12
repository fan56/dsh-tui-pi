[English](README.md) | [简体中文](README.zh-CN.md)

# dsh-tui-pi

A fully-featured pi-style terminal UI for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) — a plugin suite that turns dsh into a pi-like coding-agent experience: /history look-back & fork-at-turn, guided preset switching, live subagent steering, model profiles, 20+ built-in themes (10 light + 10 dark) with user theme directory discovery, and a powerline footer.

**Requires dsh >= 0.2.2-rc.1** — this plugin targets the dsh RC/stable line only (CI and releases resolve the newest of the `latest`/`next` dist-tags at runtime). **The alpha line is no longer supported.** A startup guard logs a one-line warning and exits cleanly when the host is older than the floor (opt out with `DSH_TUI_SKIP_HOST_CHECK=1`). See [ADR 0002](docs/adr/0002-target-dsh-0.1.2-alpha.3-single-target.md) for the now-superseded alpha single-target decision. An experimental alpha compatibility branch exists at `feat/dsh-0.2.3-alpha.4` (dsh `0.2.3-alpha.4`); see [ADR 0005](docs/adr/0005-alpha-line-tracking-branch.md) — `main`'s rc floor is unchanged.

**Companion versions on first/upgrade onboarding** — bundled companions are pinned to their registry `dist-tags.latest` by default (with a cross-major guard, a post-install version check and automatic fallback to the declared range). Set `DSH_TUI_COMPANION_LATEST=0` (or `false`/`off`) to install the declared ranges instead. The switch is read in the launcher before the TUI config loads; a failed registry query never blocks startup.

https://github.com/user-attachments/assets/67a7c6ca-ff42-4005-b543-437ba61771bb

*A live recording of a session (MP4, 1.5× speed) — todos, running subagents, think/tool panels and the powerline footer in action.*

## ✨ Features

> Each item links to its own doc under [`docs/features/`](docs/features/) — one line here, the details (and demo videos) there.

- [**Footer — live session overview**](docs/features/footer.md) — provider/model, context pressure and the session cache-hit rate at a glance, always in view.
- [**Think & tool panels**](docs/features/think-tool-panels.md) — reasoning and tool activity stay out of the transcript, so the conversation reads clean.
- [**Subagents**](docs/features/subagents.md) — every running subagent gets a status line; watch its live transcript and decode speed (tok/s), steer it in place.
- [**Tool approvals**](docs/features/approval.md) — review the operation and allow it once or deny it; no automatic approval.
- [**Ask User Question**](docs/features/ask-user-question.md) — the model can pause and ask you structured questions, answered without leaving the TUI.
- [**Feishu integration**](docs/features/feishu-demo.md) — dsh-tui-pi on the desktop and Feishu/Lark on the phone driving (and answering for) the same dsh session.
- [**Dynamic context pruning (DCP)**](docs/features/dcp.md) — context stays within limits automatically, with zero LLM calls.
- [**Persistent context**](docs/features/persistent-context.md) — your ground rules ride along on every request, hot-applied with no restart.
- [**Model profiles & favorites**](docs/features/model-profiles.md) — profile switching lives in [dsh-profile-switch](https://github.com/fan56/dsh-profile-switch) now; this suite keeps the TUI read side (session seeding from the pin, live-selection bridge, scope-aware `/agents` edits) and the `/model` favorites that keep the picker small.
- [**Agent preset switching**](docs/features/preset-switch.md) — `/preset` between the agent presets the host's 0.1.7 registry declares (`standard`, `minimal`, …); a switch is confirmed and starts a NEW session on the preset (the current one stays resumable); what a preset really gates, and how to migrate a 0.1.5 directory preset (same-id bundle patch).
- [**Sessions & resume**](docs/features/sessions-resume.md) — sessions stay tidy automatically and resume in a few keystrokes; `/session` breaks out the session's decode speed and per-model usage; the host's kernel write lease keeps the log single-writer across processes.
- [**History browser**](docs/features/history.md) — `/history` opens a fixed two-pane look-back over the session: completed turns on the left, the selected turn's replies on the right; copy a prompt back to the editor, or cold-read any stored session without resuming it (read-only).
- [**Themes**](docs/features/themes.md) — 20 built-in palettes (10 light + 10 dark) plus user theme discovery (`~/.dsh/themes/`); hot-switchable, `auto` follows your terminal.
- [**Search, selection & images**](docs/features/search-selection-images.md) — two searches: `Ctrl+Shift+F` searches THIS session's transcript (pi-tui built-in) while `/search` (or `Ctrl+Alt+F`) full-text searches EVERY stored session — best-match snippet per hit, `Enter` opens it (`↳` subagent-child hits browse read-only); drag-select copies to the OS clipboard, attachments from web/Feishu render inline, LaTeX replies draw as Unicode math.
- [**Slash commands**](docs/features/slash-commands.md) — `/model`, `/resume`, `/btw`, `/plugins`, `/search`, … plus everything dsh-native.
- [**Plugin manager**](docs/features/plugins-manager.md) — `/plugins` toggles bundles on/off, uninstalls behind a confirm, installs a spec (npm name / git URL / path / tarball) after an inspect preview; every change reports `applied` / `takes effect at the next start` / `failed` inline.
- [**Settings browser & UI languages**](docs/features/settings-i18n.md) — `/settings` edits everything in place (alphabetical categories, per-provider model lists, a Subagent group); `/language` switches the UI language from any surface.
- [**Startup plugin tree**](docs/features/startup-tree.md) — every profile plugin with its installed npm version, printed at launch.

---

## Install and launch

```sh
npm i -g @aiwayds/dsh-tui-pi
dsh-tui-pi          # or the short form: dst
```

The package carries no install-time hook — the machine is set up on the first run of the launcher, which prints one progress line per step: it installs the `@deepseek-ai/dsh` host when missing (via npm, resolved as the newest of the `latest`/`next` dist-tags — the `latest` tag alone lags the rc line; if npm itself is not on PATH, it prints what to install and stops), installs pnpm, and creates the `tui` profile with this plugin and its bundled companions. The first run can take a few minutes — the host download is large. Host compatibility window: **0.2.2-rc.1 and newer** — a host at or above the floor is kept as-is; an older one is upgraded automatically. Whatever the first run cannot finish (e.g. an offline machine) completes automatically on a later launch. After a later `npm i -g` upgrade of this package, the profile's mounted copy is moved to the new version on the next launch — a profile that is newer than the global install (dev-upgraded ahead) is left untouched.

The manual steps do exactly what the onboarding runs, if you prefer them:

```sh
npm i -g @deepseek-ai/dsh
npm i -g pnpm
dsh plugin --profile tui add @aiwayds/dsh-tui-pi
dsh --profile tui          # launch
```

Never add `@deepseek-ai/*` packages to a profile by hand — the host provides them, and their npm `latest` tag is a 0.0.1 stub (a bare-name `pnpm add @deepseek-ai/dsh-llm` lands that stub next to the plugin and shadows the host's copy; the symptom is the loader's `does not provide an export named …` and the plugin not activating). The `dsh-tui-pi` launcher checks for exactly this before every boot and, when it finds a shadowing copy, stops with both paths, both versions and the removal commands instead of booting into the broken state.

Legacy `session_projcache` records (written before dsh 0.1.2-alpha.4) are migrated automatically at profile load — idempotent, with per-file backups, never blocking startup; the `dsh-tui-pi` launcher runs the same preflight.

Everything that used to need manual patching — the canvas background, the `@deepseek-ai` module closure, the compaction backend — now happens automatically. For a normal install, upgrading the global package upgrades the profile on the next launch (see above). `dev-upgrade` remains for dev machines that install the profile from a checked-out repo:

```sh
node scripts/dev-upgrade.mjs                  # latest
node scripts/dev-upgrade.mjs 1.0.5 --dry-run  # preview the plan first
```

---

## Uninstall

```sh
dsh plugin --profile <name> remove @aiwayds/dsh-tui-pi
```

The `dsh-tui-pi` bin shim is global and can stay; if you installed the package globally and want it gone too: `npm -g rm @aiwayds/dsh-tui-pi`.

The host cleans up the profile automatically: the `dsh.profile.bundles` entry is spliced and the whole patch layer goes away with the package — the stock `session-projection-cache` row re-enables, and the projcache wrapper, the `tool-ask-user` insert and its disable row all vanish.

User data stays on disk on purpose (deleting it is destructive; a reinstall reuses all of it): `~/.dsh/APPEND_SYSTEM.md`, `tui-command-usage.json`, `model-profiles.json`, `keybindings.json`, `~/.dsh/agents/` + `~/.dsh/skills/`, workspace `.dsh-profile` pins, the `dsh-tui` entry config in the profile patch (a pre-0.1.7 `settings.yaml` section lands there as `settings.yaml.imported`), and the session projection cache (incl. `.bak-preflight-*` migration backups). While the plugin runs, the retention janitor (default `maxCount: 300` / `maxAgeDays: 90`) deletes old session logs — uninstalling stops that, but already-deleted logs are gone. `scripts/install-font.mjs` mutates OS font/terminal state and has a documented backup; uninstall doesn't touch it.

---

## Companion plugins

**Default dependencies** — the ten plugins below ship with this package (installed into the profile's `node_modules`); activation still follows the profile's `bundles` list — list each one there to activate it.

- [@aiwayds/dsh-ask-router](https://www.npmjs.com/package/@aiwayds/dsh-ask-router) — fans every `ask_user_question` out to all answering surfaces (TUI panel, Feishu card); the first answer wins — list it in `bundles` before the UI bundles to activate.
- [@aiwayds/dsh-dcp](https://github.com/fan56/dsh-dcp) — the deterministic zero-LLM compaction backend.
- [@aiwayds/dsh-llm-proxy](https://github.com/fan56/dsh-llm-proxy) — SYSTEM proxy + per-host LLM outbound routing.
- [@aiwayds/dsh-llm-stats](https://github.com/fan56/dsh-llm-stats) — the `/llm-stats` usage ledger.
- [@aiwayds/dsh-mcp-adapter](https://github.com/fan56/dsh-mcp-adapter) — folds MCP tool schemas out of every prompt and adds the `/mcp` command ([demo](docs/features/mcp-adapter.md)).
- [@aiwayds/dsh-model-sync](https://github.com/fan56/dsh-model-sync) — syncs provider routes with the pi.dev model catalog.
- [@aiwayds/dsh-orchestrator](https://www.npmjs.com/package/@aiwayds/dsh-orchestrator) — multi-model Planner → Executor → Review workflow orchestration (`/orchestrator`). Its optional decision layer (`/orchestrator config` → Decision layer) is **off by default** — the master switch and all three call-site switches (classify/review/goal) default to off, so no decision calls are made until you explicitly enable them.
- [@aiwayds/dsh-profile-switch](https://github.com/fan56/dsh-profile-switch) — `/profile-switch` + `/profile-cfg`: named model profiles switched and configured through the host's ask-user flow, on the TUI and the web (the panels this suite used to carry). Add it to your profile's `bundles` to activate.
- [@aiwayds/dsh-subagent-registry](https://github.com/fan56/dsh-subagent-registry) — registers `~/.dsh/agents/*.md` as `use_agent` subagents.
- [@aiwayds/dsh-web-search-anysearch](https://github.com/fan56/dsh-web-search-anysearch) — the AnySearch web search provider.

**Recommended install** — [@aiwayds/dsh-topics-memory](https://github.com/fan56/dsh-topics-memory), OKF topic memory for dsh (zero-LLM hot-path injection + a local git-tracked bundle; formerly dsh-llmwiki-memory):

```sh
dsh plugin --profile tui add @aiwayds/dsh-topics-memory
```

**Optional** — [@aiwayds/dsh-feishu](https://github.com/fan56/dsh-feishu) — drives the same dsh session from Feishu/Lark on your phone ([demo](docs/features/feishu-demo.md)).

---

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Enter` | Send the prompt |
| `Esc` | **Double-press to stop everything** — the first press arms, the second opens a confirmation dialog naming what is running (main turn + subagent count); `Enter` there stops the main turn AND every running subagent, `Esc` keeps everything running. A popup open closes it instead. Works while only background subagents run. |
| `Ctrl+C` | Mid-task: first press stops (same everything-stop, no dialog), second quits; idle: clears editor / quits. Held-key auto-repeat never quits. |
| `Ctrl+D` | Quit (only when the editor is empty) |
| `Ctrl+L` | Open the model/think picker |
| `Ctrl+G` | Open the subagent picker (viewer `Enter` opens steer, `x ×2` stops that subagent while it runs / closes when settled) |
| `Ctrl+O` | Pending-message queue (s steer now · d remove) |
| `Ctrl+Shift+F` | Transcript search (pi-tui built-in): `Enter`/`Ctrl+G` next match, `Shift+Enter`/`Ctrl+Shift+G` previous, `Esc` close |
| `Ctrl+Alt+F` | Cross-session full-text search — same as `/search`: `Enter` opens the hit (resume; `↳` child rows open a read-only browse), `n` loads more, `q` starts a new query, `Esc` close. `/search` works everywhere; the chord arrives as the legacy `ESC+Ctrl+F` encoding on most terminals |
| `↑` / `↓` | Browse submitted-message history |

Remap any app key through `~/.dsh/keybindings.json` (a partial JSON map, live-applied) or interactively with `/hotkeys`.

---

## External subagents in the panel

Subagents dispatched outside this TUI — for example an `agy`/ACP process
launched by a dsh registry plugin — appear in the `Ctrl+G` panel as
`external · no transcript` rows. The panel reconciles them from the host's
subagent directory, so it can show their status and let you stop them. An
external member has **no local transcript**: its detail view is an empty state
with no transcript, no token/round stats and no steering (`Enter` is inert).
Press `x` twice on the row to stop it — external rows go through the host's
`subagents.interruptByUser(childId)` while local rows still use
`agent.cancel()` — with visible feedback: `local-cancelled`,
`external-accepted`, or `rejected` (the member may have already ended).

External rows do not count toward the panel's local `maxAgents` quota. They only
appear on a dsh host at `rc.5` or newer **and** when the provider dispatches with
`delivery: 'parent'` (as the agy provider in dsh-subagent-registry 0.24.0 does);
without both, the panel shows only local subagents. A run's outcome settles when
the host emits `subagent/end` (its `stopReason` becomes the outcome); a 30-second
expiry clears any row whose end event never arrived, so no ghost rows linger.

---

## Configuration

Everything lives in the plugin's `dsh-tui` entry config inside your profile's `cordis.patch.yml` (dsh 0.1.7 projects every volatile field of a plugin's declared Config schema into the settings surface) — but you rarely touch the file: **`/settings` browses and edits it in place** (searchable categories — Agent Presets / General / Models / Plugins / TUI — with live values, per-field descriptions, and an add-provider flow under Models). Language, theme, panel height, footer hints, icon set and `muteModelListing` hot-apply on change; the rest reads at the next launch.

Most knobs have sensible defaults and need no configuration. The few you might actually set:

```yaml
- id: dsh-tui         # the plugin's entry row in the profile patch
  config:
    language: zh-CN   # UI language — or just /language (asks on any surface; bundled: en, zh-CN, ja, ko)
    theme: auto       # auto / light / dark / any registered theme name — or /theme
    maxAgents: 4      # subagent concurrency, 0 = unlimited (also tunable in /agents → l)
```

`/agents → l` also mirrors the OFFICIAL dsh-subagent caps (`maxActiveSubagents`, default 8; `maxDepth`, default 1) as read-only rows — those belong to the `subagent` plugin entry and are edited in `/settings`, while the panel's own rows (maxAgents / maxRounds / maxRoundsGrace / the two fences) stay hot-editable here.

Upgrading from dsh 0.1.5? Your old `~/.dsh/settings.yaml` `dsh-tui:` section is imported into the profile automatically on the first 0.1.7 boot (the original file is kept next to it as `settings.yaml.imported`).

Adding a UI language is one JSON file in `~/.dsh/locales/` — a same-id file merges per key over the bundled one, a new id registers (details: [Settings browser & UI languages](docs/features/settings-i18n.md)). The session-store janitors (`retention` / `resume`) and ask-user timeouts (`askUser`) live in the same entry config with documented defaults.

The core writes a `model listing from … loaded N model(s)` success line to raw stderr every refresh cycle; in the alt-screen TUI that paints over the frame (it never goes through the notice bridge). `dsh-tui.muteModelListing` (boolean, default `true`) swallows exactly that one complete line — failure lines and all other stderr output pass through byte-for-byte. It hot-applies from `/settings` with no reload. To see the lines again without touching settings, set the escape hatch `DSH_TUI_MUTE_MODEL_LISTING=0` (also accepts `false`/`off`; unset means on); an explicit `muteModelListing` setting value takes precedence over the env var.

The plugin ships a bundled skill (`dsh-tui-pi-config`): ask the agent to "configure the TUI" and it collects your choices interactively and writes the section for you. **The full key table and the `DSH_TUI_*` env var list live in [skills/dsh-tui-pi-config/SKILL.md](skills/dsh-tui-pi-config/SKILL.md).**

---

## Development

```sh
pnpm check    # tsc --noEmit
pnpm build    # emit lib/
pnpm test     # unit tests, node --test against lib/ (pretest builds — the current baseline lives in AGENTS.md)
```

`pi-tui` runs pristine from npm — no patches, no fork. See [AGENTS.md](AGENTS.md) for the iron rules and quality gates.

---

## Documentation

- [docs/features/](docs/features/) — one doc per feature, with demo videos.
- [ARCHITECTURE.md](ARCHITECTURE.md) — full design: process model, layers, data flow.
- [CHANGELOG.md](CHANGELOG.md) — release history.
- [AGENTS.md](AGENTS.md) — working conventions and quality gates for contributors.
- [docs/](docs/) — design notes (steer/follow-up flow, showcase drafts, …).

---

## Compatibility note

Resuming, under a dsh 0.1.6 host, a session saved under dsh 0.1.5-rc.2 whose subagent completion notices carried reasoning content fails to serialize the first model request (upstream B-21 — host-side data issue, not a plugin defect). If `/resume` fails this way, start a new session instead.

---

## Credits

The [Ask User Question](docs/features/ask-user-question.md) interaction is inspired by [juicesharp/rpiv-ask-user-question](https://github.com/juicesharp/rpiv-ask-user-question) (adapted to this TUI's docked-panel and dsh `userQuestions` provider architecture; all code here is original).
