"""Independent arithmetic on 02 tables and original 04 observations. No engine."""

import csv
import gzip
import json
from datetime import datetime, timedelta
from decimal import Decimal as D
from fractions import Fraction as F
from math import comb
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent
OLD = HERE.parents[1] / "04"
PLAN = json.loads((HERE / "plan.json").read_text())


def table(name, folder=HERE):
    with (folder / (name + ".tsv")).open() as stream:
        return list(csv.DictReader(stream, delimiter="\t"))


def raw(file):
    with gzip.open(file) as stream:
        return json.load(stream, parse_float=D)


def check(actual, expected):
    assert abs(F(actual) - F(expected)) <= F(5, 10**10), (actual, expected)


def at_least(n, goals, p):
    return sum(comb(n, i) * p**i * (1 - p)**(n - i) for i in range(goals, n + 1))


def check_sizes():
    choices = []
    sizes = table("sizes")
    assert [int(row["n"]) for row in sizes] == list(range(1, 33))
    for row in sizes:
        n = int(row["n"])
        # Count outcomes with at least r wins, from the other end of the sample.
        candidates = [r for r in range(n // 2 + 1, n + 1)
                      if 36 * at_least(n, r, F(1, 2)) <= F(1, 20)]
        if not candidates:
            assert all(row[k] == "-" for k in row if k != "n")
            continue
        r = min(candidates)
        assert (int(row["needed"]), int(row["k"])) == (r, n - r)
        check(row["coverage"], 1 - 36 * at_least(n, r, F(1, 2)))
        for percent in [80, 90, 95]:
            check(row["at" + str(percent)], at_least(n, r, F(percent, 100)))
        joint = max(0, 2 * at_least(n, r, F(9, 10)) - 1)
        check(row["both"], joint)
        if joint >= F(4, 5):
            choices.append(n)
    assert min(choices) == PLAN["statistics"]["comparisonPerOrder"] == 23
    assert PLAN["statistics"]["allowedOutside"] == 4


def check_replay():
    def p95(xs):
        return sorted(xs)[-1 - len(xs) // 20]

    evidence = table("replay")
    assert len(set((r["id"], r["stage"]) for r in evidence)) == len(evidence) == 8
    flipped = set()
    for row in evidence:
        case, stage = row["id"], row["stage"]
        file = (OLD / "followup/data" / ("P0_node_" + case + ".json.gz") if stage == "AA"
                else OLD / "data" / stage / "node" / (case + ".json.gz"))
        pairs = raw(file)["pairs"]
        ratios = [p95(pair["B"]["elapsed"]) / p95(pair["A"]["elapsed"]) for pair in pairs]
        check(row["paired"], median(ratios))
        for order in ("AB", "BA"):
            check(row[order], median(r for r, pair in zip(ratios, pairs) if pair["order"] == order))
        a, b = [p95([x for pair in pairs for x in pair[label]["elapsed"]]) for label in "AB"]
        check(row["pooled"], b / a)
        if stage == "AA":
            assert row["flips_under_pooling"] == "-"
        else:
            flip = (b * 20 <= a * 21) != (median(ratios) * 20 <= 21)
            assert int(row["flips_under_pooling"]) == flip
            if flip:
                flipped.add(case)
    assert flipped == {"sync-10-0", "fallback-1025-0-1-division", "worldAuto-10-4-unsupported"}


def check_environment():
    with gzip.open(OLD / "followup/windows.jsonl.gz") as stream:
        windows = [json.loads(line, parse_float=D) for line in stream]
    arms = table("arms", OLD / "followup/tables")
    assert (len(windows), len(arms)) == (386, 40)
    assert all(D(a["arm_ms"]) < 1000 for a in arms)
    for r in table("environment"):
        threshold = D(r["min_idle"])
        good = sum(w["concurrent"] == 0 and w["load"][0] <= w["cores"]
                   and min(t["idle"] for t in w["ticks"]) >= threshold for w in windows)
        over = [a for a in arms if D(a["arm_other_fraction"]) > 1 - threshold]
        assert int(r["quiet"]) == good
        assert len(over) == int(r["above"])
        assert len({(a["case"], a["pair"]) for a in over}) == int(r["pairs_above"])
        hidden = sum(D(a["arm_busy_ms"]) - D(a["arm_cpu_ms"]) <=
                     (1 - threshold) * (D(a["arm_all_ms"]) + 10 * (1000 - D(a["arm_ms"])))
                     for a in over)
        assert hidden == int(r["hidden_if_idle"])
        if threshold == D("0.7"):
            assert hidden == len(over) == 5
    clock = raw(OLD / "followup/data/clock.json.gz")
    assert min(v for v in clock["consecutive"] if v > 0) == 5


def check_budgets():
    ledger = {(r["host"], r["id"]): r for r in table("ledger", OLD / "followup/tables")}
    old = sum(int(r["pairs_used"]) for r in table("decisions", OLD / "tables"))
    assert old == 790 and old + sum(int(r["added"]) for r in ledger.values()) == 810
    budget, cost = {"node": 0, "web": 0}, {"node": 0, "web": 0}
    dest = table("limits")
    assert len(dest) == len(ledger) == 9

    def elapsed(end, start):
        change = datetime.fromisoformat(end["at"].replace("Z", "+00:00")) - datetime.fromisoformat(
            start["at"].replace("Z", "+00:00"))
        return change // timedelta(milliseconds=1)

    for r in dest:
        host, case = r["host"], r["id"]
        prior = ledger.pop((host, case))
        ctl = 20 if case == "worldProfile-100-4" else 10
        trace = 2 if host == "node" else 0
        extra = ctl + 46 + trace
        assert [int(r[k]) for k in ("controls", "product", "trace", "added")] == [ctl, 46, trace, extra]
        assert int(r["cap"]) == int(prior["total"]) + extra
        doc = raw(OLD / "data" / prior["stage"] / host / (case + ".json.gz"))
        assert int(r["samples"]) == 2 * doc["cfg"]["count"] * extra
        setup = elapsed(doc["pairs"][0]["point"], doc["meta"]["started"])
        pair = median(elapsed(p["stopped"], p["point"]) for p in doc["pairs"])
        assert setup == int(r["setup_ms"]) and pair == int(r["pair_ms"])
        ms = extra * (setup + pair + 12000)
        check(r["example_s"], F(ms, 1000))
        cost[host] += ms
        budget[host] += extra
    assert budget == {"node": 300, "web": 224} and not ledger
    assert sum(budget.values()) + 810 == 1334
    print("scenario ms", cost, "additional pair ceilings", budget)


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("assertions required")
    check_sizes()
    check_replay()
    check_environment()
    check_budgets()
    print("verified 32 designs, 8 contrasts, 386 preflights, 40 arms and 9 ledgers")
