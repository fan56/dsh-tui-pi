# Sessions and resume

`/resume` restores any recent session in a few keystrokes (ordered by last update), `/new` starts fresh, `/export` writes the session log as JSONL (`~/Downloads/dsh-session-<id>.jsonl`). The resume picker shows only the working set (`dsh-tui.resume.*`, defaults 90 days / 1 KB) — this only hides rows, it never deletes anything.

A startup clean-up (`dsh-tui.retention.*`) can prune old session logs so the store never grows without bound. **Since 3.5.0 it is OFF by default**: nothing is deleted until you opt in. When enabled it removes whole session directories under `~/.dsh/sessions` (all profiles, not just the one you launched) that are older than `maxAgeDays` (default 90) or beyond the `maxCount` (default 300) newest sessions — deletion is physical and irreversible.

Enable it in the `dsh-tui` entry of your profile's `cordis.patch.yml`:

```yaml
- id: dsh-tui
  config:
    retention:
      enabled: true
```

Add `maxCount`, `maxAgeDays` or `minIdleHours` (default 300 / 90 / 72) to tune it; setting any of them explicitly also turns the clean-up on when `enabled` is omitted. `enabled: false` (or `maxCount: 0`) turns it off. The same numeric keys can be set through `DSH_TUI_RETENTION_MAX_COUNT` / `_MAX_AGE_DAYS` / `_MIN_IDLE_HOURS`; there is no environment variable for `enabled`.

## Session stats: speed and models used

`/session` carries a decode-speed row and a per-model breakdown alongside the token totals:

- **speed** — the session-wide decode rate in `tok/s`: summed output tokens over summed first-token → settlement wall time (time-to-first-token and tool time stay out), so it reads as the model's actual generation speed;
- **models** — every route the session actually billed, with request count, output tokens and per-model rate (`deepseek-v4-flash 2×12.3k 86t/s · hy3 1×500`). This is the real traffic from the log's route snapshots, which can differ from the current selection the `model` row shows after a mid-session `/model` switch — and it rebuilds from replayed events, so it survives resume.

The two token-count pairs share rows (`tok in/out`, `cache r/w`) to keep the panel within its small-terminal budget.

*Cross-process safety — a second process is refused while the session is live, and falls back to a read-only watch that mirrors the owner's turn in real time:*

https://github.com/user-attachments/assets/c73b5c44-831c-40d1-ac74-99ceee05c98c

---

[← Back to README](../../README.md)
