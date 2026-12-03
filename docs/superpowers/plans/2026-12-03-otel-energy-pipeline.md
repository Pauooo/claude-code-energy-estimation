# OpenTelemetry Energy Pipeline Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Claude Code's OpenTelemetry `api_request` events into electricity and emission estimates in Grafana, running locally on `grafana/otel-lgtm`.

**Architecture:** The collector turns events into four delta sums, accumulates them and exposes them for Prometheus to scrape. One Prometheus rule group turns the counters into per-minute increments and multiplies them by factors from a separate rules file. Grafana sums the increments.

**Tech Stack:** Docker Compose, `grafana/otel-lgtm:0.41.2` (contrib collector, Prometheus 3.x, Grafana), PromQL recording rules, `promtool`, Python 3 standard library for tools and tests.

**Spec:** `docs/superpowers/specs/2026-12-03-otel-energy-pipeline-design.md`

## Global Constraints

- No custom service code in the pipeline: configuration, rules and dashboards. Tools and tests use the Python standard library only.
- Rules are plain Prometheus rules that Mimir also accepts.
- Stored token labels are `user`, `team`, `model`, `token_type` (`input`, `output`, `cache_write`, `cache_read`), plus `collector_run` on raw series only. No session or request ids.
- `user` is `user.id`; `team` comes from the `team` resource attribute; either is `unknown` when unset.
- `user.email` and account ids never reach storage. Events are not stored.
- Methods: `couch`, `claudecarbon`, `watershed-hyperscaler`, `watershed-unknown`, `watershed-simplified`.
- Raw token counters are exact to the token. Token and estimate totals over a day or longer are within 1%.
- Factor changes apply from the change onward. Days are UTC. Prometheus retention is one year.
- Editing a factor never touches formulas, dashboards or test expectations.
- All published ports bind to `127.0.0.1`.
- The Python tool (`usage_store.py`, `token_tracker.py`, `emissions.py`, `methods/`, `plots/`) is not modified.
- Do not edit `~/.claude/settings.json`; pass telemetry variables on the command line.
- Run commands from the repository root. Existing tests (`python3 -m unittest`) keep passing without Docker.

## Review Focus

1. Collector restarts and new usage arrives within seconds: all of it is counted (Task 1, e2e restart check).
2. An event without `user.id` or `team`: counted as `unknown`, not dropped (Task 1, e2e).
3. Token attributes arriving as strings: counted the same as numbers (Task 1, e2e).
4. A model name with no known family: counted, ClaudeCarbon uses `sonnet` (Task 2, parity fixture).
5. A factor edit with a typo or deleted line: the check fails loudly, estimates do not silently vanish (Task 2, completeness test).

## Files

| File | Role |
|---|---|
| `pipeline/compose.yaml` | The local stack |
| `pipeline/collector.yaml` | Collector overlay, merged over the image's config |
| `pipeline/prometheus.yaml` | Replaces the image's file: scrape job and rule files |
| `pipeline/rules/pipeline.rules.yml` | Counters, increments and formulas, in **one** group |
| `pipeline/rules/factors.rules.yml` | Factors only |
| `pipeline/tests/tokens.test.yml` | `promtool` tests for increments |
| `pipeline/grafana/dashboards.yaml`, `pipeline/grafana/claude-energy.json` | Provisioning and dashboard |
| `pipeline/tools/{__init__,promtool,send_events,e2e,parity,reconcile}.py` | Test and check tools |
| `pipeline/claude-settings.example.json`, `pipeline/README.md` | Setup |

---

### Task 1: Prototype gate: events to exact counters and one estimate

**Files:**
- Create: `pipeline/compose.yaml`, `pipeline/collector.yaml`, `pipeline/prometheus.yaml`, `pipeline/rules/pipeline.rules.yml`, `pipeline/rules/factors.rules.yml`, `pipeline/tests/tokens.test.yml`, `pipeline/tools/__init__.py`, `pipeline/tools/promtool.py`, `pipeline/tools/send_events.py`, `pipeline/tools/e2e.py`

**Interfaces (produced):**
- Raw series: `claude_tokens_input`, `claude_tokens_output`, `claude_tokens_cache_write`, `claude_tokens_cache_read`, labels `user, team, model, collector_run`.
- `ai_tokens_total{user,team,model,token_type,collector_run}`, `ai_tokens_increment{user,team,model,token_type}`.
- `ai_estimate_increment{method,cache,quantity,user,team,model}`; `quantity` is `kwh|op_loc|op_mkt|embodied|training|total_loc`; `cache` is `default` for couch and claudecarbon, `discount|full` for Watershed.
- `ai_factor_wh_per_mtok{method,token_type}`.
- `promtool.run(*args: str) -> int`: runs `/otel-lgtm/prometheus/promtool` from the pinned image with the repo mounted as the working directory.
- `send_events.send(events: list[dict], endpoint="http://127.0.0.1:4318", as_strings=False) -> None`: OTLP/HTTP JSON to `/v1/logs`. Event keys: `model, input, output, cache_write, cache_read`, optional `user, team`. Every record carries `event.name="api_request"`, `input_tokens`, `output_tokens`, `cache_creation_tokens`, `cache_read_tokens`, `user.email="leak@example.com"`, `user.account_uuid="leak-uuid"`, `session.id`.
- `e2e.query(expr: str) -> list[tuple[dict, float]]` against `http://127.0.0.1:9090`.

- [ ] **Step 1: Write the increment tests** in `pipeline/tests/tokens.test.yml` (`evaluation_interval: 1m`, rule files `../rules/*.yml`). Input is `claude_tokens_input{user="u",team="t",model="claude-opus-5-5",collector_run="1"}` sampled every 15s unless said otherwise. For each case assert `sum_over_time(ai_tokens_increment{token_type="input"}[1h])` after the last sample plus 2m:

| Case | Series | Expected |
|---|---|---|
| New series | appears at 5000, stays | 5000 |
| Steady growth | 5000 then 5300 | 5300 |
| Quiet period | 5000 unchanged for 30m | 5000 |
| One failed scrape | 5000, `stale`, 5000 | 5000 |
| Restart, new value lower | run 1 ends at 5000 (`stale`), run 2 starts at 200 | 5200 |
| Restart, new value higher | run 1 ends at 100 (`stale`), run 2 starts at 500 | 600 |
| Collector gap | 5000, absent 10m, same run returns at 5000 | 5000 |

  Add one estimate case: for "Steady growth", `sum_over_time(ai_estimate_increment{method="couch",quantity="kwh"}[1h])` is `5300 * 390 / 1e9` (`fuzzy_compare: true`).

- [ ] **Step 2: Run** `python3 -m pipeline.tools.promtool test rules pipeline/tests/tokens.test.yml`. Expected: FAIL (rule files missing).

- [ ] **Step 3: Write the rules.** One group `claude-energy`, `interval: 1m`, `query_offset: 30s` (so late scrapes are not skipped). It must be one group so each rule sees the previous one's result for the same instant. The increment is:

```yaml
- record: ai_tokens_increment
  expr: |
    sum by (user, team, model, token_type) (
      (ai_tokens_total - last_over_time(ai_tokens_total[7d] offset 1m))
      or ai_tokens_total
    )
```

  `ai_tokens_total` comes from four rules, one per raw metric, each adding `token_type`. Factors file: group `ai-factors`, same interval and offset; couch values from `methods/couch.py`. Every rule there has exactly the three keys `record`, `expr: vector(<number>)`, `labels: { ... }` on one line each, preceded by a comment naming the source. Formulas read factors as `last_over_time(<factor>[30d])`, so a catch-up after downtime still finds them.

- [ ] **Step 4: Run Step 2's command.** Expected: SUCCESS.

- [ ] **Step 5: Write the stack.**
  - `compose.yaml`: service `lgtm`, ports 3000, 4317, 4318, 9090 on `127.0.0.1`; named volume at `/data`; mount `prometheus.yaml` over `/otel-lgtm/prometheus.yaml`, `rules/` at `/otel-lgtm/rules`, `collector.yaml` at `/otel-lgtm/energy-collector.yaml`; `OTELCOL_EXTRA_ARGS=--config=file:./energy-collector.yaml`; `PROMETHEUS_EXTRA_ARGS=--storage.tsdb.retention.time=1y --web.enable-lifecycle`. Wrap the image's entrypoint (read it with `docker image inspect`) so `COLLECTOR_RUN=$(date +%s)` is exported on every container start.
  - `collector.yaml`: `logs` pipeline: `otlp` → `transform` (set `user` from `user.id` and `team` from the log or resource attribute, default `unknown`; set resource `service.name` to `claude-code`) → connector `signal_to_metrics` with four monotonic sums, condition `attributes["event.name"] == "api_request"`, values `Int(attributes["…_tokens"])`, attributes `user, team, model`, `include_resource_attributes: [service.name]` (an empty list would keep everything). New pipeline `metrics/claude`: `signal_to_metrics` → `delta_to_cumulative` (`max_stale: 8760h`) → `prometheus/claude` on `127.0.0.1:8889`, `metric_expiration: 8760h`, `translation_strategy: UnderscoreEscapingWithoutSuffixes`, `const_labels: {collector_run: ${env:COLLECTOR_RUN}}`. Override the image's `metrics` pipeline receivers to `[prometheus/collector]` and the `traces` pipeline exporters to `[nop]`, so nothing else sent over OTLP is stored.
  - `prometheus.yaml`: scrape `127.0.0.1:8889` every 15s with `honor_labels: true`; `rule_files: [rules/*.rules.yml]`.

- [ ] **Step 6: Write `e2e.py`.** It runs `docker compose down -v` and `up -d --wait`, then asserts, polling up to 4 minutes:
  1. Send two events for `user="u1", team="t1", model="claude-opus-5-5"` (input 1000/200, output 50/10, cache_write 300/0, cache_read 90000/1) and one string-typed event without `user` or `team` (input 7).
  2. Raw counters for u1 equal 1200, 60, 300, 90001; `user="unknown",team="unknown"` input equals 7.
  3. `sum_over_time(ai_tokens_increment[1h])` equals the same numbers.
  4. `docker compose restart`, immediately send input 5000 for u1: the summed input increment becomes 6200.
  5. No series anywhere contains `leak@example.com`, `leak-uuid` or a `session` label (check `/api/v1/series` with `match[]={__name__=~".+"}`).
  6. The label names of `claude_tokens_input` are exactly `__name__, job, instance, user, team, model, collector_run`.

  Where the connector or exporter adds labels beyond these, remove them in the collector config.

- [ ] **Step 7: Run** `python3 -m pipeline.tools.e2e`. Expected: every assertion prints `ok`, exit 0.

- [ ] **Step 8: Check with real events.** Ask your human partner first: it spends a few tokens. With the stack up:

```bash
CLAUDE_CODE_ENABLE_TELEMETRY=1 OTEL_LOGS_EXPORTER=otlp OTEL_METRICS_EXPORTER=none OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318 OTEL_RESOURCE_ATTRIBUTES=team=prototype claude -p "Reply with OK" --output-format json
```

  Expected: `ai_tokens_total{team="prototype"}` appears for all four types and a non-`unknown` user, and matches or exceeds the `modelUsage` figures in the JSON output; explain any difference. This confirms the real attribute names.

- [ ] **Step 9: Commit** (`git add pipeline && git commit -m "feat: prototype OpenTelemetry token pipeline"`).

- [ ] **GATE:** If exact raw counters or the increments cannot be reached with configuration alone, you may try the `claude_code.token.usage` metric as the source (same series names). If neither works, stop and report to your human partner. Do not start Task 2.

---

### Task 2: All methods and updatable factors

**Files:**
- Modify: `pipeline/rules/factors.rules.yml`, `pipeline/rules/pipeline.rules.yml`, `pipeline/tools/e2e.py`
- Create: `pipeline/tools/parity.py`, `tests/test_pipeline_factors.py`

**Interfaces:**
- Consumes: Task 1's series and `promtool.run`.
- Produces factor series: `ai_factor_wh_per_mtok{method,token_type}` (couch: four types; Watershed: `input`, `output`), `ai_factor_j_per_token{method="claudecarbon",model_family}`, `ai_factor_token_weight{method,cache,token_type}`, `ai_factor_pue{method}`, `ai_factor_grid_g_per_kwh{method,basis}` (`location|market`), `ai_factor_embodied_kg_per_mtok{method}`, `ai_factor_training_kg_per_mtok{method}`. Values and formulas are those of `methods/*.py`.
- `parity.load_factors(path) -> dict[tuple[str, frozenset], float]`; raises `ValueError` naming the line for any rule it cannot parse, and for duplicate series.
- `parity.missing(factors) -> list[str]`: required series that are absent.
- `parity.apply(factors) -> None`: overrides the factor constants of `methods.couch`, `methods.claudecarbon`, `methods.watershed` in memory.
- `parity.build_test(counts_by_model) -> dict`: a `promtool` test (written as JSON) whose expected values come from `emissions.run_methods` after `apply`.
- CLI: `python3 -m pipeline.tools.parity` runs the test; `--check-defaults` also compares the file's values with the unmodified Python constants.

- [ ] **Step 1: Write the unit tests** in `tests/test_pipeline_factors.py` (no Docker):
  - `test_repo_factors_are_complete`: `missing(load_factors(FACTORS)) == []`.
  - `test_deleted_factor_is_reported`: removing the `claudecarbon` `opus` rule from a copy makes `missing` name it.
  - `test_unparseable_rule_raises`: `expr: vector(3,41)` raises `ValueError`.
  - `test_duplicate_series_raises`.

- [ ] **Step 2: Run** `python3 -m unittest tests.test_pipeline_factors -v`. Expected: FAIL (no module).

- [ ] **Step 3: Implement `parity.py`.** `build_test` covers every method, both Watershed cache treatments and every quantity the Python result has, using these counts (input, output, cache_write, cache_read):
  - `claude-opus-5-5`: 1_200_000, 300_000, 2_000_000, 40_000_000
  - `claude-haiku-5-5`: 500_000, 100_000, 0, 1_000_000
  - `claude-sonnet-5-5`: 1, 0, 0, 0
  - `mystery-model`: 700_000, 70_000, 7_000, 7_000_000

  It also asserts no estimate exists for a quantity the method does not cover (for example `couch` `op_loc`). `total_loc` follows `emissions.run_methods`.

- [ ] **Step 4: Run** `python3 -m pipeline.tools.parity --check-defaults`. Expected: FAIL, listing missing factors.

- [ ] **Step 5: Add the factors and formulas.** ClaudeCarbon's family comes from the model name, case-insensitive, with the same precedence as `claudecarbon.family`; default `sonnet`. Market grid factors start equal to location.

- [ ] **Step 6: Run** the three commands. Expected: all pass:
  - `python3 -m unittest`
  - `python3 -m pipeline.tools.parity --check-defaults`
  - `python3 -m pipeline.tools.promtool test rules pipeline/tests/tokens.test.yml`

- [ ] **Step 7: Add the factor-change check to `e2e.py`:** record the couch kWh increments so far; double couch `input` in a temporary edit of the factors file; `POST /-/reload`; send input 1_000_000. Assert earlier samples are unchanged and the new kWh equals `1_000_000 * 780 / 1e9` (within 1e-9). Restore the file in a `finally` block. Run `python3 -m pipeline.tools.e2e`; expected exit 0.

- [ ] **Step 8: Commit** (`feat: estimate all methods from rules`).

---

### Task 3: Dashboard

**Files:**
- Create: `pipeline/grafana/claude-energy.json`, `pipeline/grafana/dashboards.yaml`
- Modify: `pipeline/compose.yaml`, `pipeline/tools/e2e.py`

**Interfaces:**
- Consumes: Task 1 and 2 series.
- Produces: dashboard uid `claude-energy`, timezone `utc`, variables `method` (single), `cache` (`discount|full`, applies to Watershed; queries use `cache=~"default|$cache"`), `team`, `user`, `model` (multi, with All).

- [ ] **Step 1: Add the failing check to `e2e.py`:** fetch `GET http://127.0.0.1:3000/api/dashboards/uid/claude-energy`, substitute variables (`$__range` → `1h`, `$__interval` → `1m`, All → `.*`, method `watershed-hyperscaler`, cache `discount`), run every panel query against Prometheus and assert each returns at least one series. Run it; expected: FAIL with 404.

- [ ] **Step 2: Build the dashboard** with these panels: totals for the range (tokens, kWh, operational location, operational market, embodied, training, total location); tokens by type per day; kWh and kgCO2e per day; kWh by method (all methods side by side); breakdown by model, team and user; models using the ClaudeCarbon `sonnet` fallback (`model!~"(?i).*(haiku|sonnet|opus).*"`; exempt from the non-empty check); table of factors in use. Totals use `sum_over_time(...[$__range])`. Daily panels use `sum_over_time(...[1d])` with a 1d minimum step, shifted so each bar is labelled with the day it covers. A method that does not cover a quantity shows "not covered", not 0. Mount `dashboards.yaml` over the image's `grafana-dashboards.yaml` provisioning file (keep its existing providers).

- [ ] **Step 3: Run** `python3 -m pipeline.tools.e2e`. Expected: exit 0.

- [ ] **Step 4: Look at it** at `http://127.0.0.1:3000/d/claude-energy`: no panel errors, a UTC day bar matches that day's instant query, and totals match the e2e numbers.

- [ ] **Step 5: Commit** (`feat: add energy dashboard`).

---

### Task 4: Setup docs and reconciliation

**Files:**
- Create: `pipeline/README.md`, `pipeline/claude-settings.example.json`, `pipeline/tools/reconcile.py`, `tests/test_pipeline_reconcile.py`
- Modify: `README.md` (short section linking `pipeline/README.md`)

**Interfaces:**
- Consumes: `UsageStore.open(":memory:")`, `record_transcripts`, `token_counts(by="total")`, `e2e.query`.
- Produces: `reconcile.compare(expected: dict, actual: dict) -> list[tuple[str, str, int, int, float]]` as `(model, token_type, transcript, pipeline, relative_difference)`. CLI `python3 -m pipeline.tools.reconcile --team NAME TRANSCRIPT...` prints the rows and exits 1 if any difference exceeds 1%.

- [ ] **Step 1: Test** `compare`: equal counts give difference `0.0`; transcript 100 vs pipeline 102 gives `0.02`; a model present on one side only appears with `0` on the other and difference `1.0`. Run `python3 -m unittest tests.test_pipeline_reconcile -v`; expected FAIL.

- [ ] **Step 2: Implement `reconcile.py`**, reading pipeline totals from `sum by (model, token_type) (last_over_time(ai_tokens_total{team="NAME"}[7d]))`. Run the test; expected PASS.

- [ ] **Step 3: Reconcile a real session** (ask first; it spends tokens). On a fresh stack, run a short session with Task 1 Step 8's variables and a new team name, including one tool use and one subagent. Reconcile against its transcript and subagent transcripts. Expected: within 1%, or each excess explained by requests transcripts lack (for example auxiliary requests). An unexplained excess is a failure: report it.

- [ ] **Step 4: Write the docs.** `claude-settings.example.json` holds an `env` block with Task 1 Step 8's variables, without the team. `pipeline/README.md` covers: start and stop; enabling telemetry in `~/.claude/settings.json`; setting a team; updating a factor (edit, `parity`, `curl -X POST http://127.0.0.1:9090/-/reload`), that it applies from then on and history recomputation is not built; limits (usage is captured only while the collector is reachable; up to 15s unscraped usage is lost if it stops; transcripts and the Python tool cover past sessions); per-person data (`user` is pseudonymous but can be personal data: purpose, access, retention, and how to remove the label); shared installation (managed settings, central collector with authentication and TLS, Grafana without the image's open defaults, Mimir or Grafana Cloud with the same rules, unique `collector_run` per collector, and routing each source consistently when running several collectors).

- [ ] **Step 5: Run** `python3 -m unittest`, `python3 -m pipeline.tools.parity` and `python3 -m pipeline.tools.e2e`. Expected: all pass.

- [ ] **Step 6: Commit** (`docs: pipeline setup and reconciliation`).
