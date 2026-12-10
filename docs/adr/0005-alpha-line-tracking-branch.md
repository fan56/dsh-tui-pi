# 0005 — Alpha-line tracking branch beside an rc-only README

Status: accepted (2026-12-10). Scope: the `feat/dsh-0.2.3-alpha.4` branch only.

## Context

README (EN + zh-CN) declares that the dsh alpha line is unsupported, and
`HOST_FLOOR` / peer floors / CI and release workflows on `main` target the
rc/stable line. Upstream nevertheless ships a rolling `alpha` dist-tag
(`dsh@0.2.3-alpha.4`, cordis `4.2.0-alpha.3`, schemastery `3.20.0-alpha.3`)
and this plugin must be ready when that line promotes to stable.

## Decision

Track alpha compatibility on a dedicated branch `feat/dsh-0.2.3-alpha.4`
with its own additive CI channel (`.github/workflows/ci-alpha.yml`); never
merge it into `main` while the README declares alpha unsupported.

## Invariants

1. `main`'s `HOST_FLOOR`, peer floors and README version statement do not
   change; the alpha line stays opt-in via this branch.
2. `ci.yml` and `release.yml` (rc line) are not modified by alpha work.
3. Source changes stay additive — the rc paths are not deleted; the root
   accessor and event-map augmentation work on both cordis lines.
4. No version bump / tag / npm publish from the alpha branch.

## Consequences

Positive: alpha drift is caught by a red alpha-only channel without disturbing
rc users. Cost: the branch must be rebased onto new `main` releases manually;
its smoke proof depends on the rolling `alpha` dist-tag being installable.
