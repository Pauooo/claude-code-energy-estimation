# claude-code-energy-estimation

Tracks how many tokens Claude Code uses, then estimates the electricity and greenhouse gas emissions of those tokens with three published methods (see `METHODS_COMPARISON.md`).
Sources: [https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai](https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai)

## Requirements

- Python 3
- `pandas` and `matplotlib`, for the chart scripts only (`daily.py`, `plot_energy.py`, `plot_co2.py`):

  ```sh
  pip install pandas matplotlib
  ```

The tracker and `emissions.py` need nothing beyond Python.

The scripts expect this folder at `~/Dev/claude-code-energy-estimation`. If it is somewhere else, set `CLAUDE_TOKEN_DB` to the full path of `token-usage.db` and change the hook commands in step 1 to match.

## Step by step

### 1. Set up the tracker (once)

Register `token_tracker.py` as a hook in `~/.claude/settings.json`, so it records each session automatically when it stops:

```json
{
  "hooks": {
    "Stop":         [{ "hooks": [{ "type": "command", "command": "python3 ~/claude-code-energy-estimation/token_tracker.py" }] }],
    "SubagentStop": [{ "hooks": [{ "type": "command", "command": "python3 ~/claude-code-energy-estimation/token_tracker.py" }] }],
    "SessionEnd":   [{ "hooks": [{ "type": "command", "command": "python3 ~/claude-code-energy-estimation/token_tracker.py" }] }]
  }
}
```

If `settings.json` already has a `hooks` section, add these three entries to it instead of replacing it.

### 2. Import past sessions (once)

```sh
python3 token_tracker.py --backfill
```

This reads every transcript already in `~/.claude/projects/` and creates `token-usage.db`. From now on the hook keeps it up to date. Running it again is safe: requests already stored are not counted twice.

### 3. Check that usage is recorded

```sh
python3 token_tracker.py --summary
```

Prints tokens per day and model. The tracker never shows errors (so Claude Code is never interrupted), so run this now and then to make sure today appears.

### 4. Chart the tokens

```sh
python3 daily.py
```

Exports the database to `usage.csv`, then saves the stacked daily chart to `charts/daily_tokens.png` and opens it.

### 5. Estimate electricity and emissions

```sh
python3 emissions.py
```

Prints one row per method for your whole history: electricity (kWh), operational CO2e (location- and market-based), embodied hardware, training and a total, wherever the method covers them (`-` means not covered).

Useful options (`python3 emissions.py --help` lists them all):

```sh
python3 emissions.py --by day                       # one block per day
python3 emissions.py --by model                     # one block per model
python3 emissions.py --from 2026-11-01 --to 2026-11-30
python3 emissions.py --cache full                   # Watershed: no discount for cached tokens
python3 emissions.py --grid 282 --grid-market 141   # Watershed: your own grid factors (gCO2e/kWh)
```

### 6. Chart electricity and emissions per day

```sh
python3 emissions.py --by day --csv out.csv
python3 plot_energy.py
python3 plot_co2.py
```

The first command writes the per-day results to `out.csv`. The next two draw from it:

- `plot_energy.py`: kWh per day, one bar per method (Couch, ClaudeCarbon, Watershed hyperscaler), saved to `charts/energy_by_day.png`.
- `plot_co2.py`: kgCO2e per day (location-based), saved to `charts/co2_by_day.png`. Couch is not shown because it has no emissions. The Watershed bar is split into operational, embodied hardware and training.

The chart scripts only read `out.csv`, so run the first command again whenever you want fresh numbers. Another file name also works: `python3 plot_co2.py other.csv`.

### Where the charts go

Every chart script saves its image in the `charts/` folder, which is created on the first run:

| Chart | Made by |
|---|---|
| `charts/daily_tokens.png` | `daily.py` |
| `charts/energy_by_day.png` | `plot_energy.py` |
| `charts/co2_by_day.png` | `plot_co2.py` |

Each run overwrites the previous image. To use another folder, change `CHARTS_DIR` in `chart_style.py`.

### Day-to-day

Once steps 1 and 2 are done, the routine is:

```sh
python3 token_tracker.py --summary              # is today recorded?
python3 daily.py                                # token chart
python3 emissions.py --by day --csv out.csv     # energy and emissions
python3 plot_energy.py                          # energy chart
python3 plot_co2.py                             # emissions chart
```

## The methods

| Method | Electricity | Operational CO2e | Embodied, training |
|---|---|---|---|
| `couch` (Simon Couch blog) | yes | no | no |
| `claudecarbon` (ClaudeCarbon) | yes | yes, location-based, 384 g/kWh | no |
| `watershed-hyperscaler`, `watershed-unknown`, `watershed-simplified` (Watershed white paper) | yes | yes, location- and market-based, 341 g/kWh by default | yes |

Each method is one file in `methods/`, with its source, factors and formula at the top. To change a factor, edit that file. To add a method, create `methods/<name>.py` with an `estimates(model_tok, opts)` function and add it to `MODULES` in `methods/__init__.py`.

## Files

In the repository:

| File | What it is |
|---|---|
| `token_tracker.py` | Hook that fills the database; also `--backfill`, `--summary`, `--export-csv FILE` |
| `daily.py` | Draws the token chart |
| `emissions.py` | Electricity and emissions estimates, one row per method |
| `plot_energy.py` | Draws the electricity chart from a `--by day` CSV |
| `plot_co2.py` | Draws the emissions chart from a `--by day` CSV |
| `chart_style.py` | Shared chart look (colours, font, title, source line, one label per day) and the `charts/` output folder |
| `methods/` | One file per method (`couch.py`, `claudecarbon.py`, `watershed.py`); `tokens.py` holds shared helpers |
| `METHODS_COMPARISON.md` | Summary and comparison of the three methods |

Created when you run the scripts, and kept out of git by `.gitignore` because they hold your own usage:

| File | What it is |
|---|---|
| `token-usage.db` | One row per API request: time, model, session, project folder, token counts |
| `usage.csv` | Copy of the database, rewritten each time `daily.py` runs |
| `out.csv` (or any `*.csv`) | Per-day results from `emissions.py --by day --csv out.csv` |
| `charts/` | The chart images (see [Where the charts go](#where-the-charts-go)) |

## Token types

- **input**: new prompt tokens
- **output**: tokens Claude wrote
- **cache write** (`cache_creation_input_tokens`): prompt tokens written to the cache
- **cache read** (`cache_read_input_tokens`): prompt tokens reused from the cache, by far the largest share. How a method weights them changes the result more than anything else (see `METHODS_COMPARISON.md`).

## Good to know

- Days are in UTC, not local time.
- The estimates are approximations built on public figures, not measurements. Use them to compare days, models and methods, not as exact numbers.
