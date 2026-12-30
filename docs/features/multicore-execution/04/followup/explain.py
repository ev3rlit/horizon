"""Secondary analyses of the sealed A/A samples. Never use these to admit a run."""

import csv
import gzip
import io
import json
import sys
from decimal import Decimal as D
from statistics import median

from crosscheck import ROOT, OLD, DATA, TAB, NODE, load, p, table, union_ms


def within(x, y):
    return 20 * max(x, y) <= 21 * min(x, y)


def excess(fast, slow):
    # Minimum number of slower observations that would need to reach the
    # limit. The faster distribution, including its p95, stays fixed.
    ceiling = 21 * p(fast, 95)
    n = len(slow)
    return max(0, sum(20 * x > ceiling for x in slow) - n // 20)


def arm(pair, label, warm):
    wall = pair[label]["elapsed"]
    diag = pair["diagnostics"]
    spans = diag["arms"][label]["spans"][warm:]
    assert len(spans) == len(wall)
    gc = [1000 * union_ms(s, diag["gc"]) for s in spans]
    cpu = [u + s for _, _, u, s in spans]
    return wall, cpu, gc


def sensitivity(a, b):
    wa, ca, ga = a
    wb, cb, gb = b
    fast, slow = sorted((wa, wb), key=lambda seq: p(seq, 95))
    result = {
        "slower": "A" if slow is wa else "B",
        "excess": excess(fast, slow),
        "p50_ok": int(within(p(wa, 50), p(wb, 50))),
        "p95_ok": int(within(p(wa, 95), p(wb, 95))),
        "cpu95_ok": int(within(p(ca, 95), p(cb, 95))),
    }
    assert bool(result["p95_ok"]) == (result["excess"] == 0)
    for percent in (50, 75, 100):
        def adjusted(wall, gc):
            return p([max(D(0), x - percent * g / 100) for x, g in zip(wall, gc)], 95)
        result[f"less_{percent}_ok"] = int(within(adjusted(wa, ga), adjusted(wb, gb)))
    return result


def check_start():
    def quiet(w):
        return (len(w["ticks"]) == 5 and min(t["idle"] for t in w["ticks"]) >= .7
                and w["load"][0] <= w["cores"] and w["concurrent"] == 0)

    with gzip.open(ROOT / "windows.jsonl.gz") as f:
        windows = [json.loads(line) for line in f]
    rejected = json.loads((ROOT / "busy-before-setup.json").read_text())
    assert not quiet(rejected)
    admitted = [w for w in windows if quiet(w)]
    assert len(admitted) == 5
    for w, following in zip(admitted, admitted[1:] + [None]):
        name = w["name"]
        good = load(DATA / (name + ".json.gz"))["meta"]["window"]
        if following and following["name"] == name:
            assert name == "P0_node_sync-10-0"
            assert w["ticks"][-1]["at"] <= rejected["started"]
            assert rejected["ticks"][-1]["at"] <= following["started"]
        else:
            assert w["ticks"][-1]["at"] <= good["started"]
    assert len({w["name"] for w in admitted}) == 4
    print("start windows", len(windows), "admitted", len(admitted), "busy before setup", 1)


def write(name, rows):
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=list(rows[0]), delimiter="\t", lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    file = TAB / (name + ".tsv")
    if sys.argv[1] == "--save" and not file.exists():
        with file.open("x") as stream:
            stream.write(out.getvalue())
    assert file.read_text() == out.getvalue(), file


def run():
    check_start()
    ranks, summary, waits, times = [], [], [], []
    ledger = {r["id"]: r for r in table("ledger")}
    details = {(r["case"], int(r["pair"]), r["side"]): r for r in table("arms")}
    for name, side in NODE.items():
        doc = load(DATA / f"P0_node_{name}.json.gz")
        assert doc["complete"] and doc["mode"] == "AA" and len(doc["pairs"]) == 5
        old = load(OLD / "data" / ledger[name]["stage"] / "node" / (name + ".json.gz"))
        assert old["cfg"] == doc["cfg"]
        prior = [pair[side]["elapsed"] for pair in old["pairs"]]
        n = int(doc["cfg"]["count"])
        warm = int(doc["cfg"]["warm"])
        current, background = [], []
        seen = hits = tail = tail_hits = half = low_cpu = last_slower = 0
        duration = coverage = D(0)
        for pair in doc["pairs"]:
            a, b = (arm(pair, s, warm) for s in "AB")
            row = {"case": name, "pair": pair["number"], "order": pair["order"], **sensitivity(a, b)}
            ranks.append(row)
            first, second = (a[0], b[0]) if pair["order"] == "AB" else (b[0], a[0])
            times.append(dict(
                case=name, pair=pair["number"], order=pair["order"],
                a_us=sum(a[0]), b_us=sum(b[0]),
                second_first_50=round(p(second, 50) / p(first, 50), 7),
                second_first_95=round(p(second, 95) / p(first, 95), 7),
                second_first_99=round(p(second, 99) / p(first, 99), 7),
                second_first_total=round(sum(second) / sum(first), 7),
            ))
            for label, (wall, cpu, gc) in zip("AB", (a, b)):
                detail = details[name, pair["number"], label]
                current.append(wall)
                background.append(D(detail["arm_other_fraction"]))
                assert len(wall) == n
                last_slower += median(wall[-10:]) > median(wall[:10])
                mark = p(wall, 95)
                for i, (t, c, g) in enumerate(zip(wall, cpu, gc), 1):
                    duration += t
                    coverage += g
                    seen += 1
                    hits += g > 0
                    tail += t >= mark
                    tail_hits += t >= mark and g > 0
                    half += 2 * g >= t
                    if 2 * c < t:
                        low_cpu += 1
                        waits.append(dict(case=name, pair=pair["number"], side=label,
                                          sample=i, wall_us=t, cpu_us=c, gc_us=round(g, 3)))
        assert seen == 10 * n
        detail_rows = [r for r in table("arms") if r["case"] == name]
        for key, expected in zip(("slow", "slow_gc", "all_gc", "all_low_cpu"),
                                 (tail, tail_hits, hits, low_cpu)):
            assert sum(int(r[key]) for r in detail_rows) == expected
        fields = {k: sum(r[k] for r in ranks[-5:]) for k in row if k.endswith("_ok")}
        assert fields["p95_ok"] == int(next(r["within"] for r in table("summary")
                                           if r["phase"] == "P0" and r["case"] == name))
        summary.append(dict(case=name, n=seen, all_gc=hits, tail=tail, tail_gc=tail_hits,
                            half_gc=half, gc_pct=round(100 * coverage / duration, 3),
                            low_cpu=low_cpu, last10_slower=last_slower,
                            other_min=min(background), other_median=median(background),
                            other_max=max(background), prior_build=ledger[name]["stage"],
                            prior_side=side, prior_us=median(p(x, 95) for x in prior),
                            aa_us=median(p(x, 95) for x in current), **fields))
    write("times", times)
    write("rank", ranks)
    write("tails", summary)
    write("low-cpu", waits)
    print("misses", sum(r["excess"] > 0 for r in ranks),
          "one sample beyond", sum(r["excess"] == 1 for r in ranks),
          "two samples beyond", sum(r["excess"] == 2 for r in ranks))


if __name__ == "__main__":
    assert __debug__ and sys.argv[1:] in (["--save"], ["--check"])
    run()
