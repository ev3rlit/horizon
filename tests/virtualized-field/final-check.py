"""Independent verification of the five cuts. No engine or scoring imports."""
from hashlib import sha256
import json
import math
from pathlib import Path
from statistics import median
import sys

if not __debug__:
    raise RuntimeError("Assertions must be enabled")
if set(sys.argv[1:]) - {"--raw", "--first"}:
    raise SystemExit("usage: python3 tests/virtualized-field/final-check.py [--raw] [--first]")
first = "--first" in sys.argv
artifacts = Path("artifacts/virtualized-field/05") / ("" if first else "boundary") / "c3"

root = Path("docs/features/virtualized-field")
records = root / "evidence"
limits = dict(cpu=16.67, worker=16.67, transport=8, webgpu=16.67, webgl2=33.34, particles=16.67)
memory = dict(cpu=128, worker=160, webgpu=256, webgl2=192)
transfer = dict(cpu=0, worker=4, webgpu=4, webgl2=8)
mib = 1 << 20


def load(file):
    return json.loads(file.read_bytes())


def digest(file):
    return sha256(file.read_bytes()).hexdigest()


def compare_raw(r):
    folder = artifacts / str(r["run"])
    assert digest(folder / "completed.json") == r["marker"]
    marker = load(folder / "completed.json")
    assert marker["passed"] == r["passed"]
    for name, expected in marker["files"].items():
        assert digest(Path(name)) == expected, name
    replay = load(folder / "replay.log")
    for k in ("cpu", "worker"):
        assert replay[k]["frameMs"]["samples"] == r["raw"][k]
        for stage, values in r["cpu"][k]["stages"].items():
            source = replay[k]["transportOnlyMs"] if stage == "transport" else replay[k]["stagesMs"][stage]
            assert source["samples"] == values
    assert replay["scale"][0]["stepMs"]["samples"] == r["raw"]["particles"]
    for index, k in enumerate(("webgpu", "webgl2")):
        step = index + 1
        reports = load(Path(marker["paths"][index + 2]) / "report.json")["reports"]
        assert len(reports) == 600
        for i, frame in enumerate(reports):
            cycle, tick = divmod(i * step, 600)
            tick += step
            assert (frame["cycle"], frame["tick"]) == (cycle + 1, tick)
            assert frame["points"] == (10000 if tick < 150 else 5000)
            assert frame["readbacks"] == 0
            assert frame["elapsed"] == r["raw"][k][i]
            assert frame["hostUploadBytes"] == r["devices"][k]["uploadSeries"][i]


def rank(row, p):
    assert all(math.isfinite(x) and x >= 0 for x in row)
    return sorted(row)[(p * len(row) + 99) // 100 - 1]


def times(runs, k):
    rows = [r["cpu"]["cpu"]["stages"]["edit"] if k == "edit" else r["raw"][k] for r in runs]
    assert all(len(row) == (200 if k in ("transport", "edit") else 600) for row in rows)
    p95 = [rank(row, 95) for row in rows]
    p99 = [rank(row, 99) for row in rows]
    return dict(p95=median(p95), p99=median(p99), runs95=p95, runs99=p99,
                worst=max(map(max, rows)), over=[sum(x > limits.get(k, math.inf) for x in row) for row in rows])


def compare(series, reference):
    result = {}
    for k, limit in limits.items():
        old, new = stats[reference][k], stats[series][k]
        budget_miss = old["p95"] > limit
        wins = sum(x < old["p95"] for x in new["runs95"])
        ceiling = min(limit, old["p95"] * 1.05)
        if budget_miss:
            ceiling = max(limit, 0.8 * old["p95"]) if reference == "base" else limit
        result[k] = dict(wins=wins, p95Limit=ceiling, p99Limit=1.05 * old["p99"],
                         p95Percent=(new["p95"] / old["p95"] - 1) * 100,
                         p99Percent=(new["p99"] / old["p99"] - 1) * 100,
                         p95OK=new["p95"] <= ceiling and (wins >= 4 or not budget_miss),
                         p99OK=new["p99"] <= 1.05 * old["p99"])
    if reference == "c2":
        old, new = stats[reference]["edit"], stats[series]["edit"]
        wins = sum(x < old["p95"] for x in new["runs95"])
        result["edit"] = dict(wins=wins, p95Limit=0.8 * old["p95"],
                              p95Percent=(new["p95"] / old["p95"] - 1) * 100,
                              p95OK=new["p95"] <= 0.8 * old["p95"] and wins >= 4)
    return result


series = {k: load(records / "04" / (k + ".json")) for k in ("base", "c1", "c2", "c3")}
current = series["05"] = load(records / ("05/first.json" if first else "05/c3.json"))
ref = series["base"]["runs"][0]
numeric = load(records / "05/numeric.json")["periodic"]
assert current["cases"] == digest(root / "acceptance.cases.json")
assert current["fixtures"] == series["c3"]["fixtures"]
assert set(current["inputs"]) == set(series["c3"]["inputs"])
changed = {"packages/engine/src/field/checkpoint.ts", "packages/engine/src/field/transfer-link.ts"}
assert {p for p, h in current["inputs"].items() if h != series["c3"]["inputs"][p]} == changed
if "--raw" in sys.argv:
    manifest = artifacts / "manifest.json"
    prior = Path("artifacts/virtualized-field/04/c3/manifest.json")
    assert digest(manifest) == current["manifest"] and digest(prior) == series["c3"]["manifest"]
    files, before = load(manifest), load(prior)
    assert files["checks"] == current["checks"] and files["fixtures"] == current["fixtures"]
    assert files["inputs"].keys() == before["inputs"].keys()
    assert {p for p, h in files["inputs"].items() if before["inputs"][p] != h} == changed
    if not first:
        for section in ("inputs", "checks", "fixtures"):
            for name, expected in files[section].items():
                assert digest(Path(name)) == expected, name
stats = {}
for name, cut in series.items():
    runs = cut["runs"]
    assert [r["run"] for r in runs] == [1, 2, 3, 4, 5]
    for r in runs:
        assert r["machine"] == ref["machine"] and r["profile"] == ref["profile"]
        assert r["raw"]["transport"] == r["raw"]["cpu"][2::3]
    stats[name] = {k: times(runs, k) for k in [*limits, "edit"]}

maxima = {}
issues = []


def check(name, value, limit):
    assert math.isfinite(value) and value >= 0
    maxima[name] = max(maxima.get(name, 0), value)
    if value > limit:
        issues.append([name, value, limit])


for r in current["runs"]:
    if "--raw" in sys.argv:
        compare_raw(r)
    assert r["passed"] == (77 if first else 78) and len(r["images"]) == 108 and r["images"] == ref["images"]
    assert r["cold"]["digest"] == ref["cold"]["digest"]
    assert r["cold"]["amountsG"] == [900, 0, 100, 0] and r["cold"]["pages"] == 64
    check("coldMs", r["cold"]["elapsedMs"], 500)
    check("offlineBytes", r["offline"]["bytes"], 512 * mib)
    assert len(r["offline"]["runs"]) == 2
    for frame in r["offline"]["runs"]:
        check("offlineMs", frame["elapsedMs"], 30000)
        for k in ("error", "transmission"):
            check("offlineMax", frame[k]["maximum"], 0.005)
            check("offlineMean", frame[k]["mean"], 0.001)
    for k, cap in memory.items():
        if k in r["cpu"]:
            c = r["cpu"][k]
            assert c["stateSha256"] == numeric["stateSha256"]
            assert c["displaySha256"] == ref["cpu"][k]["displaySha256"]
            assert c["workerCalls"] == (400 if k == "worker" else 0)
            peak = c["peak"]
            size = peak["heapBytes"] + peak["externalBytes"] + peak["transit"]
            assert size == peak["bytes"]
            uploaded = c["transferBytes"]
            check(k + "Residual", c["maxResidualKg"], 1e-9)
            check(k + "Error", c["maxImageError"], 1e-6)
            check(k + "Reentry", c["reentryFrames"], 3)
        else:
            g = r["devices"][k]
            assert g["uploadSeries"] == ref["devices"][k]["uploadSeries"]
            assert g["readbacks"] == 0 and g["ticks"] == (600 if k == "webgpu" else 1200)
            uploaded = max(g["uploadSeries"])
            size = max(g["hostPeak"], g["cdp"]) + g["peakResourceBytes"] + uploaded
            assert size == g["bytes"] and uploaded == g["maxHostUploadBytes"]
            for event in g["reentry"]:
                check(k + "Reentry", event["frames"], 3)
        check(k + "Bytes", size, cap * mib)
        check(k + "Transfer", uploaded, transfer[k] * mib)
    for i, s in enumerate(r["scale"]):
        assert s["logicalCount"] == 10 ** (5 + i) == s["perPoint"] * 10000
        if i < 2:
            assert s["allocatedBytes"] == 64 * s["logicalCount"] <= 128 * mib
            assert s["sha256"] == ref["scale"][i]["sha256"]
        else:
            assert s["code"] == "field.capacity" and s["allocatedBytes"] == 0

for k, limit in limits.items():
    check(k + "P95", stats["05"][k]["p95"], limit)
relative = {k: {old: compare(k, old) for old in ("base", "c1", "c2")} for k in ("c3", "05")}
missed = {name: [old + "/" + k + "/" + gate for old, paths in diff.items()
                 for k, data in paths.items() for gate in ("p95OK", "p99OK")
                 if not data.get(gate, True)] for name, diff in relative.items()}
print(json.dumps(dict(absoluteIssues=issues, maxima=maxima, timings=stats,
                      relative=relative, missed=missed), indent=2, allow_nan=False))
if issues or missed["c3"]:
    raise SystemExit(1)
