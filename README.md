# claude-code-energy-estimation

Estimates the electricity and greenhouse gas emissions of Claude Code and GitHub Copilot use with three published methods (see `METHODS_COMPARISON.md`). There are two views:

- **Your own footprint**, computed on your machine from the session files of Claude Code and GitHub Copilot. Nothing leaves the machine.
- **The team's footprint**, in a shared Grafana dashboard fed by Claude Code's telemetry. It covers Claude Code only, not Copilot. It shows totals and how many people contributed, never one person. See `pipeline/README.md`.

Both use the same methods in `methods/`.

Source: [The real energy use of agentic AI](https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai).

## Get started: your own footprint

You need Node 24 or later. There is nothing else to install. If you use both tools, follow the Claude Code steps: `html` reads Copilot too.

### Claude Code

```sh
git clone https://github.com/Pauooo/claude-code-energy-estimation.git
cd claude-code-energy-estimation
node local/cli.ts install     # once: records every new session, imports past ones
node local/cli.ts html        # any time: writes footprint.html, open it in a browser
```

From then on every Claude Code session is recorded on your machine when it ends. See [How Claude Code recording works](#how-claude-code-recording-works).

### GitHub Copilot (experimental)

```sh
git clone https://github.com/Pauooo/claude-code-energy-estimation.git
cd claude-code-energy-estimation
node local/cli.ts html        # any time: writes footprint.html, open it in a browser
```

You do not run `install` or change any Copilot setting. `summary`, `report` and `html` read new Copilot sessions each time you run them, and keep what they read. If you delete a session in Copilot before that, its usage is lost.

The tool reads `~/.copilot`, or the folder in `COPILOT_HOME` if you set it. Copilot CLI and Copilot in VS Code are both experimental until their figures are checked against real data. See [What is covered for Copilot](#what-is-covered-for-copilot).

## How Claude Code recording works

- Keep the folder where it is: the hook runs from it. If you move it, run `install` again.
- Claude Code deletes transcripts after 30 days by default. The hook copies each session's usage before that, so your history keeps growing. Past sessions older than 30 days are already gone, unless you set `"cleanupPeriodDays"` higher in `~/.claude/settings.json`.
- The hook never shows errors in Claude Code. Run `node local/cli.ts summary` now and then to check that recent days are there.
- To stop: `node local/cli.ts uninstall`. Your recorded usage stays in `token-usage.db`; delete it if you want.

`install` adds the hook for the Stop, SubagentStop and SessionEnd events to `~/.claude/settings.json` and keeps your other settings. The previous file is saved as `settings.json.bak`.

## What is covered for Copilot

Covered: Copilot CLI sessions and VS Code agent sessions stored in `~/.copilot`.

Some older sessions have only a total per model, written when the session ended. They are included, with these limits:

- The whole session counts on the day it ended, even if it lasted several days.
- If Copilot left cache writes out of the total, they count as ordinary input. Watershed electricity does not change. Couch and ClaudeCarbon come out slightly low.
- If you fork such a session, its total may be counted twice: once for the session and once inside its fork.

Not covered:

- VS Code chats from its older chat engine. VS Code did not record their full token use. `report` and `html` say how many there are.
- Sessions with no token data. `report` and `html` count these too.
- Copilot in JetBrains IDEs, inline completions and the Copilot cloud agent.

## Your own footprint in more detail

Run every command from the project folder.

```sh
node local/cli.ts summary                     # tokens per day and model
node local/cli.ts report                      # electricity and emissions per method, with the range
node local/cli.ts report --by day --csv out.csv
node local/cli.ts report --tool copilot-cli   # one tool only
node local/cli.ts html                        # footprint.html: totals and daily charts (--per week for weekly)
```

Options for `report` and `html` (`--help` lists them all). `summary` also takes `--tool`, `--from` and `--to`.

```sh
--tool claude-code|copilot-cli|copilot-vscode  # one tool only; by default all are added up
--by total | day | model | tool                # report only
--per day | week                              # html only: one bar per day (default) or per week
--from 2026-11-01 --to 2026-11-30
--cache full                                  # Watershed electricity: cached tokens count as normal input (naive; the paper says to discount them)
--grid 282 --grid-market 141                  # Watershed: your grid factors, gCO2e/kWh
```

When your usage comes from more than one tool, `report` and `html` add a table by tool. It gives each tool's tokens, and its electricity and emissions from the lowest to the highest method. `report --by tool` gives the full table of methods for each tool.

Usage is stored in `token-usage.db` at the project root, or in the file named by `TOKEN_USAGE_DB`. The older name `CLAUDE_TOKEN_DB` still works when `TOKEN_USAGE_DB` is not set.

### Do not go back to an older version

The version that added Copilot changes `token-usage.db` the first time it opens it. After that, an older checkout can no longer record into the file, and its hook fails without showing an error. To recover, return to the new version and run `node local/cli.ts import`. This brings back the sessions whose transcripts still exist.

## Methods

| Method | Electricity | Operational CO2e | Embodied, training |
|---|---|---|---|
| `couch` (Simon Couch blog) | yes | no | no |
| `claudecarbon` (ClaudeCarbon) | yes | location-based, 384 g/kWh | no |
| `watershed-hyperscaler`, `-unknown`, `-simplified` (Watershed white paper) | yes | location- and market-based, 341 g/kWh by default | yes |

Every report shows each method and two ranges from lowest to highest. The first compares the methods as they are. The second is the one to read as the uncertainty: it recomputes every method with a cache read counted as 0.01 to 0.25 of an input token. No provider has published the real value, and all the methods here assume 0.1. The HTML report also shows each method at 0.01, 0.1 and 0.25, and draws the second range as vertical bars on the average line. The Grafana dashboard does not show it yet.

The Watershed paper gives no weight for cached tokens. This project counts a cache read as 0.1 of an input token, as Couch and ClaudeCarbon do, and a cache write as 1 input token, because writing to the cache is ordinary prompt processing. Couch and ClaudeCarbon keep the 1.25 they publish, which is Anthropic's price ratio. See `docs/research/STATE_OF_THE_ART.md`, sections 4.2 and 9.

ClaudeCarbon has factors only for Claude Haiku, Sonnet and Opus. This project assigns every other model to one of the three by the size in its name. That is this project's assumption, described in `METHODS_COMPARISON.md`, section C. Each report lists the models concerned.

Watershed is the reference figure: it is the only method that covers embodied and training emissions and market-based grid factors.

Each method is one file in `methods/` with its source, factors and formula at the top. These TypeScript files are the reference. The shared pipeline has a copy in `pipeline/rules/`, and `node tools/parity.ts` fails if the two disagree. To add a method, create `methods/<name>.ts` exporting `estimates(countsByModel, opts)`, add it to `MODULES` in `methods/index.ts`, then add its factors and formulas to the rules.

## Putting the numbers in perspective

A kWh or a kgCO2e is hard to picture, so the Grafana dashboard and the local HTML report (`footprint.html`) compare your estimates with everyday European values. These comparisons only give a sense of scale and are not part of any method.

| What you see | Value used | Source |
|---|---|---|
| Dashed line on "Electricity per day": one fridge-freezer | 0.50 kWh per day (181 kWh per year, the average sold in the EU in 2020) | [European Commission](https://energy-efficient-products.ec.europa.eu/ecodesign-and-energy-label/product-list/fridges-and-freezers_en) |
| Total electricity, also shown as km driven in an electric car | 19.7 kWh per 100 km (average of the electric cars ADAC tested in 2023) | [ADAC, via Vision Mobility](https://vision-mobility.de/en/news/adac-analysis-range-of-electric-cars-increases-to-nearly-400-kilometers-304745.html) |
| Dashed line on "Emissions per day": Paris to Strasbourg by TGV | 1.4 kgCO2e for one passenger over 451 km | [SNCF Voyageurs, InfoGES methodology 2026](https://www.groupe-sncf.com/medias-publics/2024-04/methodologie-generale-infoges.pdf) |
| Total emissions, also shown as km travelled by TGV | 3.2 gCO2e per passenger-km | Same SNCF document |

The SNCF figures include building and maintaining the trains, like the Watershed estimates include embodied and training emissions.

Here is an example for one person who uses 3 kWh and 1 kgCO2e in a day:

- 3 kWh is about 6 fridge-freezers for a day, or about 15 km in an electric car (3 ÷ 0.197).
- 1 kgCO2e is about 0.7 of a Paris to Strasbourg trip, or about 310 km by TGV (1000 ÷ 3.2).

Keep two things in mind when you read them:

- The dashboard bars add up everyone in the selected team. Each dashed line is one fridge or one trip, not one per person.
- The TGV runs on French electricity, about 52 gCO2e per kWh in 2025 according to SNCF. The estimates use 341 or 384 g/kWh, so the same emissions take you a long way by TGV.

In the HTML report, the totals in km are under "In everyday terms", and each reference is a purple dashed line over a shaded band. A sentence above each chart compares your days with the reference, for example "On average a day here used 6.2 times that". By week, the fridge line covers 7 days.

To change a value, edit `methods/comparisons.ts`, then run `node tools/dashboard.ts` to regenerate the dashboard. The HTML report picks it up the next time you generate it. `pipeline/README.md` lists the same sources.

## Work on the code

Run `npm install` once. It installs TypeScript and the Node types your editor needs. `npm run typecheck` checks types and `npm test` runs the tests. The shared pipeline also needs Docker with Compose.

## Files

| Path | Role |
|---|---|
| `methods/` | Estimation methods; `tokens.ts` defines the token types; `comparisons.ts` holds the everyday values (not a method) |
| `local/` | Your own footprint: `cli.ts` (commands), `install.ts` (adds the hook), `store.ts` (usage store), `transcripts.ts` (reads Claude Code), `copilot.ts` (reads GitHub Copilot), `report.ts`, `html.ts` |
| `pipeline/` | Shared pipeline: collector, Prometheus rules, Grafana dashboard. Configuration only |
| `tools/` | Checks and generators for the pipeline: `parity.ts`, `e2e.ts`, `promtool.ts`, `send-events.ts`, `reconcile.ts`, `dashboard.ts` |
| `tests/` | Tests: `npm test` |
| `GLOSSARY.md` | Domain terms |
| `METHODS_COMPARISON.md` | The three methods compared |

`token-usage.db`, `*.csv`, `footprint.html` and `pipeline/.env` hold your own data or secrets and are git-ignored.

## Token types

- **input**: new prompt tokens
- **output**: tokens the model wrote
- **cache write** (`cache_creation_input_tokens` in Claude Code, `cacheWriteTokens` in Copilot): prompt tokens written to the cache
- **cache read** (`cache_read_input_tokens` in Claude Code, `cacheReadTokens` in Copilot): prompt tokens reused from the cache. They are by far the largest share, so how a method weights them moves the result most.

Copilot's own input count includes cached tokens. The tool subtracts cache reads and cache writes from it, so that no token counts twice.

## Notes

- Days are UTC.
- Estimates rest on public figures, not measurements. Use them to compare days, models and methods.
