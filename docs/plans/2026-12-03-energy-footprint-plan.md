# Engineering AI footprint: design and plan

Date: 2026-12-03. Status: proposal, to discuss with the author of PR #1 before any work starts.

This plan rewrites the design and plan of [PR #1](https://github.com/Pauooo/claude-code-energy-estimation/pull/1) (`docs/superpowers/specs/2026-12-03-otel-energy-pipeline-design.md` and `docs/superpowers/plans/2026-12-03-otel-energy-pipeline.md`). It keeps the PR's shared pipeline (OpenTelemetry Collector, Prometheus rules, Grafana, no custom service) and changes it where the decisions below differ. The section "Changes from PR #1" lists every difference.

## Goal

Know the electricity and emissions of Claude Code use across Ecosia engineering, without pointing at anyone, and see where it can go down. This is a proof of concept. It starts with one person and has to grow to every engineer, more AI tools, more estimation methods and more history without a rewrite. Growing to more people comes first.

## Decisions

1. **Who.** Starts with one engineer (the project owner), then a pilot team, then all engineering.
2. **Two views.** Each engineer sees their own footprint on their own machine. Everyone at Ecosia sees the shared totals in Grafana. Publishing outside Ecosia needs a separate review.
3. **No identity in shared storage.** The collector drops `user.email`, account ids and `session.id`. It replaces `user.id` with a salted SHA-256 hash, and the salt lives only in the collector's environment. The dashboard shows how many people contributed, never one line per person.
4. **Contributor counts per week, month and 90 days.** Exact counts over 90 days need a pseudonym that stays the same for 90 days, so the hash stays stable for as long as data is kept. Anyone holding both the stored data and the salt could link one person's usage over time. Nobody can do it from the dashboard. The README states this trade-off.
5. **No minimum group size.** Figures show for one contributor too. Every figure carries its contributor count so the reader knows how anonymous it is.
6. **Every method shown.** Each method's result appears side by side, with the range from lowest to highest as a summary. Watershed is the reference figure because it is the only method that covers embodied and training emissions and market-based grid factors.
7. **Reduction tracking.** Main trend is emissions per active engineer per week. The lever shown in the POC is the model mix (share of tokens on Opus, Sonnet, Haiku). Cache hit rate and subagent share come later; the data for them is already stored.
8. **Engineers not on Claude Code.** The number of engineers is a dashboard setting. The dashboard shows "X of N engineers used Claude Code".
9. **Other tools later.** Every stored series has a `tool` label, `claude-code` for now. Methods take token counts from any tool. Nothing is built for other tools yet.
10. **TypeScript.** All code is TypeScript on Node 24 or later, run directly with no build step, tested with `node --test`. The shared side is configuration (YAML, PromQL, Grafana JSON), so it has no code language. Python goes away once the TypeScript version gives the same numbers.
11. **Methods in TypeScript are the reference.** The Prometheus rules are a second copy of them. A parity test fails the build when the two disagree for the same token counts.
12. **Factor changes apply from the change onward.** Raw token counters are kept, so re-estimating history can be added later as a separate job.
13. **Shared data is kept 13 months**, so a month can be compared with the same month a year earlier. Longer history means moving to Mimir or Grafana Cloud with the same rules.
14. **Team label.** Engineers set `team=<name>` in their telemetry settings. Grafana filters by team and shows the contributor count with it.
15. **Local history beyond 30 days.** Claude Code deletes transcripts after 30 days by default (`cleanupPeriodDays`). The local command keeps its own SQLite store (Node's built-in `node:sqlite`), an optional Stop hook fills it, and the README suggests raising `cleanupPeriodDays`.
16. **No backfill into the shared side.** Shared data starts the day each engineer turns telemetry on. Past usage stays in the local view.

## Changes from PR #1

| PR #1 | This plan | Why |
|---|---|---|
| Stores raw `user.id` as the `user` label | Stores a salted hash of `user.id` | No identity in shared storage, while keeping exact distinct counts |
| Dashboard breaks down by user, with a `user` variable | No per-user panel or variable. Contributor counts per week, month, 90 days | "Without pointing at anyone" |
| No contributor count | Contributor count next to every figure, and emissions per active engineer | Shows how anonymous a figure is; tracks reduction while adoption grows |
| Labels `user, team, model, token_type` | Adds `tool` (`claude-code`) and `source` (`query_source`: `main`, `subagent`, ...) | Other tools in V2; subagent share later |
| Prometheus retention 1 year | 13 months (`395d`) | Same-month-last-year comparison |
| Tools and tests in Python standard library | TypeScript, `node --test` | The owner maintains it in TypeScript |
| Parity test reads `methods/*.py` | Parity test reads the TypeScript methods package | TypeScript methods are the reference |
| Python tool stays unchanged for past sessions | Rewritten in TypeScript as the local command, then Python deleted | One language |
| No "engineers not on Claude Code" | Dashboard setting `engineers`, panel "X of N used Claude Code" | Adoption context |

Everything else from PR #1 stays: the `grafana/otel-lgtm` image, the collector turning `api_request` events into counters, increments and estimates computed by recording rules, factors in their own rules file with a source comment on each line, the review focus list, the 1% accuracy target, and the go/no-go gate on Task 1.

## Architecture

```
Engineer's machine                         Shared (laptop first, then a shared host)

~/.claude/projects/*.jsonl                 Claude Code --OTLP logs--> Collector
        |                                                               | drop email, account ids, session id
        v                                                               | user = sha256(salt + user.id)
local/ (TypeScript) --> local SQLite                                    v
        |                                              token counters (user hash, team, tool, source, model, token_type)
        v                                                               v
terminal summary, HTML report                           Prometheus rules (formulas + factors.rules.yml)
        ^                                                               v
        +---------- methods/ (TypeScript, reference) <--parity test--> Grafana dashboard
```

## Repository layout

| Path | Role |
|---|---|
| `methods/` | Estimation methods in TypeScript: `tokens.ts`, `couch.ts`, `claudecarbon.ts`, `watershed.ts`, `index.ts` |
| `local/` | Personal command: transcript import, SQLite store, summary, HTML report, hook entry point |
| `pipeline/` | Shared side, configuration only: `compose.yaml`, `collector.yaml`, `prometheus.yaml`, `rules/`, `grafana/`, `claude-settings.example.json`, `README.md` |
| `tools/` | TypeScript check tools: `promtool.ts`, `send-events.ts`, `e2e.ts`, `parity.ts`, `reconcile.ts` |
| `tests/` | `node --test` tests |

## Constraints

- No custom service in the shared pipeline: configuration, rules and dashboards only.
- Rules are plain Prometheus rules that Mimir also accepts.
- Stored labels on token series: `user` (hash), `team`, `tool`, `source`, `model`, `token_type` (`input`, `output`, `cache_write`, `cache_read`), and `collector_run` on raw series only. No session or request ids.
- `user.email`, `user.account_uuid`, `user.account_id`, raw `user.id` and `session.id` never reach storage. Events are not stored. Prompt and content logging stay off.
- The salt comes from `pipeline/.env` (git-ignored). Losing it breaks contributor counts across the change; rotating it does too, for 90 days.
- Raw token counters are exact to the token. Token and estimate totals over a day or longer are within 1%.
- Days are UTC. Published ports bind to `127.0.0.1`.
- Do not edit `~/.claude/settings.json`. Pass telemetry variables on the command line or document them.
- Local data never leaves the machine.

## Tasks

Tasks 1 and 2 are independent and can run in parallel. Task 1 decides whether the shared side works at all, so a failure there stops Tasks 4 and 5.

### Task 1: Go/no-go prototype for the shared side

PR #1's Task 1, with these changes.

- Collector `transform`: set `user` to `SHA256(Concat(["${env:USER_SALT}", attributes["user.id"]], ""))`, or `unknown` when `user.id` is missing. Set `tool` to `claude-code`, `source` from `query_source` (default `unknown`), `team` from the log or resource attribute (default `unknown`). Delete every other attribute.
- Raw series and `ai_tokens_*` series carry `user, team, tool, source, model` (plus `token_type` and `collector_run` as in PR #1).
- Prometheus retention `--storage.tsdb.retention.time=395d`.
- `tools/send-events.ts` and `tools/e2e.ts` in TypeScript, same behaviour as PR #1's Python versions.
- E2E adds two assertions: the raw `user.id` sent in the fake events appears in no series, and the `user` label equals the expected hash for a known test salt.
- `query_source` differs between signals. On 2026-12-03, one `claude -p` request had `query_source="sdk"` on the `api_request` event and `"main"` on the `claude_code.token.usage` metric. `sdk` is not in the documented values. The transform maps `sdk` to `main`, and the real-event check (PR #1 Task 1 Step 8) also runs one interactive session to see which value it sends. The check spends a few tokens, so ask first.
- Gate as in PR #1. If exact counters cannot be reached with configuration alone, try the `claude_code.token.usage` metric. If neither works, stop and revisit the design.

### Task 2: Methods in TypeScript

- Port `methods/tokens.py`, `couch.py`, `claudecarbon.py`, `watershed.py` and `emissions.run_methods` to `methods/*.ts`, keeping every factor, its source comment, the ClaudeCarbon family fallback to `sonnet` and both Watershed cache treatments.
- Test with `node --test`: for a fixed set of token counts (reuse PR #1's Task 2 counts, including `mystery-model`), every method and quantity matches `python3 emissions.py` output to 1e-9.
- Keep the Python files until Task 3 is done.

### Task 3: Local command

- `local/` imports transcripts into a SQLite store with `node:sqlite`, with the same rules as `usage_store.py`: one row per request id, synthetic requests skipped, safe to re-run.
- Commands: `import` (backfill from `~/.claude/projects/`), `hook` (Stop, SubagentStop, SessionEnd entry point, never reports errors to Claude Code), `summary` (tokens per day and model), `report` (estimates per method plus the range, with `--by day|model`, `--from`, `--to`, `--cache`, `--grid`, `--grid-market`), `html` (one self-contained page: tokens per week, emissions per method, model mix).
- Parity check: on the existing `token-usage.db` and the same transcripts, `report --by day` matches `python3 emissions.py --by day --csv` for every row.
- README: setup, hook registration, the 30-day transcript deletion and `cleanupPeriodDays`.
- Then delete `usage_store.py`, `token_tracker.py`, `emissions.py`, `methods/*.py`, `plots/` and the Python tests, and update `README.md`, `GLOSSARY.md` and `METHODS_COMPARISON.md`.

### Task 4: All methods as rules, with the parity test

PR #1's Task 2, with `tools/parity.ts` reading the TypeScript methods instead of `methods/*.py`. Formulas group by `user, team, tool, source, model`. The factor completeness tests (missing factor, unparseable rule, duplicate series) move to `node --test`. The factor-change e2e check stays.

### Task 5: Dashboard

PR #1's Task 3, with these changes.

- Variables: `method`, `cache`, `team`, `model`, and a constant `engineers` (number of engineers in scope). No `user` variable.
- Contributors: `count(count by (user) (sum_over_time(ai_tokens_increment{team=~"$team"}[<window>]) > 0))` for 7d, 30d and 90d, plus contributors over the selected range. Every stat panel shows its contributor count.
- Panels: totals for the range per method side by side, with the range from lowest to highest; emissions per active engineer per week; tokens by type per day; kWh and kgCO2e per day; model mix over time; "X of N engineers used Claude Code"; breakdown by team and model (no breakdown by user); models using the ClaudeCarbon fallback; factors in use.
- E2E dashboard check as in PR #1, plus: no panel query groups by `user`.

### Task 6: Setup docs and reconciliation

PR #1's Task 4, with `tools/reconcile.ts` comparing pipeline totals to the local SQLite store from Task 3. `pipeline/README.md` adds: the salt (how to create it, keep it, why rotating breaks 90-day counts), what the hash protects and what it does not, the `team` setting, and the 13-month retention.

## Acceptance

1. `node --test` passes, including method parity with the Prometheus rules.
2. Before Python is deleted, the TypeScript methods and local command match the Python results on the existing data.
3. For a real session, pipeline token totals per model and type are exact for raw counters and within 1% over a day, each difference explained (telemetry includes auxiliary requests that transcripts lack).
4. No email, account id, raw `user.id` or session id appears in Prometheus.
5. The dashboard shows no figure per person and shows a contributor count with every figure.
6. Changing one factor and reloading changes new estimates only.

## Open points

- Resolved on 2026-12-03: telemetry works on a Claude Team subscription, with no admin rights and no managed settings. One `claude -p` call to a local OTLP/HTTP JSON receiver (Claude Code 2.1.335) gave `api_request` events and `claude_code.token.usage` data points whose token counts matched Claude Code's own `modelUsage` exactly. Every record also carried `organization.id` and undocumented attributes (`anthropic.plan`, `anthropic.seat_type`, `anthropic.provider`, `anthropic.custom_base_url`, `terminal.type`); the collector deletes them with every other attribute it does not keep.
- Rolling out to many engineers at once uses managed settings, which needs a Claude Team admin. Until then, each engineer pastes the `env` block from `pipeline/claude-settings.example.json`.
- Re-estimating history after a factor change is not built.
- Phase 2 hosting (where the shared collector, Prometheus and Grafana run inside Ecosia, with authentication and TLS) is not decided.
