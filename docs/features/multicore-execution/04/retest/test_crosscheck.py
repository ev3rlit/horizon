"""Mutation checks for the independent P3 audit. Only temporary copies change."""
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import crosscheck as audit


class CheckClock(unittest.TestCase):
    def test_partial_positive_denominator(self):
        record = {"consecutive": [250] * 122 + [251] * 6 + [0] * 8064, "empty": [0] * 8192}
        self.assertTrue(audit.admissible(record))
        record["consecutive"][0] = 251
        self.assertFalse(audit.admissible(record))
        record["consecutive"][0] = 0
        self.assertFalse(audit.admissible(record))

    def test_exact_empty_cutoff(self):
        record = {"consecutive": [1] * 8192, "empty": [251] * 409 + [250] * 7783}
        self.assertTrue(audit.admissible(record))
        record["empty"][-1] = 251
        self.assertFalse(audit.admissible(record))

    def test_seed_and_order_substitution(self):
        for field in ("seed", "order", "role"):
            reg = audit.read(audit.HERE / "registration.json")
            if field == "seed":
                reg[field] = "another"
            else:
                reg["slots"][0][field] = "AB"
            with self.assertRaises(AssertionError):
                audit.check_schedule(reg)

    def test_evidence_cannot_be_extended_after_stop(self):
        reg = audit.read(audit.HERE / "registration.json")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "data"
            shutil.copytree(audit.DATA, folder)
            with patch.object(audit, "DATA", folder):
                audit.check_journal(reg)
                (folder / "result-1.json.gz").write_bytes(b"unregistered")
                with self.assertRaises(AssertionError):
                    audit.check_journal(reg)

    def test_stop_reason_and_raw_clock_are_bound(self):
        reg = audit.read(audit.HERE / "registration.json")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "data"
            shutil.copytree(audit.DATA, folder)
            with patch.object(audit, "DATA", folder):
                path = folder / "events.jsonl"
                text = path.read_text()
                lines = text.splitlines()
                last = json.loads(lines[-1])
                last["reason"] = "time"
                path.write_text("\n".join([*lines[:-1], json.dumps(last)]) + "\n")
                with self.assertRaises(AssertionError):
                    audit.check_journal(reg)
                path.write_text(text)
                (folder / "host.json.gz").write_bytes(b"wrong clock")
                with self.assertRaises(AssertionError):
                    audit.check_journal(reg)


if __name__ == "__main__":
    unittest.main()
