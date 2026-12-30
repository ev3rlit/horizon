"""Independent arithmetic check of the archived pair and summary tables.

Only the Python standard library is needed. Read decimal microseconds directly
from gzip files, without running the engine or the JavaScript calculator.
"""

import csv
import gzip
import json
from collections import Counter
from decimal import Decimal
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent
KEY = ("build", "host", "case")


def table(name, columns):
    with (ROOT / "tables" / name).open(encoding="utf-8", newline="") as file:
        rows = list(csv.DictReader(file, delimiter="\t"))
    index = {tuple(row[k] for k in columns): row for row in rows}
    assert len(index) == len(rows), name
    return index


def match(row, name, expected):
    # The tables retain nine significant digits.
    actual = Decimal(row[name])
    assert abs(actual - expected) <= abs(expected) * Decimal("5.1e-9"), (
        row["build"], row["host"], row["case"], name, actual, expected
    )


def checkpoint_bound(record):
    """Optimistic diagnostic only. The scored series always keeps all rounds."""
    shares, bounds = [], []
    for pair in record["pairs"]:
        candidate = pair["B"]
        rounds = [
            i
            for i, sample in enumerate(candidate["timing"])
            if any(packet[5] == "checkpoint" for packet in sample["packets"])
        ]
        assert rounds == [20, 84]
        whole = sum(map(Decimal, candidate["elapsed"]))
        cost = sum(Decimal(candidate["elapsed"][i]) for i in rounds)
        shares.append(cost / whole)
        bounds.append(sum(map(Decimal, pair["A"]["elapsed"])) / (whole - cost))
    print("B3 node worldProfile-100-4: checkpoint rounds, median share",
          f"{median(shares):.2%}, speed ceiling if only these rounds change",
          f"{median(bounds):.4f}x")


def check():
    if not __debug__:
        raise RuntimeError("Run without -O so all assertions are enabled")
    pairs = table("pairs.tsv", KEY + ("pair",))
    summary = table("summary.tsv", KEY)
    decisions = table("decisions.tsv", ("host", "case"))
    counts = Counter()
    total = 0
    for file in sorted((ROOT / "data").glob("*/*/*.json.gz")):
        with gzip.open(file, "rt", encoding="utf-8") as raw:
            record = json.load(raw, parse_float=Decimal)
        build, host, name = file.relative_to(ROOT / "data").parts
        key = (build, host, name[:-8])
        assert record["complete"] and record["cfg"]["id"] == key[2]
        if key == ("B3", "node", "worldProfile-100-4"):
            checkpoint_bound(record)
        row = summary.pop(key)
        measures = {"p95": [], "p99": [], "speed": []}
        assert len(record["pairs"]) == 5
        for i, pair in enumerate(record["pairs"], 1):
            entry = pairs.pop((*key, str(i)))
            assert entry["order"] == pair["order"] == ("AB" if i % 2 else "BA")
            assert pair["A"]["hash"] == pair["B"]["hash"]
            values = {}
            for side in "AB":
                series = sorted(map(Decimal, pair[side]["elapsed"]))
                n = len(series)
                assert n == record["cfg"]["count"] and n in (100, 500)
                # Skip the upper 5% and 1% for the two nearest ranks.
                values[side] = (series[-1 - n // 20], series[-1 - n // 100], sum(series))
                for label, x in zip(("p95", "p99", "total"), values[side]):
                    match(entry, f"{side.lower()}_{label}_us", x)
                total += n
            a, b = values["A"], values["B"]
            for metric, value in zip(measures, (b[0] / a[0], b[1] / a[1], a[2] / b[2])):
                match(entry, metric, value)
                measures[metric].append(value)
            counts[key[1:]] += 1
        for metric, values in measures.items():
            for label, fn in (("min", min), ("median", median), ("max", max)):
                match(row, f"{metric}_{label}", fn(values))
        assert int(row["p95_wins"]) == sum(x < 1 for x in measures["p95"])
        assert int(row["speed_wins"]) == sum(x > 1 for x in measures["speed"])
    assert not pairs and not summary and decisions.keys() == counts.keys()
    for key, count in counts.items():
        assert count == int(decisions[key]["pairs_used"]) <= 20
    print(len(counts), "conditions,", sum(counts.values()), "pairs,", total, "timed samples")


if __name__ == "__main__":
    check()
