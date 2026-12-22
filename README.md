<div align="center">
  <img src="icon.svg" width="72" height="72" alt="dsh-tui-pi icon">
  <h1 align="center">@aiwayds/dsh-tui-pi</h1>
  <p><strong>A fully-featured pi-style terminal UI for DeepSeek Harness (dsh).</strong><br>Watch every subagent's transcript live, fork history at any turn, and switch presets, models and themes without leaving the keyboard.</p>
  <p>
    <a href="https://www.npmjs.com/package/@aiwayds/dsh-tui-pi"><img src="https://img.shields.io/npm/v/@aiwayds/dsh-tui-pi" alt="npm version"></a>
    <a href="https://github.com/fan56/dsh-tui-pi/actions/workflows/ci.yml"><img src="https://github.com/fan56/dsh-tui-pi/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
    <a href="https://github.com/fan56/dsh-tui-pi/blob/main/package.json"><img src="https://img.shields.io/badge/license-Apache--2.0-2f6f4f" alt="License: Apache-2.0"></a>
    <a href="https://github.com/fan56/dsh-tui-pi/stargazers"><img src="https://img.shields.io/github/stars/fan56/dsh-tui-pi" alt="GitHub stars"></a>
  </p>
  <p>English | <a href="README.zh-CN.md">简体中文</a></p>
</div>

<div align="center">
  <h3>Found it useful? <a href="https://github.com/fan56/dsh-tui-pi/stargazers">Give it a Star on GitHub</a>,<br>and follow the author on <a href="https://xhslink.cn/o/Qf1iWPJZiM">Xiaohongshu</a>.</h3>
</div>

## Highlights

- **Live subagent steering.** Every running subagent gets a status line: watch its transcript and decode speed (tok/s) while it works, steer it in place, or stop it with two presses of `x` — and `Esc` `Esc` stops the whole run.
- **History you can go back on.** `/history` opens a two-pane look-back over completed turns; copy any prompt back to the editor, or fork the session at a turn.
- **Guided preset switching.** `/preset` confirms before it moves and starts a fresh session on the new preset — the current one stays resumable.
- **Two searches, one keystroke apart.** `Ctrl+Shift+F` searches this session's transcript; `/search` full-text searches every stored session, with a best-match snippet per hit.
- **20 themes that switch hot.** 10 light + 10 dark built-in palettes, user themes discovered from `~/.dsh/themes/`, and `auto` to follow your terminal.
- **Questions answered where you are.** The model can pause and ask you structured questions right in the TUI; the bundled ask-router fans them out to Feishu, and the first answer wins.
- **A transcript that stays readable.** Reasoning and tool activity dock into side panels, LaTeX replies draw as Unicode math, and DCP keeps context within limits with zero LLM calls.
- **A toolbox that ships with it.** Ten companion plugins ride along — orchestrator, MCP adapter, LLM stats & proxy, model sync, web search and more — toggled in-TUI via `/plugins`.
- **Runs in your language.** The UI speaks English, 简体中文, 日本語 and 한국어; switch from any surface with `/language`.

## Demo

<video src="https://github.com/user-attachments/assets/67a7c6ca-ff42-4005-b543-437ba61771bb" controls muted loop playsinline></video>

[Watch the demo video](https://github.com/user-attachments/assets/67a7c6ca-ff42-4005-b543-437ba61771bb)

*A live session recording (MP4, 1.5× speed) — todos, running subagents, think/tool panels and the powerline footer in action.*

## Install

```bash
npm i -g @aiwayds/dsh-tui-pi
```

Then launch it (both names are the same binary):

```bash
dsh-tui-pi    # or the short form: dst
```

- **Node 24.22.3+ (24.x) or 26.13.1+ (26.x).**
- **The first launch sets the machine up** — it installs the dsh host and pnpm when missing and creates the `tui` profile with this plugin and its bundled companions, printing one progress line per step. It can take a few minutes (the host download is large); whatever the first run cannot finish completes automatically on a later launch.
- **Host floor `0.2.2-rc.1`** — this plugin targets the dsh RC/stable line only (the alpha line is not supported). An older host is upgraded automatically; below the floor the startup guard prints one warning and exits cleanly (`DSH_TUI_SKIP_HOST_CHECK=1` skips the check).
- **Uninstall** — `dsh plugin --profile <name> remove @aiwayds/dsh-tui-pi`; the host cleans up the profile automatically and your user data stays on disk. Remove the global launcher too with `npm -g rm @aiwayds/dsh-tui-pi`.

## First steps

Run `dsh-tui-pi`, then try:

| Type this | What happens |
|---|---|
| `/language` | Switch the UI language — English, 简体中文, 日本語, 한국어 |
| `/theme` | Pick from the 20 built-in palettes, or `auto` to follow the terminal |
| `/model` | Open the model / think picker (also `Ctrl+L`) |
| `/history` | Look back through completed turns; copy a prompt back or fork from a turn |
| `/settings` | Browse and edit every setting in place |

Keys worth knowing first: <kbd>Esc</kbd> <kbd>Esc</kbd> stops everything · <kbd>Ctrl+G</kbd> opens the subagent panel · <kbd>Ctrl+Shift+F</kbd> searches this session's transcript. Remap anything in `~/.dsh/keybindings.json` (live-applied) or interactively with `/hotkeys`.

## Session clean-up

Since 3.5.0 the automatic session clean-up is **off by default**. When enabled, it deletes whole session directories under `~/.dsh/sessions` that are older than `maxAgeDays` or ranked beyond the `maxCount` newest sessions. Deletion is physical and irreversible, and the scope is the entire `~/.dsh/sessions` tree — every profile's sessions, not just the one you launched.

Configure the `dsh-tui` entry in your profile's `cordis.patch.yml` (`~/.dsh/profiles/<name>/cordis.patch.yml`) or through `/settings` in the TUI.

Enable it:

```yaml
- id: dsh-tui
  config:
    retention:
      enabled: true
```

Tune it (setting any numeric key explicitly also turns clean-up on when `enabled` is omitted):

```yaml
- id: dsh-tui
  config:
    retention:
      enabled: true
      maxCount: 300
      maxAgeDays: 90
      minIdleHours: 72
```

Disable it (`enabled: false` wins over every other key; `maxCount: 0` also forces it off):

```yaml
- id: dsh-tui
  config:
    retention:
      enabled: false
```

| Key | Default | What it does |
|---|---|---|
| `retention.enabled` | `false` | Master switch; `true` turns the clean-up on, `false` turns it off |
| `retention.maxCount` | `300` | Keep at most this many sessions (`<= 0` disables the clean-up) |
| `retention.maxAgeDays` | `90` | Delete sessions untouched for more than this many days |
| `retention.minIdleHours` | `72` | Only apply the count rule to sessions idle at least this many hours |

The three numeric keys have environment-variable twins: `DSH_TUI_RETENTION_MAX_COUNT`, `DSH_TUI_RETENTION_MAX_AGE_DAYS` and `DSH_TUI_RETENTION_MIN_IDLE_HOURS` (explicit settings win over env). Setting any valid one also turns the clean-up on; there is no environment variable for `enabled`.

## Companion plugins

<details>
<summary>Ten plugins ship with the package — click to expand</summary>

Activation follows the profile's `bundles` list — list each one there.

- [@aiwayds/dsh-ask-router](https://www.npmjs.com/package/@aiwayds/dsh-ask-router) — fans every `ask_user_question` out to all answering surfaces (TUI panel, Feishu card); the first answer wins.
- [@aiwayds/dsh-dcp](https://github.com/fan56/dsh-dcp) — the deterministic zero-LLM compaction backend.
- [@aiwayds/dsh-llm-proxy](https://github.com/fan56/dsh-llm-proxy) — SYSTEM proxy + per-host LLM outbound routing.
- [@aiwayds/dsh-llm-stats](https://github.com/fan56/dsh-llm-stats) — the `/llm-stats` usage ledger.
- [@aiwayds/dsh-mcp-adapter](https://github.com/fan56/dsh-mcp-adapter) — folds MCP tool schemas out of every prompt and adds the `/mcp` command.
- [@aiwayds/dsh-model-sync](https://github.com/fan56/dsh-model-sync) — syncs provider routes with the pi.dev model catalog.
- [@aiwayds/dsh-orchestrator](https://www.npmjs.com/package/@aiwayds/dsh-orchestrator) — Planner → Executor → Review multi-model orchestration (`/orchestrator`); its optional decision layer is off by default.
- [@aiwayds/dsh-profile-switch](https://github.com/fan56/dsh-profile-switch) — named model profiles via `/profile-switch` and `/profile-cfg`.
- [@aiwayds/dsh-subagent-registry](https://github.com/fan56/dsh-subagent-registry) — registers `~/.dsh/agents/*.md` as `use_agent` subagents.
- [@aiwayds/dsh-web-search-anysearch](https://github.com/fan56/dsh-web-search-anysearch) — the AnySearch web search provider.

Also worth adding: [@aiwayds/dsh-topics-memory](https://github.com/fan56/dsh-topics-memory) (recommended) and [@aiwayds/dsh-feishu](https://github.com/fan56/dsh-feishu) (optional — drive the same session from your phone).

</details>

## More details

- [docs/features/](docs/features/) — one doc per feature, with demo videos.
- [skills/dsh-tui-pi-config/SKILL.md](skills/dsh-tui-pi-config/SKILL.md) — the full configuration key table and every `DSH_TUI_*` env var (or just ask the agent to "configure the TUI").
- [ARCHITECTURE.md](ARCHITECTURE.md) — process model, layers, data flow.
- [CHANGELOG.md](CHANGELOG.md) — release history.

---

<div align="center">
  <p><strong>If this TUI makes your dsh days better</strong></p>
  <p><a href="https://github.com/fan56/dsh-tui-pi/stargazers">Star it on GitHub</a> · <a href="https://xhslink.cn/o/Qf1iWPJZiM">Follow the author on Xiaohongshu</a></p>
  <p><sub>Apache-2.0 License · <a href="https://github.com/fan56/dsh-tui-pi">fan56/dsh-tui-pi</a></sub></p>
</div>
