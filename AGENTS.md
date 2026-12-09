# AI Agent Entrypoint

This repository's single source of truth for AI agents is [`AI_PROJECT_HANDBOOK.md`](./AI_PROJECT_HANDBOOK.md). **Read §0 of `AI_PROJECT_HANDBOOK.md` before doing anything.**

> **⚠️ Docs may be outdated — verify before relying on them.** Everything in this file, the handbook, and every other doc in this repo was written by previous AI sessions and may be stale, incomplete, or wrong. Treat it as a map, not the truth: double-check any claim against the actual code, config, git history, or live system before acting on it. If you find a mismatch, trust the code and fix the doc.

## Hard Invariants (Never Violate)
- **$0/month budget:** Free feeds + Gemini API Free Tier only; never add paid APIs or cloud databases.
- **Zero fake data:** Never synthesize OHLCV bars, quotes, news, analyst targets, or trades; fall back only to real cached SQLite data (`provenance: 'cached'`) or `unavailable` / `—`.
- **Local SQLite auth & access gate:** One SQLite WAL file (`./data/meridian.db`) with username-only waitlist accounts, env-configured `ADMIN_USERNAME`/`ADMIN_SECRET`, DB-backed `HttpOnly` sessions, and remote-only `SERVER_ACCESS_TOKEN` gate for Tailscale Funnel; no regular-user passwords, JWTs, Postgres, Redis, or Docker Compose.
- **Two-Layer Pill UI (`DESIGN.md`):** Content layer (`[data-layer="content"]`) is 100% opaque Flat 2D with zero `backdrop-filter`; `.control-toolbar-surface` uses subtle blur strictly on navigation docks with opaque fallbacks (`reduced-transparency`/`high-contrast`/`forced-colors`); `motion/react` (`LazyMotion` + `domDrag`) is permitted strictly for pointer-driven pill gestures and route transitions (zero custom rAF physics/droplets).
- **`labserver` coexistence & secrets:** Port `4100` only (never touch `53/80/443/4422`), `MemoryMax=350M`, `CPUQuota=40%`, `Nice=10`; never commit secrets.

## Workflow & Rules
- Follow **Know → Verify → Research → Build** (`AI_PROJECT_HANDBOOK.md` §0.3): verify real source files in the repo, and research current official docs/best practices online before adding/upgrading deps, touching external APIs, or building new features.
- **Definition of Done:** `npm run build -w @meridian/shared` → `npm run typecheck` → `npm run build` → `npm run lint:ui` → `npm run lint:arch` → `npm run test` → `npm run smoke` → `npm run test:e2e` (all green).
- **On every change:** Update affected sections + Section 15 (Living Change Log) of `AI_PROJECT_HANDBOOK.md`.
- **Release notes & mandatory updates:** Conventional Commits auto-generate in-app & GitHub release notes via `scripts/auto-version.mjs` (`packages/shared/data/releases.json`); `BREAKING CHANGE`, `!:`, `[force-update]`, or major bumps trigger a mandatory client update lock.
- **Never commit/push without explicit user approval:** Pushing to `master` auto-versions and deploys live to `labserver`.

## When to Update This File (AI decides — the owner won't tell you)
Keep this file short and stable. After finishing any task, check the list below. **If any trigger applies, update this file in the same change** and note it in the handbook's §15 change log. If none apply, leave it alone and update only the handbook.

**Update `AGENTS.md` ONLY when one of these changes:**
1. A hard invariant is added, removed, or changed (budget, data policy, auth/storage model, UI style rule, server ports/resource caps, secrets policy).
2. The Definition of Done command chain changes (scripts renamed, steps added or removed).
3. The commit/push/deploy policy changes (e.g., branch name, deploy trigger, approval rules).
4. The handbook is renamed, moved, split, or its section numbers referenced here change (e.g., §0.3, §15).
5. A new mandatory AI workflow rule is adopted that every session must follow.
6. Something written here is found to be wrong.

**Do NOT update `AGENTS.md` for:** bug fixes, new features/pages/routes/tables, refactors, dependency bumps, version bumps, UI tweaks, test changes, or server/ops details. Those belong in `AI_PROJECT_HANDBOOK.md`.

**Rules when editing:** stay under ~40 lines; one line per rule; no architecture details, counts, versions, or file inventories (they go stale); never add secrets.
