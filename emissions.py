#!/usr/bin/env python3
"""
Estimate electricity and emissions from Claude Code token usage with the
three methods compared in METHODS_COMPARISON.md. Each method lives in its
own file under methods/:

  methods/couch.py         Simon Couch blog post (electricity only)
  methods/claudecarbon.py  ClaudeCarbon (electricity + operational CO2e)
  methods/watershed.py     Watershed white paper, Activity Tier (electricity,
                           operational CO2e location/market, embodied, training)

  python3 emissions.py                         # totals for all recorded usage
  python3 emissions.py --by day                # one block per day (UTC)
  python3 emissions.py --by model
  python3 emissions.py --from 2026-11-15 --to 2026-11-30
  python3 emissions.py --cache full            # Watershed: no cache discount
  python3 emissions.py --grid 282 --grid-market 141   # Watershed grid factors
  python3 emissions.py --csv results.csv       # also write the results as CSV

Reads token-usage.db (same location as token_tracker.py, override with
CLAUDE_TOKEN_DB). Needs nothing beyond Python.
"""
import argparse
import csv
import os
import sqlite3
import sys
from collections import defaultdict

from methods import MODULES, claudecarbon, watershed
from methods.tokens import TOKEN_TYPES, empty, sum_models

DB_PATH = os.path.expanduser(os.environ.get("CLAUDE_TOKEN_DB", "~/Dev/token-usage/token-usage.db"))

COLUMNS = [
    ("kwh", "kWh"),
    ("op_loc", "op loc kg"),
    ("op_mkt", "op mkt kg"),
    ("embodied", "embodied kg"),
    ("training", "training kg"),
    ("total_loc", "total loc kg"),
]


def load(date_from, date_to, by):
    """Return {group: {model: {token_type: count}}}."""
    if not os.path.exists(DB_PATH):
        sys.exit(f"No database at {DB_PATH}. Run: python3 token_tracker.py --backfill")
    conn = sqlite3.connect(DB_PATH)
    sql = """SELECT timestamp, model, input_tokens, output_tokens,
                    cache_creation_input_tokens, cache_read_input_tokens
             FROM usage WHERE model != '<synthetic>'"""
    params = []
    if date_from:
        sql += " AND substr(timestamp, 1, 10) >= ?"
        params.append(date_from)
    if date_to:
        sql += " AND substr(timestamp, 1, 10) <= ?"
        params.append(date_to)

    groups = defaultdict(lambda: defaultdict(empty))
    for ts, model, i, o, cw, cr in conn.execute(sql, params):
        key = {"day": (ts or "")[:10], "model": model}.get(by, "total")
        t = groups[key][model]
        t["input"] += i or 0
        t["output"] += o or 0
        t["cache_write"] += cw or 0
        t["cache_read"] += cr or 0
    conn.close()
    return groups


def run_methods(model_tok, opts):
    """Call every method module and add total_loc where it makes sense."""
    results = {}
    for module in MODULES:
        results.update(module.estimates(model_tok, opts))
    for r in results.values():
        if "op_loc" in r:
            r["total_loc"] = r["op_loc"] + r.get("embodied", 0) + r.get("training", 0)
    return results


def fmt(v):
    return "-" if v is None else f"{v:,.2f}"


def print_block(title, tok, results):
    print(f"\n== {title} ==")
    print("tokens  " + "  ".join(f"{k}: {tok[k]:,}" for k in TOKEN_TYPES))
    w = max(len(m) for m in results)
    print(f"{'method':<{w}}  " + "  ".join(f"{h:>12}" for _, h in COLUMNS))
    for name, r in results.items():
        print(f"{name:<{w}}  " + "  ".join(f"{fmt(r.get(k)):>12}" for k, _ in COLUMNS))


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--by", choices=["total", "day", "model"], default="total")
    p.add_argument("--from", dest="date_from", help="first day, YYYY-MM-DD (UTC)")
    p.add_argument("--to", dest="date_to", help="last day, YYYY-MM-DD (UTC)")
    p.add_argument("--cache", choices=list(watershed.CACHE_WEIGHTS), default="discount",
                   help="Watershed cache treatment (default: discount, 0.1x read / 1.25x write)")
    p.add_argument("--grid", type=float, help="Watershed location-based grid intensity, gCO2e/kWh (default 341)")
    p.add_argument("--grid-market", type=float, help="Watershed market-based grid intensity, gCO2e/kWh (default: same as location)")
    p.add_argument("--csv", help="write results to this CSV file")
    opts = p.parse_args()

    groups = load(opts.date_from, opts.date_to, opts.by)
    if not groups:
        sys.exit("No usage in that range.")

    rows = []
    for key in sorted(groups):
        model_tok = groups[key]
        tok = sum_models(model_tok)
        results = run_methods(model_tok, opts)
        print_block(key, tok, results)
        for name, r in results.items():
            rows.append({opts.by: key, "method": name, **tok,
                         **{k: r.get(k) for k, _ in COLUMNS}})

    print(f"\nWatershed cache treatment: {opts.cache}. "
          "kg = kgCO2e; '-' = not covered by the method. "
          "total loc = operational (location-based) + embodied + training.")
    unknown = claudecarbon.unknown_models({m for g in groups.values() for m in g})
    if unknown:
        print(f"ClaudeCarbon used {claudecarbon.DEFAULT_FAMILY} factors for: {', '.join(unknown)}")

    if opts.csv:
        with open(opts.csv, "w", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        print(f"Wrote {opts.csv}")


if __name__ == "__main__":
    main()
