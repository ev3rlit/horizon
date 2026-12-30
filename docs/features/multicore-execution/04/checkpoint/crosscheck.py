"""Independent reader for the paired checkpoint experiment. No engine or JS imports."""
import csv
import gzip
import hashlib
import json
from collections import Counter
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent


def raw(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def rows(name):
    with (HERE / name).open() as file:
        return list(csv.DictReader(file, delimiter="\t"))


def verify(row, **expected):
    for k, x in expected.items():
        if x is None:
            assert row[k] == "-"
        else:
            assert abs(float(row[k]) - x) < 1e-5, (k, row[k], x)


def metrics(run, web):
    assert run["hash"] == prior["hash"]
    assert run["bytes"] == 2451756
    assert run["resume"]["commit"] == 208
    assert run["ticks"] == list(range(87, 207))
    assert run["commits"] == list(range(89, 209))
    assert run["placement"]["selected"] == "resident"
    assert Counter(o["slot"] for o in run["placement"]["owners"]) == {i: 25 for i in range(4)}
    assert all(run["stopped"][k] == 0 for k in ("bytes", "alive", "used", "retiring", "pending"))
    elapsed, checkpoints, windows, cpu, ordinary = [], {}, [], [], []
    for i, row in enumerate(run["timing"], 1):
        assert row["managed"] == prior["timing"][i-1]["managed"]
        packets = row["packets"]
        assert [p[:10] for p in packets] == [p[:10] for p in prior["timing"][i-1]["packets"]]
        elapsed.append(row["elapsed"])
        jobs = [p for p in packets if p[5] == "checkpoint"]
        if not jobs:
            ordinary.append(row["elapsed"])
            continue
        assert [p[1] for p in jobs] == [0, 1, 2, 3]
        assert sum(p[8] for p in jobs) == {21: 1895298, 85: 2092713}[i]
        checkpoints[i] = row["elapsed"]
        windows.append(min(p[10] for p in packets if p[5] == "run") - min(p[10] for p in jobs))
        if not web:
            cpu.append(row["hostCpu"])
    assert sorted(checkpoints) == [21, 85] and len(ordinary) == 98
    assert len(run["save"]["packets"]) == 4
    assert sum(p[8] for p in run["save"]["packets"]) == 2140477
    ordered = sorted(elapsed)
    return dict(open=run["open"], p50=ordered[49], p95=ordered[94], p99=ordered[98], worst=ordered[99],
                round21=checkpoints[21], round85=checkpoints[85], periodic=sum(checkpoints.values()),
                window=sum(windows), other98=sum(ordinary), total=sum(elapsed), save=run["save"]["elapsed"],
                resume=run["resume"]["elapsed"], close=run["close"], hostCpu=sum(cpu) if cpu else None)


assert __debug__, "Run with Python assertions enabled"
reference = json.loads((HERE / "evidence.json").read_bytes())
for name, digest in reference["files"].items():
    assert hashlib.sha256((HERE / name).read_bytes()).hexdigest() == digest, name
prior = raw(HERE.parent / "observed/data-node/pair-61.json.gz")["pair"]["B"]
pairs = rows("pairs.tsv")
summaries = rows("summary.tsv")
checked = 0
for stage, count in {"control": 4, "pilotC1": 2, "pilotC2": 2, "node": 46, "web": 8}.items():
    data = raw(HERE / "data" / (stage + ".json.gz"))
    assert len(data["records"]) == count
    assert data["run"]["A"]["id"] == "B3"
    assert data["run"]["B"]["id"] == {"control": "B3", "pilotC1": "C1"}.get(stage, "C2")
    measured = []
    for i, entry in enumerate(data["records"], 1):
        p = entry["pair"]
        assert i == entry["i"] and p["order"] == ("AB" if i % 4 in (1, 0) else "BA")
        assert p["image"] == reference["image"] and p["continued"] == reference["continued"]
        sample = {"order": p["order"]}
        for label in "AB":
            sample[label] = metrics(p[label], stage == "web")
            row = pairs.pop(0)
            assert (row["stage"], int(row["i"]), row["label"], row["order"]) == (stage, i, label, p["order"])
            verify(row, **sample[label])
        measured.append(sample)
    for order in ("both", "AB", "BA"):
        group = [s for s in measured if order == "both" or s["order"] == order]
        assert len(group) == (count if order == "both" else count//2)
        for k, v in group[0]["A"].items():
            if v is None:
                continue
            row = summaries.pop(0)
            assert (row["stage"], row["order"], row["metric"]) == (stage, order, k)
            a = [x["A"][k] for x in group]
            b = [x["B"][k] for x in group]
            savings = sorted(x-y for x, y in zip(a, b))
            n = len(savings)
            verify(row, n=n, before_us=median(a), after_us=median(b), saved_us=median(savings),
                   saved_q25_us=savings[(n-1)//4], saved_q75_us=savings[(3*n-1)//4],
                   speedup=median(x/y for x, y in zip(a, b)),
                   reduction_pct=median(100*(x-y)/x for x, y in zip(a, b)),
                   faster=sum(s > 0 for s in savings))
            checked += 1
    print(stage, count, "pairs validated")
assert not summaries and not pairs
print(checked, "summary rows, 12400 measured rounds, 124 cross-resumes")
