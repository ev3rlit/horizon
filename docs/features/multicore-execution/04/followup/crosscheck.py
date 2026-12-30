"""Check the follow-up directly from the gzip files, without the JS reducer or engine."""

import csv
import gzip
import hashlib
import json
from decimal import Decimal as D
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
TAB = ROOT / "tables"
OLD = ROOT.parent
NODE = {
    "auto-32-2-prepare": "A",
    "worldAuto-10-4-unsupported": "A",
    "sync-10-0": "B",
    "fallback-1025-0-1-division": "A",
}
PROFILE = "worldProfile-100-4"
WEB = {"batch-32-0-1", "batch-32-0-8", "batch-32-0-32", "fallback-1025-0-1-target"}
ORDER = ("AB", "BA", "AB", "BA", "AB")


def table(name):
    with (TAB / (name + ".tsv")).open() as f:
        return list(csv.DictReader(f, delimiter="\t"))


def load(path):
    with gzip.open(path) as f:
        return json.load(f, parse_float=D, parse_int=D)


def p(xs, percentile):
    return D(sorted(xs)[(percentile * len(xs) + 99) // 100 - 1])


def close(value, exact):
    assert abs(D(value) - exact) <= D("0.000000051"), (value, exact)


def union_ms(span, events):
    # Merge clipped intervals starting with the *latest* event.
    begin, end, _, _ = span
    cursor = end
    total = D(0)
    for start, duration, _, _ in sorted(events, reverse=True):
        if start < end and start + duration > begin:
            stop = min(cursor, start + duration)
            total += max(0, stop - max(begin, start))
            cursor = min(start, cursor)
    return total


def check_arm(diag, arm, warm, row, events):
    samples = diag["spans"][warm:]
    times = arm["elapsed"]
    assert len(samples) == len(times)
    rank = p(times, 95)
    tail = hit = low = half = both = 0
    total_gc = D(0)
    cpu = []
    for (start, end, user, system), elapsed in zip(samples, times):
        assert abs((end - start) * 1000 - elapsed) <= D("0.000501")
        cpu.append(user + system)
        gc = union_ms((start, end, user, system), events) * 1000
        total_gc += gc
        if elapsed >= rank:
            tail += 1
            hit += gc > 0
            low += 2 * (user + system) < elapsed
            half += 2 * gc >= elapsed
            both += gc > 0 and 2 * (user + system) < elapsed
    for key, expected in zip(
        ("slow", "slow_gc", "slow_low_cpu", "slow_half_gc", "slow_both"),
        (tail, hit, low, half, both),
    ):
        assert int(row[key]) == expected
    close(row["gc_us"], total_gc)
    close(row["cpu_p95_us"], p(cpu, 95))
    close(row["p95_us"], rank)


def verify():
    manifest = (TAB / "receipts.sha256").read_text().splitlines()
    assert set(DATA.iterdir()) | {ROOT / "windows.jsonl.gz"} == {ROOT / line[66:] for line in manifest}
    with gzip.open(ROOT / "windows.jsonl.gz") as f:
        windows = [json.loads(row) for row in f]
    assert len(windows) == sum(int(r["observed_windows"]) for r in table("starts"))
    for line in manifest:
        assert hashlib.sha256((ROOT / line[66:]).read_bytes()).hexdigest() == line[:64]
    c = load(DATA / "clock.json.gz")
    assert c["isolated"] and c["secure"] and c["complete"]
    assert len(c["consecutive"]) == len(c["empty"]) == 8192
    tick = min((x for x in c["consecutive"] if x > 0), default=D("Infinity"))
    blank = p(c["empty"], 95)
    web = tick <= D("0.25") and blank <= D("0.25")
    print("Chrome us", tick, blank, "eligible", web)
    summary = {(r["phase"], r["case"]): r for r in table("summary")}
    rows = {(r["phase"], r["case"], int(r["pair"])): r for r in table("pairs")}
    details = {(r["case"], int(r["pair"]), r["side"]): r for r in table("arms")}
    ledger = {r["id"]: r for r in table("ledger")}
    assert len(summary) == 13 and len(details) == 40
    assert set(ledger) == set(NODE) | WEB | {PROFILE}
    old = OLD / "tables/decisions.tsv"
    with old.open() as f:
        earlier = {r["case"]: r for r in csv.DictReader(f, delimiter="\t")
                   if r["status"] in {"miss", "unresolved"}}
    assert set(earlier) == set(ledger)
    stable = set()
    costs = {name: 0 for name in ledger}
    samples = 0
    results = {name: r["status"] for name, r in earlier.items()}
    order = [("P0", k) for k in (*NODE, *sorted(WEB))]
    for phase, name in order + [("P1", PROFILE)] + [("P2", k) for k in NODE]:
        host = "web" if name in WEB else "node"
        f = DATA / f"{phase}_{host}_{name}.json.gz"
        entry = summary[phase, name]
        if phase == "P0":
            eligible = host == "node" or web
        elif phase == "P1":
            eligible = {"sync-10-0", "worldAuto-10-4-unsupported"} <= stable
        else:
            eligible = name in stable
        assert f.exists() == eligible, name
        if not eligible:
            assert entry["status"] == "withheld"
            continue
        doc = load(f)
        assert doc["complete"] and len(doc["pairs"]) == 5
        if host == "node":
            pre = doc["meta"]["window"]
            assert len(pre["ticks"]) == 5 and all(r["idle"] >= D(".70") for r in pre["ticks"])
            assert pre["load"][0] <= pre["cores"] and pre["concurrent"] == 0
        same = name in NODE and phase == "P0"
        assert doc["mode"] == ("AA" if same else "AB")
        ref = load(OLD / "data" / earlier[name]["evidence_build"] / host / (name + ".json.gz"))
        assert doc["cfg"] == ref["cfg"]
        n = 500 if doc["meta"]["family"] == "meter" else 100
        warm = 50 if n == 500 else 20
        assert doc["cfg"]["count"] == n and doc["cfg"]["warm"] == warm
        within = 0
        ratios, speeds = [], []
        unresolved = False
        for i, pair in enumerate(doc["pairs"], 1):
            assert pair["order"] == ORDER[i - 1] and pair["number"] == i
            assert not pair["remaining"]
            a, b = pair["A"]["elapsed"], pair["B"]["elapsed"]
            assert len(a) == len(b) == n
            costs[name] += 1
            samples += 2 * n
            for side in "AB":
                arm = pair[side]
                chosen = NODE[name] if same else side
                prior = ref["pairs"][0][chosen]
                for k in ("hash", "oracle", "steps", "ticks", "proof", "selection", "snapshot", "summaries"):
                    assert arm.get(k) == prior.get(k), (name, k)
                if "stopped" in arm:
                    assert arm["stopped"]["launched"] == prior["stopped"]["launched"]
                    assert not any(arm["stopped"][k] for k in ("pending", "alive", "retiring", "used", "bytes"))
                if "placement" in arm:
                    for k in ("reason", "requested", "selected", "owners"):
                        assert arm["placement"][k] == prior["placement"][k]
                if same:
                    diag = pair["diagnostics"]
                    assert arm["actual"] == diag["arms"][side]["actual"] == chosen
                    check_arm(diag["arms"][side], arm, warm, details[name, i, side], diag["gc"])
                if host == "web":
                    unresolved |= p(arm["elapsed"], 95) <= doc["meta"]["context"]["resolutionUs"]
                    unresolved |= p(arm["elapsed"], 50) == 0
            if phase == "P1":
                for j, item in enumerate(pair["B"]["timing"], 1):
                    phases = [r[5] for r in item["packets"]]
                    assert phases == (["checkpoint"] * 4 if j in {21, 85} else []) + ["run"] * 4 + ["finish"] * 4
            x, y = p(a, 95), p(b, 95)
            within += 20 * x <= 21 * y and 20 * y <= 21 * x
            ratios.append(y / x)
            speeds.append(D(sum(a)) / D(sum(b)))
            row = rows[phase, name, i]
            close(row["p95_ratio"], ratios[-1])
            close(row["speed"], speeds[-1])
        close(entry["p95"], median(ratios))
        close(entry["speed"], median(speeds))
        if same:
            assert int(entry["within"]) == within
            if within >= 4:
                stable.add(name)
            status = "stable" if within >= 4 else "unstable"
        else:
            passed = median(speeds) >= D("1.5") if phase == "P1" else median(ratios) <= D("1.05")
            status = "unresolved" if unresolved else "pass" if passed else "miss"
            results[name] = status
        assert entry["status"] == status
        print(phase, name, status, within if same else "-")
    for k, r in ledger.items():
        assert int(r["prior"]) == int(earlier[k]["pairs_used"])
        assert int(r["added"]) == costs[k]
        assert int(r["total"]) == int(r["prior"]) + costs[k] <= (10 if k in WEB else 20)
        assert r["current"] == results[k]
    assert sum(costs.values()) == len(rows) <= 65
    print(len(rows), "pairs,", samples, "samples,", len(stable), "stable controls")


if __name__ == "__main__":
    assert __debug__, "do not disable assertions"
    verify()
