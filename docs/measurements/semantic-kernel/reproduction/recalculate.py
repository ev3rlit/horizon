"""Recalculate benchmark statistics independently of the JavaScript comparator."""
import json
from math import ceil, floor, isclose, sqrt
from pathlib import Path
from statistics import median

out = Path(__file__).parent
read = lambda path: json.loads(path.read_text())
source = read(Path("docs/measurements/semantic-kernel/baseline.json"))
reference = source["runs"]
assert len(reference) == 3
candidate = []
for number in (1, 2, 3):
    trial = read(out / f"run-{number}.json")
    assert trial["meta"] == source["meta"]
    candidate.append(trial["data"])
assert source["meta"]["partitionSize"] == 2000
assert source["meta"]["samplingInterval"] == 4096
kinds = {"compile": (None, 5), "broadcast": (4, 20), "targeted": (256, 20), "publish": (4, 20), "connect": (1, 5)}
def quantile(items, p):
    return sorted(items)[ceil(p * len(items)) - 1]

for run in reference + candidate:
    assert [(r["count"], r["regions"]) for r in run] == [(100,1),(1000,1),(10000,5),(100000,50)]
    for row in run:
        assert row["peakProcessKiB"] > 0
        for op, (batch, n) in kinds.items():
            field = row[op]
            sample = field["samplesMs"]
            assert len(sample) == n and min(sample) > 0
            assert field["medianMs"] == quantile(sample, 0.5)
            assert field["p95Ms"] == quantile(sample, 0.95)
            if batch:
                k = row["regions"] if op in ("targeted", "connect") else row["count"]
                assert field["batch"] == batch and field["itemsPerTick"] == k
                assert field["itemsPerSecond"] == floor(1000 * k / field["medianMs"] + 0.5)
                assert field["sampledBytesPerTick"] >= 0

record = read(out / "compare.json")
assert len(record) == 60
observed = {(r["count"],r["name"]):r for r in record}
summary, over = [], []
for i, baseline in enumerate(reference[0]):
    count = baseline["count"]
    result = dict(count=count, regions=baseline["regions"])
    def compare(name, getter, fraction, batch=None):
        before = [getter(run[i]) for run in reference]
        after = [getter(run[i]) for run in candidate]
        base, actual = median(before), median(after)
        spread = max(max(before) - base, base - min(before))
        error = 3 * sqrt(base * 4096 / batch) if batch else 0
        limit = base + max(fraction * base, spread * 2, error)
        row = observed[(count,name)]
        assert row["reference"] == base and row["actual"] == actual and row["pass"] == (actual <= limit)
        assert isclose(row["limit"], limit, rel_tol=1e-13)
        if actual > limit:
            over.append(dict(count=count,name=name,series=after,baseline=base,limit=limit,actual=actual))
        return actual
    result["peakProcessKiB"] = compare("peakProcessKiB", lambda r: r["peakProcessKiB"], 0.1)
    for op, (batch, _) in kinds.items():
        field = {}
        for metric, threshold in (("medianMs",0.1),("p95Ms",0.2)):
            field[metric] = compare(f"{op}.{metric}",lambda r:r[op][metric],threshold)
        if batch:
            key = "sampledBytesPerTick"
            field[key] = compare(f"{op}.{key}",lambda r:r[op][key],0.1,batch)
            field["itemsPerSecond"] = median(run[i][op]["itemsPerSecond"] for run in candidate)
        result[op] = field
    summary.append(result)
assert len(observed) == 60
print(json.dumps({"runs":3,"total":60,"pass":60-len(over),"over":over,"summary":summary},indent=2))
