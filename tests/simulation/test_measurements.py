"""Recount committed P5 evidence without the JS scheduler, comparator or a running host."""

import json
import math
import statistics
import unittest
from pathlib import Path


def read(name):
    root = Path(__file__).resolve().parents[2] / "docs/measurements/simulation"
    return json.loads((root / (name + ".json")).read_text())


class Measurements(unittest.TestCase):
    def check_work(self, row, rounds):
        job = row["job"]
        n = job["worlds"] * rounds
        self.assertEqual(row["checked"], n)
        self.assertEqual(row["transitions"], n)
        self.assertEqual(row["ticks"], 12 * n)
        self.assertEqual(row["episodes"], rounds // 10 * job["worlds"])
        self.assertEqual(row["stepCalls"], rounds * math.ceil(job["worlds"] / job["batch"]))
        self.assertEqual(row["resetCalls"], rounds // 10)
        for key in ("early", "queryCalls", "failures", "discarded", "borrowed",
                    "traceErrors", "remainingWorlds"):
            self.assertEqual(row[key], 0, key)
        if job["route"] != "policy":
            self.assertAlmostEqual(row["reward"], -n / 1000, delta=1e-5)
            self.assertEqual(row["first"]["input"]["actions"],
                             {s: {"skill": 0, "move": [0, 0]} for s in ("blue", "red")})
        if job["route"] in ("grpc", "policy"):
            self.assertEqual(row["wireChecked"], n)
            self.assertEqual(row["steps"], row["stepCalls"])

    def test_one_decision(self):
        rows = [r for r in read("03/64")["rows"] if r["job"]["route"] == "grpc"]
        seen = []
        for row in rows:
            self.check_work(row, 1)
            self.assertEqual(row["transitions"], 64)
            seen.append((row["job"]["workers"], row["batch"], row["steps"]))
        self.assertCountEqual(seen, [(w, b, c) for w in (2, 4)
                                     for b, c in ((1, 64), (16, 4), (64, 1))])

    def test_matrix_and_scale(self):
        expected = [(path, n, w, width)
                    for n in (1, 64, 256)
                    for path in ("serial", "pool", "grpc", "policy")
                    for w in ((0,) if path == "serial" else (1, 2, 4, 8)) if w <= n
                    for width in (1, 16, 64) if width <= n]
        for source in ("04/matrix", "04/scale"):
            report = read(source)
            actual = []
            for row in report["rows"]:
                self.check_work(row, 10)
                actual.append(tuple(row["job"][k] for k in ("route", "worlds", "workers", "batch")))
            self.assertCountEqual(actual, expected if source == "04/matrix" else [
                (p, 1024, 0 if p == "serial" else 2, 64) for p in ("serial", "pool", "grpc", "policy")])

    def test_timed_pairs(self):
        report = read("04/paired")
        plan = report["plan"]
        self.assertIs(plan["isolated"], True)
        self.assertEqual((plan["warmup"], plan["seconds"], plan["pairs"], plan["seed"],
                          plan["limit"]), (10, 60, 5, 71, 120))
        rates = {1: [], 64: []}
        peaks, latencies = [], []
        rows = report["rows"]
        for i, (r, width) in enumerate(zip(rows, [1, 64, 64, 1, 1, 64, 64, 1, 1, 64], strict=True)):
            self.assertEqual(r["job"], dict(route="grpc", worlds=64, workers=2, pair=i // 2 + 1,
                                            batch=width))
            self.assertEqual((r["device"], r["seed"], r["batch"], r["worlds"]),
                             (report["environment"], 71, width, 64))
            self.assertEqual(r["first"], rows[0]["first"])
            self.assertGreaterEqual(r["warmupMs"], 10000)
            self.assertGreaterEqual(r["elapsedMs"], 60000)
            self.check_work(r, r["rounds"])
            self.assertEqual(r["reused"], r["transitions"])
            self.assertEqual(r["free"], 64)
            for key in ("queued", "cancelled", "recovered", "subscriptions", "remainingWorkers"):
                self.assertEqual(r[key], 0, key)
            rate = 1000 * 64 * r["rounds"] / r["elapsedMs"]
            self.assertAlmostEqual(rate, r["transitionsPerSec"])
            rates[width].append(rate)
            peak = r["rssPeakBytes"] + r["rssBytes"]
            self.assertEqual(peak, r["peakBytes"])
            self.assertTrue(0 < r["p50Ms"] <= r["p95Ms"] <= r["p99Ms"] <= r["elapsedMs"])
            if width == 64:
                peaks.append(peak)
                latencies.append(r["p95Ms"])
        base, candidate = rates[1], rates[64]
        wins = sum(b > a for a, b in zip(base, candidate, strict=True))
        gain = statistics.median(candidate) - statistics.median(base)
        spread = max(base) - min(base)
        within = max(latencies) <= 250 and max(peaks) <= 2 * 1024**3
        adopt = wins >= 4 and gain > spread and within
        self.assertTrue(adopt)
        # Only after independent reconstruction, check the recorded decision.
        saved, = report["results"]
        self.assertEqual((wins, within, adopt), (saved["wins"], saved["withinBudget"], saved["adopt"]))
        self.assertAlmostEqual(gain, saved["gain"])
        self.assertAlmostEqual(spread, saved["spread"])
        print(json.dumps(dict(transitions=sum(r["checked"] for r in rows), wins=wins,
                              medians=list(map(statistics.median, (base, candidate))),
                              gain=gain, spread=spread, maxP95Ms=max(latencies),
                              peakBytes=max(peaks), adopt=adopt)))


if __name__ == "__main__":
    unittest.main()
