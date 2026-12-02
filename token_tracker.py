#!/usr/bin/env python3
"""
Claude Code token usage tracker: fills the usage store (see usage_store.py).

  python3 token_tracker.py                # run as a Claude Code hook (reads hook JSON on stdin)
  python3 token_tracker.py --backfill     # import every past transcript
  python3 token_tracker.py --summary      # tokens per day and model
  python3 token_tracker.py --export-csv out.csv
"""
import csv
import glob
import json
import os
import sys

from usage_store import UsageStore

PROJECTS_DIR = os.path.expanduser("~/.claude/projects")


def hook_transcripts(payload):
    """The transcripts a hook payload points to, plus subagent transcripts stored beside them."""
    paths = {os.path.expanduser(p) for p in
             (payload.get("transcript_path"), payload.get("agent_transcript_path")) if p}
    for p in list(paths):
        paths.update(glob.glob(os.path.join(os.path.splitext(p)[0], "subagents", "*.jsonl")))
    return [p for p in paths if os.path.isfile(p)]


def hook_mode():
    # Never break Claude Code: report any error on stderr and exit 0.
    try:
        payload = json.load(sys.stdin)
        with UsageStore.open() as store:
            store.record_transcripts(hook_transcripts(payload))
    except Exception as e:
        print(f"token_tracker error: {e}", file=sys.stderr)


def backfill():
    files = glob.glob(os.path.join(PROJECTS_DIR, "**", "*.jsonl"), recursive=True)
    with UsageStore.open() as store:
        n = store.record_transcripts(files)
    print(f"Scanned {len(files)} transcripts, read {n} usage lines.")


def summary():
    with UsageStore.open() as store:
        days = store.token_counts(by="day")
    print(f"{'day':<11}{'model':<30}{'reqs':>6}{'input':>12}{'output':>12}{'cache_w':>12}{'cache_r':>14}")
    for day in sorted(days, reverse=True):
        for model, t in days[day].items():
            print(f"{day or '?':<11}{(model or '?')[:29]:<30}{t['requests']:>6}{t['input']:>12,}"
                  f"{t['output']:>12,}{t['cache_write']:>12,}{t['cache_read']:>14,}")


def export_csv(out):
    with UsageStore.open() as store, open(out, "w", newline="") as f:
        rows = store.requests()
        first = next(rows, None)
        if first is None:
            sys.exit("The usage store is empty.")
        w = csv.DictWriter(f, fieldnames=list(first))
        w.writeheader()
        w.writerow(first)
        w.writerows(rows)
    print(f"Exported to {out}")


if __name__ == "__main__":
    args = sys.argv[1:]
    if "--backfill" in args:
        backfill()
    elif "--summary" in args:
        summary()
    elif "--export-csv" in args:
        export_csv(args[args.index("--export-csv") + 1])
    else:
        hook_mode()
