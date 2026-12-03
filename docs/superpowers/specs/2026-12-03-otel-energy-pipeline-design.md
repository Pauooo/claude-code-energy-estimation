# OpenTelemetry energy pipeline: design

Date: 2026-12-03. Status: waiting for approval.

## Intent

Estimate the electricity and emissions of Claude Code use with a setup that scales from one person to a team or an enterprise without big changes. The calculations stay the same at every size; only the infrastructure and the Claude Code settings change.

## Goals

- Claude Code's OpenTelemetry export is the usage source for new usage.
- An OpenTelemetry Collector turns `claude_code.api_request` events into token counters.
- Prometheus rules turn token counters into estimates. Grafana shows them.
- All factors live in version-controlled rules files. Everyone who updates them is comfortable with pull requests.
- A first version that runs on one laptop, built on the `grafana/otel-lgtm` image.

## Non-goals

- Importing past sessions into the new pipeline.
- A web form, database or other non-git way to edit factors.
- A backend of our own (receiver service, database).
- Deploying a team or enterprise installation. The first version documents that path.
- Dollar cost, and methods that use data the current ones don't (effort, fast mode, 5-minute vs 1-hour cache writes).

## Anti-goals

The work has failed, even if dashboards render, if:

- totals silently differ from the tokens actually used;
- changing a factor needs edits to formulas or dashboards;
- email addresses or account ids reach storage;
- moving to a shared installation means rewriting the rules.

## Approaches

| Approach | Trade-off | Outcome |
|---|---|---|
| A. Events in Loki, calculations in Grafana queries | Least to build; factors repeated in panels, hard to test, slow at scale | Rejected |
| B. Collector counts tokens, Prometheus rules calculate | Simple fast dashboards, testable factors, same rules work in Mimir; more configuration, factor changes are not retroactive | **Chosen** |
| C. Python receiver and database | Reuses code and can recalculate freely; we would have to run, secure and scale it | Rejected |

For factor storage: rules file in git (**chosen**), a data file that generates the rules (adds a build step), or a database or web form (not needed, since all editors use pull requests).

## Parts

```
Claude Code --OTLP logs--> Collector --token counters--> Prometheus --rules--> Grafana
                                                             ^
                                                  factors.rules.yml (git)
```

### Claude Code settings

Telemetry is enabled in `~/.claude/settings.json` (personal) or managed settings (team, enterprise). A repository's own settings cannot enable it. The repo ships an example snippet and setup instructions; it does not edit the user's settings.

### Collector

- Receives OTLP. Uses only `api_request` events for counting.
- Produces one token counter with the labels `user`, `team`, `model`, `token_type` (`input`, `output`, `cache_write`, `cache_read`). No session or request ids.
- Usage is stored per person: `user` is the anonymous `user.id`, a pseudonymous identifier that can still count as personal data. `team` comes from `OTEL_RESOURCE_ATTRIBUTES=team=<name>`, and is `unknown` when unset.
- Drops `user.email`, account ids and every other attribute not listed above.
- Events are not stored. Prompt and content logging stay off.

The `otel-lgtm` image ships the contrib collector (v0.166.0 on 2026-12-03), which includes the `sum`, `signaltometrics`, `count` connectors and the `deltatocumulative` processor.

### Factors and formulas

- `factors.rules.yml`: factors only, each a labelled series (`method`, `token_type`, `model_family`, `basis` as needed), with a comment naming its source.
- A separate rules file holds the formulas. Editing a factor never touches it.
- Methods: `couch`, `claudecarbon`, `watershed-hyperscaler`, `watershed-unknown`, `watershed-simplified`, each producing the same quantities as `methods/*.py` does today.
- Watershed's two cache treatments (`discount`, `full`) are both computed and selectable in the dashboard.
- Grid intensities are factors in the file. A deployment changes them there; this replaces `--grid` and `--grid-market`.
- ClaudeCarbon picks a family from the model name (`haiku`, `sonnet`, `opus`) and uses `sonnet` otherwise. The dashboard lists models that fell back.
- A changed factor applies from the change onward. Recomputing history from stored counters is possible but not built; the docs say so.

### Dashboard

Provisioned from a file in the repo. Shows tokens, electricity and emissions over time, by method, model, team and user, plus totals for the selected range and a table of the factors in use. Days are UTC.

### Local stack

A compose file running `otel-lgtm` with our collector config, rules and dashboard, a persistent volume, and Prometheus retention of one year.

### Existing Python tool

Stays unchanged and remains the way to see past sessions. It keeps its own factors. The pipeline's rules files are authoritative for the pipeline; the two may diverge after the first version.

## Constraints

- No custom service code in the pipeline: configuration, rules and dashboards. Test scripts are allowed (Python standard library, as in the repo).
- Rules must be plain Prometheus rules that Mimir also accepts.
- Data is only captured while the collector is reachable.
- `api_request` events do not exist for past sessions, and the Claude Code docs describe no backfill.

## Acceptance

1. `promtool test rules` covers every method. For the same token counts, results match `emissions.py` with default options (and `--cache full` for the full treatment).
2. For a real session, pipeline token totals per model and type meet the accuracy in 3. Compare with `token_tracker.py` for the same session, and explain any difference (telemetry may include auxiliary requests that transcripts lack).
3. Accuracy: raw token counters are exact to the token. Token and estimate totals over a range of a day or longer are within 1%. This holds for small and sparse usage, including the first request of a new series, a collector restart and a quiet period.
4. Changing one number in `factors.rules.yml` and reloading changes new estimates only.
5. No email or account id appears in Prometheus.
6. README covers setup, updating factors, and per-person data and the privacy duties it brings, and moving to a shared installation (managed settings, central collector with authentication and TLS, Mimir or Grafana Cloud, and the need to route each source consistently when running several collectors).

## Main risk: prototype first

Turning events into counters that Prometheus sums accurately enough (acceptance 3). Prometheus `increase()` extrapolates and can miss a series' first value. The first task of the plan proves a method on the real stack, for tokens and for estimates built by rules; if the `api_request` events cannot meet it with configuration alone, the prototype may try Claude Code's `claude_code.token.usage` metric as the source instead (author's call). If neither works, stop and revisit this design.

## Left to the builder

Connector and processor choice, counter and series names, how rules express estimates over time, file layout, dashboard layout, and how a reload is triggered.

## Unverified

Nothing in this design has been run yet. Claude Code behaviour comes from https://code.claude.com/docs/en/monitoring-usage; stack details come from the `grafana/docker-otel-lgtm` repository. The local terminal CLI is 2.1.231.
