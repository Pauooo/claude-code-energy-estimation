"""
Usage store: every request read from Claude Code transcripts, in SQLite.

    with UsageStore.open() as store:
        store.record_transcripts(paths)
        store.token_counts(by="day", date_from="2026-11-01")
        store.totals()

Database: token-usage.db next to this file, or the path in CLAUDE_TOKEN_DB.
Days are UTC; date ranges include both ends. Synthetic requests are never counted.
"""
import json
import os
import sqlite3
from collections import defaultdict

from methods.tokens import TOKEN_TYPES

DEFAULT_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "token-usage.db")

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

# One request is streamed over several transcript lines sharing its request id;
# the token counts can grow between them, so keep the largest.
UPSERT = """
INSERT INTO usage VALUES (?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(request_id) DO UPDATE SET
    input_tokens                = MAX(input_tokens, excluded.input_tokens),
    output_tokens               = MAX(output_tokens, excluded.output_tokens),
    cache_creation_input_tokens = MAX(cache_creation_input_tokens, excluded.cache_creation_input_tokens),
    cache_read_input_tokens     = MAX(cache_read_input_tokens, excluded.cache_read_input_tokens);
"""

# Column holding each token type.
COLUMNS = {
    "input": "input_tokens",
    "output": "output_tokens",
    "cache_write": "cache_creation_input_tokens",
    "cache_read": "cache_read_input_tokens",
}
assert list(COLUMNS) == TOKEN_TYPES

GROUP_BY = {"total": "'total'", "day": "substr(timestamp, 1, 10)", "model": "model"}


class UsageStore:
    def __init__(self, conn):
        self.conn = conn

    @classmethod
    def open(cls, path=None):
        """Open (and create if needed) the store at path, CLAUDE_TOKEN_DB, or DEFAULT_PATH."""
        path = path or os.path.expanduser(os.environ.get("CLAUDE_TOKEN_DB", DEFAULT_PATH))
        if path != ":memory:":
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        conn = sqlite3.connect(path, timeout=10)
        conn.executescript(SCHEMA)
        return cls(conn)

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.close()

    def close(self):
        self.conn.close()

    def record_transcripts(self, paths):
        """Record the requests in these transcripts; return how many transcript lines were read.

        Raises OSError if a transcript cannot be opened. Lines that are not
        valid JSON, not from the assistant, or carry no usage are skipped.
        """
        n = 0
        for path in paths:
            rows = list(_rows_from_transcript(path))
            self.conn.executemany(UPSERT, rows)
            n += len(rows)
        self.conn.commit()
        return n

    def token_counts(self, by="total", date_from=None, date_to=None):
        """{group: {model: {input, output, cache_write, cache_read, requests}}}.

        by: "total" (one group named "total"), "day" (YYYY-MM-DD) or "model".
        """
        sums = ", ".join(f"SUM({c})" for c in COLUMNS.values())
        where, params = _where(date_from, date_to)
        sql = (f"SELECT {GROUP_BY[by]} AS g, model, {sums}, COUNT(*) FROM usage {where} "
               "GROUP BY g, model ORDER BY g, model")
        groups = defaultdict(dict)
        for g, model, *counts in self.conn.execute(sql, params):
            groups[g][model] = dict(zip(TOKEN_TYPES + ["requests"], (c or 0 for c in counts)))
        return dict(groups)

    def totals(self, date_from=None, date_to=None):
        """{requests, sessions, first_day, last_day}; days are None when there are no requests."""
        where, params = _where(date_from, date_to)
        sql = ("SELECT COUNT(*), COUNT(DISTINCT session_id), "
               f"MIN(substr(timestamp, 1, 10)), MAX(substr(timestamp, 1, 10)) FROM usage {where}")
        requests, sessions, first, last = self.conn.execute(sql, params).fetchone()
        return {"requests": requests, "sessions": sessions, "first_day": first, "last_day": last}

    def requests(self):
        """Every stored request (synthetic ones included) as a dict, oldest first."""
        cur = self.conn.execute("SELECT * FROM usage ORDER BY timestamp")
        names = [d[0] for d in cur.description]
        for row in cur:
            yield dict(zip(names, row))


def _where(date_from, date_to):
    clauses, params = ["model != '<synthetic>'"], []
    if date_from:
        clauses.append("substr(timestamp, 1, 10) >= ?")
        params.append(date_from)
    if date_to:
        clauses.append("substr(timestamp, 1, 10) <= ?")
        params.append(date_to)
    return "WHERE " + " AND ".join(clauses), params


def _rows_from_transcript(path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            try:
                entry = json.loads(line)
            except json.JSONDecodeError:
                continue
            if not isinstance(entry, dict) or entry.get("type") != "assistant":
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
                *(usage.get(c, 0) or 0 for c in COLUMNS.values()),
                path,
            )
