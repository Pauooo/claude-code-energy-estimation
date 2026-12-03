# claude-code-energy-estimation

Estimates the electricity and greenhouse gas emissions of Claude Code use with three published methods (see `METHODS_COMPARISON.md`). There are two views:

- **Your own footprint**, computed on your machine from Claude Code's transcripts. Nothing leaves the machine.
- **The team's footprint**, in a shared Grafana dashboard fed by Claude Code's telemetry. It shows totals and how many people contributed, never one person. See `pipeline/README.md`.

Both use the same methods in `methods/`.

Source: [The real energy use of agentic AI](https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai). Design: `docs/plans/2026-12-03-energy-footprint-plan.md`.

## Requirements

- Node 24 or later. It runs the TypeScript files directly, so running needs nothing installed.
- To edit the code, run `npm install` once: it installs TypeScript and the Node types your editor needs. `npm run typecheck` checks types.
- For the shared pipeline only: Docker with Compose.

## Your own footprint

**1. Register the hook** in `~/.claude/settings.json`, using the absolute path of this folder (merge into an existing `hooks` section if there is one):

```json
{
  "hooks": {
    "Stop":         [{ "hooks": [{ "type": "command", "command": "node /path/to/claude-code-energy-estimation/local/cli.ts hook" }] }],
    "SubagentStop": [{ "hooks": [{ "type": "command", "command": "node /path/to/claude-code-energy-estimation/local/cli.ts hook" }] }],
    "SessionEnd":   [{ "hooks": [{ "type": "command", "command": "node /path/to/claude-code-energy-estimation/local/cli.ts hook" }] }]
  }
}
```

The hook is optional but recommended. Claude Code deletes transcripts after 30 days by default, and the hook copies each session's usage into `token-usage.db` before that happens. To keep transcripts longer, set `"cleanupPeriodDays"` in the same file, for example to `365`.

**2. Import past sessions** from `~/.claude/projects/`. You can run it again safely: a request is never counted twice.

```sh
node local/cli.ts import
```

**3. Look at the results.** Run every command from the project folder.

```sh
node local/cli.ts summary                     # tokens per day and model
node local/cli.ts report                      # electricity and emissions per method, with the range
node local/cli.ts report --by day --csv out.csv
node local/cli.ts html                        # footprint.html: totals and weekly charts
```

Options for `report` and `html` (`--help` lists them all):

```sh
--by total | day | model                      # report only
--from 2026-11-01 --to 2026-11-30
--cache full                                  # Watershed: no discount for cached tokens
--grid 282 --grid-market 141                  # Watershed: your grid factors, gCO2e/kWh
```

Usage is stored in `token-usage.db` at the project root, or in the file named by `CLAUDE_TOKEN_DB`. The hook never reports errors to Claude Code, so check `summary` now and then to confirm today is recorded.

## Methods

| Method | Electricity | Operational CO2e | Embodied, training |
|---|---|---|---|
| `couch` (Simon Couch blog) | yes | no | no |
| `claudecarbon` (ClaudeCarbon) | yes | location-based, 384 g/kWh | no |
| `watershed-hyperscaler`, `-unknown`, `-simplified` (Watershed white paper) | yes | location- and market-based, 341 g/kWh by default | yes |

Every report shows each method and the range from lowest to highest. Watershed is the reference figure: it is the only method that covers embodied and training emissions and market-based grid factors.

Each method is one file in `methods/` with its source, factors and formula at the top. These TypeScript files are the reference. The shared pipeline has a copy in `pipeline/rules/`, and `node tools/parity.ts` fails if the two disagree. To add a method, create `methods/<name>.ts` exporting `estimates(countsByModel, opts)`, add it to `MODULES` in `methods/index.ts`, then add its factors and formulas to the rules.

## Files

| Path | Role |
|---|---|
| `methods/` | Estimation methods; `tokens.ts` defines the token types |
| `local/` | Your own footprint: `cli.ts` (commands), `store.ts` (usage store), `transcripts.ts`, `report.ts`, `html.ts` |
| `pipeline/` | Shared pipeline: collector, Prometheus rules, Grafana dashboard. Configuration only |
| `tools/` | Checks and generators for the pipeline: `parity.ts`, `e2e.ts`, `promtool.ts`, `send-events.ts`, `reconcile.ts`, `dashboard.ts` |
| `tests/` | Tests: `npm test` |
| `GLOSSARY.md` | Domain terms |
| `METHODS_COMPARISON.md` | The three methods compared |

`token-usage.db`, `*.csv`, `footprint.html` and `pipeline/.env` hold your own data or secrets and are git-ignored.

## Token types

- **input**: new prompt tokens
- **output**: tokens Claude wrote
- **cache write** (`cache_creation_input_tokens`): prompt tokens written to the cache
- **cache read** (`cache_read_input_tokens`): prompt tokens reused from the cache. They are by far the largest share, so how a method weights them moves the result most.

## Notes

- Days are UTC.
- Estimates rest on public figures, not measurements. Use them to compare days, models and methods.
