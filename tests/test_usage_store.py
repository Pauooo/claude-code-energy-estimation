"""Tests for the usage store. Run from the project folder: python3 -m unittest"""
import json
import os
import tempfile
import unittest

from usage_store import UsageStore


def assistant(request_id, day="2026-11-03", model="claude-opus-4-5", session="s1",
              input=0, output=0, cache_write=0, cache_read=0):
    return {
        "type": "assistant",
        "requestId": request_id,
        "sessionId": session,
        "timestamp": f"{day}T10:00:00.000Z",
        "message": {"model": model, "usage": {
            "input_tokens": input,
            "output_tokens": output,
            "cache_creation_input_tokens": cache_write,
            "cache_read_input_tokens": cache_read,
        }},
    }


class UsageStoreTest(unittest.TestCase):
    def setUp(self):
        self.store = UsageStore.open(":memory:")
        self.dir = tempfile.TemporaryDirectory()

    def tearDown(self):
        self.store.close()
        self.dir.cleanup()

    def record(self, *lines):
        path = os.path.join(self.dir.name, f"t{len(os.listdir(self.dir.name))}.jsonl")
        with open(path, "w") as f:
            for line in lines:
                f.write((line if isinstance(line, str) else json.dumps(line)) + "\n")
        self.store.record_transcripts([path])

    def test_streamed_request_counts_once_with_largest_counts(self):
        self.record(
            assistant("r1", input=10, output=1, cache_read=500),
            assistant("r1", input=10, output=40, cache_read=500),
        )
        self.record(assistant("r1", input=10, output=5, cache_read=500))  # seen again later

        counts = self.store.token_counts()["total"]["claude-opus-4-5"]
        self.assertEqual(counts, {"input": 10, "output": 40, "cache_write": 0,
                                  "cache_read": 500, "requests": 1})

    def test_skips_lines_that_are_not_requests(self):
        self.record(
            "not json",
            "",
            {"type": "user", "requestId": "u1", "message": {"usage": {"input_tokens": 9}}},
            {"type": "assistant", "requestId": "r0", "message": {"model": "m"}},  # no usage
            assistant("r1", input=3),
        )
        self.assertEqual(self.store.totals()["requests"], 1)

    def test_synthetic_requests_are_not_counted(self):
        self.record(assistant("r1", input=3), assistant("r2", model="<synthetic>"))
        self.assertEqual(list(self.store.token_counts()["total"]), ["claude-opus-4-5"])
        self.assertEqual(self.store.totals()["requests"], 1)

    def test_groups_by_day_and_model_within_date_range(self):
        self.record(
            assistant("r1", day="2026-11-01", input=1),
            assistant("r2", day="2026-11-02", input=2, session="s2"),
            assistant("r3", day="2026-11-02", input=4, model="claude-haiku-4-5", session="s2"),
            assistant("r4", day="2026-11-03", input=8, session="s3"),
        )
        by_day = self.store.token_counts("day", "2026-11-02", "2026-11-03")
        self.assertEqual(sorted(by_day), ["2026-11-02", "2026-11-03"])
        self.assertEqual(by_day["2026-11-02"]["claude-haiku-4-5"]["input"], 4)

        by_model = self.store.token_counts("model", date_from="2026-11-02")
        self.assertEqual(by_model["claude-opus-4-5"]["claude-opus-4-5"]["input"], 10)

        self.assertEqual(self.store.totals("2026-11-02", "2026-11-03"),
                         {"requests": 3, "sessions": 2,
                          "first_day": "2026-11-02", "last_day": "2026-11-03"})

    def test_missing_transcript_raises(self):
        with self.assertRaises(OSError):
            self.store.record_transcripts([os.path.join(self.dir.name, "missing.jsonl")])


if __name__ == "__main__":
    unittest.main()
