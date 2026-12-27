"""Match the WebGL 2 terminal control to the attached process in an Xcode trace.

Run after the xctrace XML exports. This is an offline cross-check, never a GPU
time source for the engine. Only deduplicated, task-specific intervals leave
the local trace directory.
"""

from collections import Counter, defaultdict
from datetime import datetime
from hashlib import sha256
from itertools import groupby
import json
from pathlib import Path
import xml.etree.ElementTree as xml


ROOT = Path(__file__).resolve().parents[2] / "artifacts/motion-04/gpu"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def table(name, pid, hashes):
    path = ROOT / ("metal-" + name + ".xml")
    data = path.read_bytes()
    hashes[name] = sha256(data).hexdigest()
    root = xml.fromstring(data)
    schema = root.findall(".//schema")
    require(len(schema) == 1 and schema[0].get("name") == "metal-" + name, name)
    columns = [col.text for col in schema[0].findall("col/mnemonic")]
    # xctrace interns repeated column values and replaces them by id references.
    reusable = {e.get("id"): e for e in root.iter() if "id" in e.attrib}
    for row in root.findall(".//row"):
        require(len(row) == len(columns), "short record")
        values = {k: reusable[v.get("ref")] if "ref" in v.attrib else v for k, v in zip(columns, row)}
        if "process" in values and not values["process"].get("fmt", "").endswith(f"({pid})"):
            continue
        yield {k: v.text for k, v in values.items()}


def union_ns(intervals):
    total = end = 0
    for start, stop in sorted(intervals):
        require(0 <= start < stop, "invalid Metal interval")
        total += max(0, stop - max(start, end))
        end = max(end, stop)
    return total


def collect():
    session = json.loads((ROOT / "webgl2-cpu.guard.json").read_text())
    trace = session["diagnostic"]["trace"]
    control = session["diagnostic"]["control"]
    require(session["passed"] and trace["signal"] and trace["status"] == 0, "no attached trace")
    require(control["mode"] == "tiles" and control["draws"] == 64, "wrong control")
    toc = xml.parse(ROOT / "metal-toc.xml")
    attached = toc.find(".//target/process")
    pid = int(attached.get("pid"))
    require(attached.get("type") == "attached" and pid == trace["pid"], "target mismatch")
    origin = datetime.fromisoformat(toc.findtext(".//start-date")).timestamp() * 1000
    hashes = {}
    events = defaultdict(list)
    for event in table("gpu-intervals", pid, hashes):
        events[event["cmdbuffer-id"]].append(event)
    encoders = defaultdict(set)
    for encoder in table("application-encoders-list", pid, hashes):
        encoders[encoder["cmdbuffer-id"]].add(encoder["encoder-id"])
    complete = {r["cmdbuffer-id"]: int(r["timestamp"])
                for r in table("command-buffer-completed", pid, hashes)}
    submissions = list(table("application-command-buffer-submissions", pid, hashes))
    keys = [r["cmdbuffer-id"] for r in submissions]
    require(len(keys) == len(set(keys)) and set(events).issubset(keys), "ambiguous buffer")
    require([int(r["start"]) for r in submissions] == sorted(int(r["start"]) for r in submissions),
            "submission order")
    rows = control["rows"]
    require([row["targets"] for row in rows] == [1, 16, 32, 64, 64, 32, 16, 1], "controls")
    # The initial warm-up has no pixel readback. Use the first control start
    # to separate it, then the idle fences and readbacks between measured groups.
    # Identify work by order, encoder counts and CPU times, never by elapsed value.
    first_query = round((rows[0]["startMs"] - origin) * 1e6)
    warmup = [s for s in submissions if int(s["start"]) < first_query]
    require(sum(int(s["num-encoders"]) for s in warmup) == 2 * (1 + 16 + 32 + 64), "warm-up")
    groups = [list(items) for active, items in groupby(
        submissions[len(warmup):], lambda row: row["cmdbuffer-id"] in events) if active]
    require(len(groups) == len(rows), "measured groups")
    results = []
    for row, group in zip(rows, groups):
        require(not row["disjoint"] and not row["flush"], "invalid control")
        require(trace["from"] <= row["startMs"] <= trace["through"], "outside capture")
        start = round((row["startMs"] - origin) * 1e6)
        buffers = []
        for item in group:
            key = item["cmdbuffer-id"]
            created = int(item["start"])
            require(start <= created <= start + row["completionMs"] * 1e6, "clock alignment")
            count = int(item["num-encoders"])
            require(0 < count <= 16 and count == len(encoders[key]), "encoder count")
            spans = events[key]
            require({e["encoder-id"] for e in spans} == encoders[key], "encoder association")
            for channel in ("Vertex", "Fragment"):
                per_encoder = Counter(e["encoder-id"] for e in spans if e["channel-name"] == channel)
                require(per_encoder == Counter(encoders[key]), "missing or duplicate GPU range")
            require(len(spans) == 2 * count, "unexplained activity")
            first = min(int(e["start"]) for e in spans)
            last = max(int(e["start"]) + int(e["duration"]) for e in spans)
            require(created <= first < last <= complete[key], "lifetime")
            buffers.append(dict(id=key, encoders=count, createdNs=created, beginNs=first, endNs=last))
        require(sum(b["encoders"] for b in buffers) == row["targets"], "partition")
        combined = union_ns((b["beginNs"], b["endNs"]) for b in buffers)
        total = sum(b["endNs"] - b["beginNs"] for b in buffers)
        results.append(dict(buffers=buffers, sumNs=total, unionNs=combined,
                            overlapNs=total - combined, differenceNs=total - row["nanoseconds"]))
    return dict(instruments=toc.findtext(".//instruments-version"), xml=hashes, rows=results)


if __name__ == "__main__":
    evidence = collect()
    (ROOT / "metal.json").write_text(json.dumps(evidence, indent=2) + "\n")
    for record in evidence["rows"]:
        print(*(record[k] for k in ("sumNs", "unionNs", "overlapNs", "differenceNs")))
