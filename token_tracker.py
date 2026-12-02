#!/usr/bin/env python3
"""
Claude Code token usage tracker.

Hook mode (default): reads the hook JSON from stdin, parses the session
transcript and upserts one row per API request into a SQLite database.

  python3 token_tracker.py                # run as a Claude Code hook
  python3 token_tracker.py --backfill     # import every past transcript
  python3 token_tracker.py --summary      # print totals per day / model
  python3 token_tracker.py --export-csv out.csv

Database: ~/Dev/token-usage/token-usage.db (override with CLAUDE_TOKEN_DB)
"""
import glob
import json
import os
import sqlite3
import sys

DB_PATH = os.path.expanduser(os.environ.get("CLAUDE_TOKEN_DB", "~/Dev/token-usage/token-usage.db"))
PROJECTS_DIR = os.path.expanduser("~/.claude/projects")

SCHEMA = """
CREATE TABLE IF NOT EXISTS usage (
    request_id                  TEXT PRIMARY KEY,
    session_id                  TEXT,
    timestamp                   TEXT,
    model                       TEXT,
    cwd                         TEXT,
    is_sidechain                INTEGER,
    input_tokens                INTEGER,
    output_tokens               INTEGER,
    cache_creation_input_tokens INTEGER,
    cache_read_input_tokens     INTEGER,
    transcript_path             TEXT
);
CREATE INDEX IF NOT EXISTS idx_usage_session ON usage(session_id);
CREATE INDEX IF NOT EXISTS idx_usage_ts ON usage(timestamp);
"""

# One API request is streamed into several transcript lines that share the
# same requestId; output_tokens can grow between them, so keep the max.
UPSERT = """
INSERT INTO usage VALUES (?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(request_id) DO UPDATE SET
    input_tokens                = MAX(input_tokens, excluded.input_tokens),
    output_tokens               = MAX(output_tokens, excluded.output_tokens),
    cache_creation_input_tokens = MAX(cache_creation_input_tokens, excluded.cache_creation_input_tokens),
    cache_read_input_tokens     = MAX(cache_read_input_tokens, excluded.cache_read_input_tokens);
"""


def connect():
    os.makedirs(os.path.dirname(DB_PATH), exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=10)
    conn.executescript(SCHEMA)
    return conn


def rows_from_transcript(path):
    try:
        f = open(path, "r", encoding="utf-8")
    except OSError:
        return
    with f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue
            if entry.get("type") != "assistant":
                continue
            msg = entry.get("message") or {}
            usage = msg.get("usage")
            request_id = entry.get("requestId") or msg.get("id")
            if not usage or not request_id:
                continue
            yield (
                request_id,
                entry.get("sessionId"),
                entry.get("timestamp"),
                msg.get("model"),
                entry.get("cwd"),
                1 if entry.get("isSidechain") else 0,
                usage.get("input_tokens", 0) or 0,
                usage.get("output_tokens", 0) or 0,
                usage.get("cache_creation_input_tokens", 0) or 0,
                usage.get("cache_read_input_tokens", 0) or 0,
                path,
            )


def ingest(conn, paths):
    n = 0
    for p in paths:
        rows = list(rows_from_transcript(p))
        conn.executemany(UPSERT, rows)
        n += len(rows)
    conn.commit()
    return n


def hook_mode():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return  # never break Claude Code
    paths = {data.get("transcript_path"), data.get("agent_transcript_path")}
    paths = [os.path.expanduser(p) for p in paths if p]
    # Subagent transcripts may live next to the session file
    for p in list(paths):
        base = os.path.splitext(p)[0]
        paths += glob.glob(os.path.join(base, "subagents", "*.jsonl"))
    ingest(connect(), paths)


def backfill():
    files = glob.glob(os.path.join(PROJECTS_DIR, "**", "*.jsonl"), recursive=True)
    n = ingest(connect(), files)
    print(f"Scanned {len(files)} transcripts, processed {n} usage lines -> {DB_PATH}")


def summary():
    conn = connect()
    q = """
    SELECT substr(timestamp,1,10) AS day, model, COUNT(*) AS requests,
           SUM(input_tokens), SUM(output_tokens),
           SUM(cache_creation_input_tokens), SUM(cache_read_input_tokens)
    FROM usage GROUP BY day, model ORDER BY day DESC, model
    """
    print(f"{'day':<11}{'model':<30}{'reqs':>6}{'input':>12}{'output':>12}{'cache_w':>12}{'cache_r':>14}")
    for r in conn.execute(q):
        print(f"{r[0] or '?':<11}{(r[1] or '?')[:29]:<30}{r[2]:>6}{r[3]:>12,}{r[4]:>12,}{r[5]:>12,}{r[6]:>14,}")


def export_csv(out):
    import csv
    conn = connect()
    cur = conn.execute("SELECT * FROM usage ORDER BY timestamp")
    with open(out, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow([d[0] for d in cur.description])
        w.writerows(cur)
    print(f"Exported to {out}")


if __name__ == "__main__":
    args = sys.argv[1:]
    try:
        if "--backfill" in args:
            backfill()
        elif "--summary" in args:
            summary()
        elif "--export-csv" in args:
            export_csv(args[args.index("--export-csv") + 1])
        else:
            hook_mode()
    except Exception as e:
        print(f"token_tracker error: {e}", file=sys.stderr)
        sys.exit(0)