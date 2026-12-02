# claude-code-energy-estimation

Records the tokens Claude Code uses and estimates their electricity and greenhouse gas emissions with three published methods (see `METHODS_COMPARISON.md`).

Source: [The real energy use of agentic AI](https://www.theclimatebrink.com/p/the-real-energy-use-of-agentic-ai)

## Requirements

- Python 3. The tracker and `emissions.py` need nothing else.
- For the charts in `plots/`: `pip install pandas matplotlib`

Usage is stored in `token-usage.db` next to the scripts. Set `CLAUDE_TOKEN_DB` to use another file.

## Setup

**1. Register the hook** in `~/.claude/settings.json`, using the absolute path of this folder (merge into an existing `hooks` section if there is one):

```json
{
  "hooks": {
    "Stop":         [{ "hooks": [{ "type": "command", "command": "python3 /path/to/claude-code-energy-estimation/token_tracker.py" }] }],
    "SubagentStop": [{ "hooks": [{ "type": "command", "command": "python3 /path/to/claude-code-energy-estimation/token_tracker.py" }] }],
    "SessionEnd":   [{ "hooks": [{ "type": "command", "command": "python3 /path/to/claude-code-energy-estimation/token_tracker.py" }] }]
  }
}
```

**2. Import past sessions** from `~/.claude/projects/`. Safe to re-run: requests are never counted twice.

```sh
python3 token_tracker.py --backfill
```

## Usage

Run every command from the project folder.

```sh
python3 token_tracker.py --summary              # tokens per day and model
python3 -m plots.daily_tokens                   # token chart
python3 emissions.py                            # electricity and emissions, all history
python3 emissions.py --by day --csv out.csv     # per day, as CSV for the charts below
python3 -m plots.energy_by_day                  # electricity chart, reads out.csv
python3 -m plots.co2_by_day                     # emissions chart, reads out.csv
```

The hook never reports errors to Claude Code, so check `--summary` now and then to confirm today is recorded.

`emissions.py` options (`--help` lists all):

```sh
--by day | model                 # one block per day or per model
--from 2026-11-01 --to 2026-11-30
--cache full                     # Watershed: no discount for cached tokens
--grid 282 --grid-market 141     # Watershed: your grid factors, gCO2e/kWh
```

Charts are saved to `charts/` (`daily_tokens.png`, `energy_by_day.png`, `co2_by_day.png`) and overwritten on each run. `energy_by_day` and `co2_by_day` read `out.csv` by default, or the CSV passed as argument; re-run `emissions.py --by day --csv out.csv` for fresh numbers. Couch is absent from the emissions chart: it estimates electricity only.

## Methods

| Method | Electricity | Operational CO2e | Embodied, training |
|---|---|---|---|
| `couch` (Simon Couch blog) | yes | no | no |
| `claudecarbon` (ClaudeCarbon) | yes | location-based, 384 g/kWh | no |
| `watershed-hyperscaler`, `-unknown`, `-simplified` (Watershed white paper) | yes | location- and market-based, 341 g/kWh by default | yes |

Each method is one file in `methods/` with its source, factors and formula at the top. To add one, create `methods/<name>.py` with `estimates(counts_by_model, opts)` and add it to `MODULES` in `methods/__init__.py`.

## Files

| File | Role |
|---|---|
| `usage_store.py` | The usage store: records transcripts, returns token counts |
| `token_tracker.py` | Hook entry point; `--backfill`, `--summary`, `--export-csv FILE` |
| `emissions.py` | Estimates per method |
| `plots/` | Charts (`daily_tokens.py`, `energy_by_day.py`, `co2_by_day.py`); `style.py` holds their shared look |
| `methods/` | One file per method; `tokens.py` defines the token types |
| `tests/` | Tests: `python3 -m unittest` |
| `GLOSSARY.md` | Domain terms |
| `METHODS_COMPARISON.md` | The three methods compared |

`token-usage.db`, `*.csv` and `charts/` hold your own usage and are git-ignored.

## Token types

- **input**: new prompt tokens
- **output**: tokens Claude wrote
- **cache write** (`cache_creation_input_tokens`): prompt tokens written to the cache
- **cache read** (`cache_read_input_tokens`): prompt tokens reused from the cache, by far the largest share; how a method weights them moves the result most

## Notes

- Days are UTC.
- Estimates rest on public figures, not measurements: use them to compare days, models and methods.
