"""Read back the sealed timelines and check the JS tables independently (Python 3.11+)."""

import csv
import gzip
import hashlib
import json
import math
import os
import runpy
from collections import defaultdict
from pathlib import Path
from statistics import median

if not __debug__:
    raise RuntimeError("Run without -O to keep all checks enabled")

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
BASE = Path(os.environ.get("STEADY_OUT", HERE))
WARM, TICKS, WINDOW = 512, 10000, 1000
N = WARM + TICKS
CASES = ("E2", "E3", "E5")
WIDTH = dict(E2=9, E3=4, E5=2)
PLACE = dict(E2=[*range(9), 0, 1, 2], E3=list(range(4)), E5=[1, 1, 0, 0, 0, 0])
PLAN = json.loads((BASE / "manifest.json").read_bytes())
ENV = PLAN["environment"]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def packed(name):
    return gzip.decompress((BASE / name).read_bytes())


def inputs():
    for name, expected in PLAN["files"].items():
        assert sha((HERE / name).read_bytes()) == expected, name
    for name, key in [("build.json", "build"), ("preflight.json", "pilot")]:
        assert sha((BASE / name).read_bytes()) == PLAN[key], name
    build = read(BASE / "build.json")
    prev = read(HERE.parent / "bun/build.json")
    assert build["archive"] == prev["archive"]
    assert build["bundles"]["worker"] == prev["bundles"]["worker"]
    assert build["dependencies"] == prev["dependencies"]
    for name, digest in build["sources"].items():
        assert sha((ROOT / name).read_bytes()) == digest, name
    assert ENV["logical"] == 10
    draw = read(HERE.parent / "05/draw.json")["selected"]
    grid, owners = draw["E3"]
    assert draw == {"E2": 11, "E3": [22, 4], "E5": [7, 5, 9, 1, 1, 1]}
    assert [sum(w for w, p in zip(draw["E5"], PLACE["E5"]) if p == i) for i in range(2)] == [12, 12]
    specs = {
        "E2": dict(villages=draw["E2"]),
        "E3": dict(grid=grid, owners=owners, limit=4, units=grid**2 * owners, grain=1536),
        "E5": dict(owners=len(draw["E5"]), limit=2, weights=draw["E5"]),
    }
    orders = ["SM", "MS", "MS", "SM"]
    experiments = {
        k: dict(inputs=s, width=WIDTH[k], multi="B" if k == "E5" else "D")
        for k, s in specs.items()
    }
    assert PLAN["protocol"] == dict(warm=WARM, ticks=TICKS, prelude=86, window=WINDOW,
                                    orders=orders, maxAttempts=28, timeoutSeconds=600,
                                    experiments=experiments)
    rows = []
    for i, order in enumerate(orders):
        for j in range(3):
            code = CASES[(i + j) % 3]
            hosts = ("bun", "node") if (i + j) % 2 else ("node", "bun")
            for host in hosts:
                rows.append(dict(key=f"L-{len(rows) + 1:03}", runtime=host, id=code,
                                 repeat=i + 1, order=order, width=WIDTH[code],
                                 multi=experiments[code]["multi"], warm=WARM, ticks=TICKS,
                                 prelude=86 if code == "E2" else 0,
                                 settings=dict(**specs[code], opens=1, rounds=N)))
    assert PLAN["rows"] == rows
    names = [f"outputs/{case}.json.gz" for case in CASES]
    for row in rows:
        key = row["key"]
        names += [f"ledger/{key}.json", f"data/{key}-S.json.gz", f"data/{key}-M.json.gz"]
    for folder in ["outputs", "ledger", "data"]:
        assert {str(p.relative_to(BASE)) for p in (BASE / folder).iterdir()} == {
            s for s in names if s.startswith(folder + "/")
        }
    expected = [f"{sha((BASE / name).read_bytes())}  {name}" for name in names]
    assert (BASE / "record.sha256").read_text().splitlines() == expected
    pilots = read(BASE / "preflight.json")
    fingerprints = {}
    assert len(pilots) == 12
    for sample, (row, side) in zip(pilots, [(r, s) for r in rows[:6] for s in "SM"], strict=True):
        assert all(sample[k] == row[k] for k in ("key", "id", "runtime"))
        assert side == sample["side"]
        width = row["width"] if side == "M" else 0
        assert sample["decision"]["reused"] == sample["life"]["created"] == sample["life"]["ended"] == width
        assert sample["decision"]["launched"] == 0
        assert all(sample["final"][k] == 0 for k in ("live", "idle", "pending", "used", "retiring", "bytes"))
        assert fingerprints.setdefault(row["id"], sample["receipt"]) == sample["receipt"]
    return specs


def outputs(specs):
    # Check snapshots and numeric results without loading the JS package.
    ref = runpy.run_path(str(HERE.parent / "05/crosscheck.py"))
    short = HERE.parent / "bun"
    archived = {line.split()[1]: line.split()[0] for line in (short / "record.sha256").read_text().splitlines()}
    first_serial = dict(E2="B-001", E3="B-009", E5="B-021")
    receipts = {}
    for case in CASES:
        raw = packed(f"outputs/{case}.json.gz")
        receipts[case] = sha(raw)
        result = json.loads(raw)
        settings = specs[case]
        for side in "AB":
            name = f"data/{first_serial[case]}-{side}.json.gz"
            content = (short / name).read_bytes()
            assert sha(content) == archived[name]
            old = json.loads(gzip.decompress(content))["audit"][0]
            if case == "E2":
                assert old["world"]["actual"] == read(HERE.parent / "05/villages.json")["result"]
            else:
                rows = old["batch"]["values"]
                length = 16 if case == "E3" else 120
                assert len(rows) == length
                prior = [x for tick in rows for owner in tick for x in (owner[0] if case == "E3" else owner)]
                assert len(prior) == 3 * length * settings["owners"]
                assert result["values"][:len(prior)] == prior
        if case == "E2":
            frames, log = result["frames"], result["log"]
            assert len(log) == N and len(frames) == settings["villages"]
            assert all(f["tick"] == 86 + N for f in frames)
            events = sum(map(len, log))
            continue
        owners = settings["owners"]
        expected = ref["snapshot"](settings, 1, N)
        values = result["values"]
        assert len(values) == owners * N * 3
        if case == "E3":
            grid = settings["grid"]
            sessions = [dict(scope=s["scope"], config={"id": i, "n": grid}, lastSeq=N, snapshot=s)
                        for i, s in enumerate(expected)]
            adapter = dict(id="everlight.terrain", version=1, schema="f32-grid/1")
            assert result["snapshot"] == dict(adapter=adapter, version=1, sessions=sessions)
            # Supplement the exhaustive JS replay with independent scalar checks
            # before and after warm-up, and at every 1,000th measured publication.
            probes = [1, 16, WARM, WARM + 1, *range(WARM + WINDOW, N + 1, WINDOW)]
            for seq in probes:
                for j in range(owners):
                    start = 3 * ((seq - 1) * owners + j)
                    assert values[start:start + 3] == ref["terrain"](grid, j, seq), (j, seq)
                ref["gradient"].cache_clear()
            terrain_probes = owners * len(probes)
        else:
            assert result["snapshot"] == expected
            # a^k mod ((a - 1) * 2^32) keeps the geometric sum exact.
            a, m = 1664525, 2**32
            for j, weight in enumerate(settings["weights"]):
                step = pow(a, 4096 * weight, (a - 1) * m)
                add = 1013904223 * ((step - 1) // (a - 1))
                for seq in range(1, N + 1):
                    left = (step * (2 * j + seq) + add) % m
                    right = (left + step) % m
                    start = 3 * ((seq - 1) * owners + j)
                    assert values[start:start + 3] == [left, right, left + right], (j, seq)
    return receipts, dict(events=events, matchedEarlyRounds=dict(E2=120, E3=16, E5=120), scalarTerrainProbes=terrain_probes,
                          seriesTriples=N * specs["E5"]["owners"], snapshots=2)
def timeline(raw, row, side, receipt, manifest):
    code = row["id"]
    width = 0 if side == "S" else row["width"]
    policy = "S" if side == "S" else row["multi"]
    assert raw["trial"] == dict(**row, side=side, policy=policy)
    assert raw["manifest"] == manifest and raw["receipt"] == receipt
    assert raw["exit"] == 0 and "error" not in raw
    assert raw["hostInfo"] == dict(logical=ENV["logical"], runtimeVersion=ENV[row["runtime"]].split("+")[0])
    assert raw["loadMs"] > 0
    t = raw["times"]
    phases = "start compiled attach attached cold coldReady park parked open ready "
    if code == "E2":
        phases += "prelude fork forked "
    phases += "origin last save saved close closed shutdown ended"
    marks = [t[k] for k in phases.split()]
    assert marks == sorted(marks) and marks[0] > 0
    seq = raw["publicNumbers"]
    first = 89 if code == "E2" else 1
    assert seq == list(range(first, first + N))
    d, offsets = raw["duration"], raw["offset"]
    assert len(d) == len(offsets) == N
    last = 0
    for wait, elapsed in zip(offsets, d, strict=True):
        assert isinstance(wait, int) and isinstance(elapsed, int)
        assert wait >= last and elapsed > 0
        last = wait + elapsed
    assert t["origin"] + last == t["last"]

    decisions = raw["allocations"]
    for phase in ("prime", "parked", "open", "final", "closed"):
        decision = decisions[phase]
        prime = phase in ("prime", "parked")
        reason = "serial" if not width else "fixed" if prime or code == "E5" else "sample"
        learning = reason if reason != "sample" else "observed" if phase == "closed" else "pending"
        assert (decision["reason"], decision["learning"]) == (reason, learning)
        assert decision["actual"] == decision["width"] == width
        assert decision["launched"] == (width if prime else 0)
        assert decision["reused"] == (0 if prime else width)
        assert decision["slots"] == list(range(width))
        assert decision["placement"] == (PLACE[code] if width else [])
        if phase in ("final", "closed"):
            assert decision["activeSlots"] == width
    if code == "E2":
        owners = [[f"Village{i}", i + 1, i % (width or 1)] for i in range(1, 12)]
        assert decisions["fork"] == dict(selected="resident" if width else "serial",
                                         reason="requested", lastPublished=88, owners=owners)
        assert raw["checksum"]["bytes"] > 0 and len(raw["checksum"]["sha"]) == 64
    life = raw["life"]
    assert life["created"] == life["ended"] == width
    assert len(life["events"]) == 2 * width
    seen = {"spawn": set(), "exit": set()}
    last = 0
    for ident, kind, at in life["events"]:
        assert last <= at
        last = at
        assert ident not in seen[kind]
        seen[kind].add(ident)
        lo, hi = ("cold", "coldReady") if kind == "spawn" else ("shutdown", "ended")
        assert t[lo] <= round(at * 1e6) <= t[hi]
    assert seen["spawn"] == seen["exit"] == set(range(1, width + 1))

    samples = raw["samples"]
    steps = [("initial", 0), ("prime", 0), ("parked", 0), ("ready", 0), ("warm", WARM)]
    steps += [("run", k) for k in range(WARM + WINDOW, N + 1, WINDOW)]
    steps += [("closed", 0), ("end", 0)]
    assert [(s["phase"], s["seq"]) for s in samples] == steps
    assert life["high"] == max(s["bytes"] for s in samples)
    last = 0
    for s in samples:
        phase, n = s["phase"], s["seq"]
        assert last <= s["ns"] and s["rss"] > 0
        last = s["ns"]
        if n:
            assert t["origin"] + offsets[n-1] + d[n-1] <= last
            assert last <= (t["origin"] + offsets[n] if n < N else t["save"])
        live = 0 if phase in ("initial", "end") else width
        idle = width if phase in ("parked", "closed") else 0
        assert s["live"] == live and s["idle"] == idle and s["used"] == live - idle
        assert s["retiring"] == s["pending"] == 0
        assert (s["bytes"] > 0) == (s["used"] > 0) and s["bytes"] >= 0


def segment(raw, start, size):
    samples = raw["duration"][start:start + size]
    times = sorted(samples)
    offsets = raw["offset"]
    ns = offsets[start + size - 1] - offsets[start] + samples[-1]
    assert ns >= sum(samples)
    return dict(elapsed=ns/1e6, call=sum(samples)/1e6, mean=sum(samples)/size/1e6,
                p50=times[size//2-1]/1e6, p95=times[95*size//100-1]/1e6,
                p99=times[99*size//100-1]/1e6, p999=times[999*size//1000-1]/1e6,
                worst=max(samples)/1e6, throughput=size*1e9/ns, gap=(ns-sum(samples))/1e6)


def metrics(r, windows, cadence):
    tag = {k: r["trial"][k] for k in ("key", "runtime", "id", "repeat", "order", "side", "policy")}
    t, samples = r["times"], r["samples"]
    width = r["life"]["created"]
    for i in range(0, TICKS, WINDOW):
        windows.append(dict(**tag, first=i+1, last=i+WINDOW, **segment(r, WARM+i, WINDOW)))
    if tag["id"] == "E2":
        # The first timed commit is 601, so the first 64k+1 is 641.
        steady = r["duration"][WARM:]
        threshold = sorted(steady)[9899]
        hits = steady[40::64]
        rest = [ns for i, ns in enumerate(steady) if i % 64 != 40]
        cadence.append(dict(**tag, aligned=len(hits), remaining=len(rest),
                            alignedMedian=median(hits)/1e6, remainingMedian=median(rest)/1e6,
                            alignedAboveP99=sum(ns > threshold for ns in hits),
                            otherAboveP99=sum(ns > threshold for ns in rest)))
    def ms(lo, hi):
        return (t[hi] - t[lo]) / 1e6
    start = t["origin"] + r["offset"][0]
    return dict(**tag, workers=width, reused=width, load=r["loadMs"], compile=ms("start", "compiled"),
                attach=ms("attach", "attached"), cold=ms("cold", "coldReady"), park=ms("park", "parked"),
                prepare=ms("cold", "parked"), open=ms("open", "ready"), setup=(start-t["ready"])/1e6,
                first=(start + r["duration"][0] - t["open"])/1e6, firstTick=r["duration"][0]/1e6,
                warm=(r["offset"][WARM-1] + r["duration"][WARM-1] - r["offset"][0])/1e6,
                initial120=sum(r["duration"][:120])/120/1e6,
                endWarm120=sum(r["duration"][WARM-120:WARM])/120/1e6,
                **segment(r, WARM, TICKS), first1000=windows[-10]["mean"], last1000=windows[-1]["mean"],
                save=ms("save", "saved"), close=ms("close", "closed"), shutdown=ms("shutdown", "ended"),
                full=ms("attach", "ended"), rssMiB=max(s["rss"] for s in samples)/2**20,
                rssWarmMiB=samples[4]["rss"]/2**20, rssLastMiB=samples[-3]["rss"]/2**20)


def lead(pair, phase):
    def cumulative(r, i):
        t = r["times"]
        return t["origin"] - t[phase] + r["offset"][i] + r["duration"][i]
    lead_at = None
    for i in range(N):
        if cumulative(pair["M"], i) >= cumulative(pair["S"], i):
            lead_at = None
        elif lead_at is None:
            lead_at = i + 1
    return lead_at


def compare(name, expected):
    with (BASE / (name + ".tsv")).open() as f:
        rows = csv.DictReader(f, delimiter="\t")
        assert set(rows.fieldnames) == set(expected[0])
        for row, item in zip(rows, expected, strict=True):
            assert set(row) == set(item)
            for key, value in item.items():
                actual = row[key]
                where = (name, row.get("key"), key, actual, value)
                if isinstance(value, float):
                    assert math.isclose(float(actual), value, rel_tol=0, abs_tol=5.01e-7), where
                else:
                    assert actual == ("-" if value is None else str(value)), where
def check_sensitivity(raw, row, receipt, manifest):
    """Negative controls affect only a decoded in-memory copy."""
    def reject(candidate):
        try:
            timeline(candidate, row, "M", receipt, manifest)
        except AssertionError:
            return
        raise AssertionError("corruption accepted")
    for name in ["duration", "offset", "publicNumbers"]:
        values = list(raw[name])
        values[WARM] = 0
        reject(dict(raw, **{name: values}))
    allocations = raw["allocations"]
    reject(dict(raw, allocations=dict(allocations, open=dict(allocations["open"], launched=1))))
    samples = raw["samples"]
    reject(dict(raw, samples=[*samples[:-1], dict(samples[-1], used=1)]))
    events = raw["life"]["events"]
    ident, kind, _ = events[-1]
    reject(dict(raw, life=dict(raw["life"], events=[*events[:-1], [ident, kind, 0]])))
    reject(dict(raw, receipt="changed"))
    return 7


def verify():
    specs = inputs()
    receipts, checks = outputs(specs)
    manifest = sha((BASE / "manifest.json").read_bytes())
    last = PLAN["created"]["at"]
    arms, windows, pairs, summaries, groups, cadence = [], [], [], [], [], []
    checksums = {}
    balances = defaultdict(lambda: dict(created=0, reused=0, ended=0, measured=0, warm=0, zeroBalances=0))
    negative = 0
    for row in PLAN["rows"]:
        key, host, code = row["key"], row["runtime"], row["id"]
        ledger = read(BASE / "ledger" / (key + ".json"))
        assert ledger["manifest"] == manifest and ledger["key"] == key
        assert last <= ledger["stamp"]["at"] and ledger["power"]
        last = ledger["stamp"]["at"]
        runs = {}
        for side in row["order"]:
            r = runs[side] = json.loads(packed(f"data/{key}-{side}.json.gz"))
            timeline(r, row, side, receipts[code], manifest)
            assert last <= r["before"]["at"] < r["after"]["at"]
            last = r["after"]["at"]
            if code == "E2":
                assert checksums.setdefault(side, r["checksum"]) == r["checksum"]
            if not negative and side == "M":
                negative = check_sensitivity(r, row, receipts[code], manifest)
            totals = balances[host]
            totals["created"] += r["life"]["created"]
            totals["ended"] += r["life"]["ended"]
            totals["reused"] += r["allocations"]["open"]["reused"]
            totals["zeroBalances"] += 1
            totals["warm"] += WARM
            totals["measured"] += TICKS
        a, b = (metrics(runs[s], windows, cadence) for s in "SM")
        arms.extend((a, b))
        pairs.append(dict(key=key, runtime=host, id=code, repeat=row["repeat"], order=row["order"],
                          serial=a["mean"], multi=b["mean"], changePct=100*(b["mean"]/a["mean"]-1),
                          speed=a["elapsed"]/b["elapsed"], p95Ratio=b["p95"]/a["p95"],
                          p99Ratio=b["p99"]/a["p99"], fullSpeed=a["full"]/b["full"],
                          leadOpen=lead(runs, "open"), leadCold=lead(runs, "cold")))
    for host in ("node", "bun"):
        assert balances[host] == dict(created=60, reused=60, ended=60, measured=240000,
                                      warm=12288, zeroBalances=24)
        for code in CASES:
            for side in "SM":
                sample = [x for x in arms if (x["runtime"], x["id"], x["side"]) == (host, code, side)]
                assert len(sample) == 4
                med = {k: median(r[k] for r in sample) for k in sample[0]
                       if k not in ("runtime", "id", "side", "key", "repeat", "order", "policy")}
                summaries.append(dict(runtime=host, id=code, side=side, policy=sample[0]["policy"], **med))
            p = [x for x in pairs if (x["runtime"], x["id"]) == (host, code)]
            ratios = [x["speed"] for x in p]
            groups.append(dict(runtime=host, id=code, pairs=len(p), workers=WIDTH[code],
                               meanChangePct=100*(summaries[-1]["mean"]/summaries[-2]["mean"]-1),
                               speed=median(ratios), low=min(ratios), high=max(ratios),
                               multiFaster=sum(r > 1 for r in ratios),
                               lowerP95=sum(r["p95Ratio"] < 1 for r in p),
                               lowerP99=sum(r["p99Ratio"] < 1 for r in p),
                               lowerFull=sum(r["fullSpeed"] > 1 for r in p)))
    tables = dict(arms=arms, windows=windows, pairs=pairs, summary=summaries, groups=groups, cadence=cadence)
    for name, rows in tables.items():
        compare(name, rows)
    return dict(manifest=manifest, tables={k:len(v) for k,v in tables.items()}, totals=balances,
                receipts=receipts, worldCheckpoints=checksums, reference=checks,
                rejectedCorruptions=negative, finalProcessExit=last)


if __name__ == "__main__":
    print(json.dumps(verify(), indent=2))
