# Shared pipeline

Claude Code sends one `api_request` event per model call. The OpenTelemetry Collector turns those events into token counters. Prometheus rules multiply the counters by the factors in `rules/factors.rules.yml`, and Grafana shows the result. Everything runs in one container (`grafana/otel-lgtm`). This folder is configuration only; there is no service code.

The design and its reasons are in `docs/plans/2026-12-03-energy-footprint-plan.md`.

## What is stored, and what is not

For each minute, the collector keeps token counts with these labels: `user`, `team`, `tool`, `source`, `model` and token type.

- `user` is `sha256(USER_SALT + user.id)`. Claude Code's `user.id` is a random ID on each machine, but it is still a pseudonym, so the collector hashes it before anything is stored.
- The collector drops `user.email`, account ids, `organization.id`, `session.id` and every other attribute. Events, prompts and responses are not stored.
- The dashboard never shows a person. It shows how many people contributed in the selected range.

The hash stays the same for as long as data is kept (13 months), which is what makes 90-day counts exact. That cuts both ways. Someone with access to both Prometheus and the salt could follow one person's usage over time. Nobody can do it from the dashboard. Keep the salt somewhere only the people running the pipeline can read.

A team of one person is that person. Every figure on the dashboard comes with its number of contributors, so read that number.

## Start and stop

```sh
cp pipeline/.env.example pipeline/.env       # then set USER_SALT, e.g. openssl rand -hex 32
docker compose -f pipeline/compose.yaml up -d --wait
docker compose -f pipeline/compose.yaml down  # keeps the data volume; add -v to delete it
```

Grafana: http://127.0.0.1:3000/d/claude-energy. Prometheus: http://127.0.0.1:9090. Every port listens on 127.0.0.1 only.

Keep the salt. If you lose or change it, everyone looks like a new person, and contributor counts over windows that cross the change are wrong for 90 days.

## Send your Claude Code usage

Merge the `env` block of `claude-settings.example.json` into `~/.claude/settings.json`, and set `team` in `OTEL_RESOURCE_ATTRIBUTES`. A repository's own settings cannot turn telemetry on.

Start a new Claude Code session; the settings apply to new sessions only. Usage is captured only while the collector is reachable. If it is down, that usage is lost here (it is still in your local view). Up to 15 seconds of counts can be lost when the collector stops.

Telemetry works on a Claude Team seat without admin rights; this was checked on 2026-12-03.

## Change a factor

1. Edit the number in `rules/factors.rules.yml` and the same constant in `methods/*.ts`.
2. Run `node tools/parity.ts`. It fails if the two disagree, or if a formula no longer matches the TypeScript methods.
3. Reload: `curl -X POST http://127.0.0.1:9090/-/reload`.

The new value applies from then on. Past estimates keep the old one. Raw token counts are kept, so recomputing history is possible, but no tool does it yet.

## Checks

```sh
npm test                                                     # unit tests, no Docker
node tools/promtool.ts test rules pipeline/tests/tokens.test.yml
node tools/parity.ts                                         # rules = methods/
node tools/e2e.ts                                            # whole stack with fake events, about 5 minutes
```

`e2e.ts` runs its own compose project (`claude-energy-e2e`) and deletes it at the end. It needs ports 3000, 4317, 4318 and 9090, so stop the regular stack first.

To compare the pipeline with your transcripts for a real session, start it with a team name nobody uses (`OTEL_RESOURCE_ATTRIBUTES=team=check-1`), then:

```sh
node tools/reconcile.ts --team check-1 ~/.claude/projects/<project>/<session>.jsonl ~/.claude/projects/<project>/<session>/subagents/*.jsonl
```

## Dashboard

`grafana/dashboards/claude-energy.json` is generated: edit `tools/dashboard.ts`, then run `node tools/dashboard.ts`. A test fails if the two are out of step.

### Everyday comparisons

The dashboard puts the estimates next to European everyday values. They give a sense of scale and are not part of any method.

| Where | Value | Source |
|---|---|---|
| Dashed line on "Electricity per day" | 0.50 kWh/day: the average refrigerator-freezer sold in the EU in 2020 used 181 kWh/a | [European Commission, fridges and freezers](https://energy-efficient-products.ec.europa.eu/ecodesign-and-energy-label/product-list/fridges-and-freezers_en) |
| Electricity total, in km by electric car | 19.7 kWh/100 km, the ADAC Ecotest average of the electric cars tested in 2023 | [ADAC analysis, via Vision Mobility](https://vision-mobility.de/en/news/adac-analysis-range-of-electric-cars-increases-to-nearly-400-kilometers-304745.html) |
| Dashed line on "Emissions per day" | 1.4 kgCO2e: one passenger from Paris to Strasbourg by TGV INOUI (451 km), including manufacturing and maintenance | [SNCF Voyageurs, InfoGES methodology, version 2026](https://www.groupe-sncf.com/medias-publics/2024-04/methodologie-generale-infoges.pdf) |
| Emissions total, in km by TGV | 3.2 gCO2e per passenger-km, TGV INOUI, including manufacturing and maintenance | Same SNCF document |

The bars add up every contributor in the selected team, while each line is one fridge or one trip. The TGV runs on French electricity (51.9 gCO2e/kWh in 2025, per SNCF), while the estimates use 341 or 384 g/kWh. The comparison therefore shows how far the same emissions go by train, not what the same electricity would emit in France.

## Moving to a shared installation

The same files work on a shared host. What changes:

- **Rollout.** Put the `env` block in Claude Code managed settings (needs a Claude Team admin) instead of each person's settings, pointing at the shared host.
- **Security.** Put the collector's OTLP endpoint behind TLS and authentication (`OTEL_EXPORTER_OTLP_HEADERS` on the Claude Code side). The image lets anyone who reaches Grafana in as admin: set `GF_AUTH_ANONYMOUS_ENABLED=false` and use your company login.
- **Storage.** For more than 13 months, or several collectors, move to Mimir or Grafana Cloud. The rules are plain Prometheus rules and work unchanged.
- **Several collectors.** Give each a unique `collector_run`, and send each person's telemetry to the same collector, so a counter never moves between collectors.
