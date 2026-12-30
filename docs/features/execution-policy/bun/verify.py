"""Recompute the Node/Bun comparison without launching either runtime or importing the engine."""

import csv
import gzip
import hashlib
import json
import math
from collections import Counter
from datetime import datetime
from pathlib import Path
from statistics import median

HERE = Path(__file__).resolve().parent
BASE = HERE.parent / "05"
POLICIES = {"E2": "SD", "E3": "SGD", "E5": "SRB"}
RUNTIMES = {"A": "node", "B": "bun"}
RULES = json.loads((BASE / "freeze.json").read_text())["ir"]

if not __debug__:
    raise RuntimeError("Run without -O to enable the evidence checks")


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    with gzip.open(path) as stream:
        return json.load(stream)


def table(name, *keys):
    with (HERE / (name + ".tsv")).open(newline="") as file:
        rows = list(csv.DictReader(file, delimiter="\t"))
    indexed = {tuple(r[k] for k in keys): r for r in rows}
    assert len(indexed) == len(rows), name + " duplicate rows"
    return indexed


def compare(row, expected):
    assert row.keys() == expected.keys(), row.keys() ^ expected.keys()
    for name, goal in expected.items():
        actual = row[name]
        if isinstance(goal, float):
            assert abs(float(actual) - goal) <= 1e-6, (name, actual, goal)
        else:
            assert actual == str(goal), (name, actual, goal)


def references():
    # For the added serial runs the full batch receipts are already known from
    # the other policies. World storage depends on placement, so retain both.
    hashes = {name: h for h, name in (s.split() for s in (BASE / "record.sha256").read_text().splitlines())}
    rows = json.loads((BASE / "manifest.json").read_text())["rows"]
    result = {}
    for row in rows:
        if row["host"] != "node" or row["repeat"] != 1:
            continue
        for side in RUNTIMES:
            filename = f"data/{row['key']}-{side}.json.gz"
            assert sha(BASE / filename) == hashes[filename]
            data = read(BASE / filename)
            key = row["id"], row[side]
            result[key] = data
            if row["id"] != "E2":
                serial = result.setdefault((row["id"], "S"), data)
                assert serial["audit"] == data["audit"]
    return result


def schedule(ref):
    jobs = []
    for code, policies in POLICIES.items():
        for policy in policies:
            settings = ref[code, policy]["trial"]["settings"]
            for repeat, order in enumerate(("AB", "BA", "BA", "AB"), 1):
                jobs.append(
                    dict(
                        key=f"B-{len(jobs) + 1:03}",
                        id=code,
                        policy=policy,
                        settings=settings,
                        repeat=repeat,
                        order=order,
                    )
                )
    return jobs


def choices(data, reference):
    """Replay width selection from the published scores, not private clock samples."""
    trial = data["trial"]
    settings = trial["settings"]
    policy = trial["policy"]
    world = trial["id"] == "E2"
    count = settings["villages" if world else "owners"]
    root = min(16, data["context"]["logical"] - 1)
    maximum = 0 if policy == "S" else min(count, settings.get("limit", root), root)
    idle = held = 0
    winner = challenger = None
    scores, last, widths = {}, {}, []
    assert len(data["decisions"]) == settings["opens"]
    for i, decision in enumerate(data["decisions"]):
        assert decision["loop"] == i and not decision["restored"] and not decision["probe"]
        a, b = decision["before"], decision["after"]
        width = maximum
        if policy == "D":
            candidates = [maximum, 0] + [n for n in (2, 4, 8) if n < maximum]
            if i < len(candidates):
                width, reason = candidates[i], "sample"
            elif i == len(candidates) and 0 < winner < maximum and idle >= maximum:
                width, reason = maximum, "warm"
            elif held < 8:
                width, reason = winner, "hold"
            else:
                width = min((n for n in candidates if n != winner), key=lambda n: (last[n], n))
                reason = "probe"
            assert a["learning"] == "pending" and b["learning"] == "observed"
            assert a["scores"] == scores and a.get("winner") == winner
            new = b["scores"]
            cost = new[str(width)]
            assert type(cost) is int and cost >= 0 and new == {**scores, str(width): cost}
            scores = new
            last[width] = i
            best = min(last, key=lambda n: (scores[str(n)], n))
            old = winner
            if reason == "sample":
                winner = best
            elif scores[str(best)] < scores[str(winner)]:
                if challenger == best:
                    winner, challenger = best, None
                else:
                    challenger = best
            else:
                challenger = None
            held = held + 1 if reason == "hold" and winner == old else 0
            assert b["winner"] == winner
        else:
            reason = {"S": "serial", "G": "available", "R": "fixed", "B": "fixed"}[policy]
            assert a["learning"] == b["learning"] == reason
        widths.append(width)
        placement = [j % width for j in range(count + int(world))] if width else []
        if policy == "B":
            loads = [0] * width
            weights = settings["weights"]
            for j in sorted(range(count), key=lambda k: -weights[k]):
                placement[j] = loads.index(min(loads))
                loads[placement[j]] += weights[j]
        for d in (a, b):
            assert d["actual"] == d["width"] == width and d["reason"] == reason
            assert d["maximum"] == d["available"] == maximum
            assert len(set(d["slots"])) == len(d["slots"]) == width
            assert all(0 <= slot < root for slot in d["slots"])
            assert d["placement"] == placement and d["groups"] == count
            assert d["reused"] == min(width, idle) and d["launched"] == max(0, width - idle)
        assert b["activeSlots"] == width and a["slots"] == b["slots"]
        assert decision["balance"]["used"] == width
        assert decision["final"]["lastPublished"] == settings["rounds"] + 88 * world
        if world:
            assert decision["final"]["owners"] == reference["decisions"][i]["final"]["owners"]
        idle = max(width, idle)
        assert decision["released"] == dict(data["initial"], idle=idle, live=idle)
    return widths


def check_life(data, widths):
    root = min(16, data["context"]["logical"] - 1)
    empty = dict(limit=root, used=0, idle=0, live=0, pending=0, bytes=0, retiring=0)
    assert data["initial"] == data["final"] == empty
    life = data["life"]
    assert life["created"] == life["ended"] == max(widths)
    launched, live = 0, set()
    previous = data["start"]
    for worker, op, stamp in life["events"]:
        assert previous <= stamp <= data["finish"]
        previous = stamp
        if op == "spawn":
            launched += 1
            assert worker == launched
            live.add(worker)
        else:
            assert op == "exit" and worker in live
            live.remove(worker)
    assert launched == life["created"] and not live
    assert sum(d["after"]["launched"] for d in data["decisions"]) == launched
    reused = sum(d["after"]["reused"] for d in data["decisions"])
    assert sum(widths) == launched + reused
    return reused


def calculate(data, reference, totals):
    trial = data["trial"]
    assert data["audit"] == reference["audit"], "logical receipts or checkpoint"
    assert data.get("worldHash") == reference.get("worldHash")
    assert data.get("limit") == reference.get("limit")
    assert data["lifetime"] == "reuse" and data["probeMs"] == 0
    assert data["rule"] == RULES[trial["policy"]]
    widths = choices(data, reference)
    reused = check_life(data, widths)
    events = data["events"]
    fields = "loop", "kind", "op", "seq", "commit", "publication"
    previous = data["setupEnd"]
    assert data["start"] <= previous
    for event, old in zip(events, reference["events"], strict=True):
        assert all(event.get(k) == old.get(k) for k in fields), (event["loop"], event["op"])
        assert previous <= event["start"] <= event["end"]
        previous = event["end"]
        status = event["balance"]
        assert status["used"] == (0 if event["op"] == "close" else widths[event["loop"]])
        assert status["used"] + status["idle"] == status["live"] <= status["limit"]
        assert status["bytes"] >= 0
    assert previous <= data["closeStart"] <= data["finish"]
    rounds = [e for e in events if e["op"] == "round"]
    assert data["first"] == rounds[0]["end"]
    latency = sorted(e["end"] - e["start"] for e in rounds)
    wall = data["finish"] - data["start"] - data["probeMs"]
    elapsed = (datetime.fromisoformat(data["after"]) - datetime.fromisoformat(data["before"])).total_seconds()
    assert abs(data["processMs"] - elapsed * 1000) < 3, "outer timestamps"
    assert 0 < wall <= data["processMs"]
    totals.update(
        arms=1,
        rounds=len(rounds),
        sessions=len(widths),
        workers=data["life"]["created"],
        ended=data["life"]["ended"],
        reused=reused,
        activations=sum(widths),
    )
    return dict(
        key=trial["key"],
        side=trial["side"],
        runtime=trial["runtime"],
        id=trial["id"],
        policy=trial["policy"],
        repeat=trial["repeat"],
        order=trial["order"],
        wall=wall,
        processMs=data["processMs"],
        compile=data["compileMs"],
        first=data["first"] - data["start"],
        open=sum(e["end"] - e["start"] for e in events if e["op"] == "open"),
        work=sum(latency),
        p95=latency[math.ceil(0.95 * len(latency)) - 1],
        p99=latency[math.ceil(0.99 * len(latency)) - 1],
        shutdown=data["finish"] - data["closeStart"],
        created=data["life"]["created"],
        ended=data["life"]["ended"],
        reused=reused,
        widths=",".join(map(str, widths)),
        rssPeak=max(sample[1] for sample in data["samples"]),
    )


def summarize(code, policy, pairs):
    def central(runtime, name):
        return median(pair[runtime][name] for pair in pairs)

    ratios = [p["node"]["wall"] / p["bun"]["wall"] for p in pairs]
    return dict(
        id=code,
        policy=policy,
        pairs=len(pairs),
        nodeWall=central("node", "wall"),
        bunWall=central("bun", "wall"),
        speed=median(ratios),
        min=min(ratios),
        max=max(ratios),
        bunFaster=sum(r > 1 for r in ratios),
        nodeP95=central("node", "p95"),
        bunP95=central("bun", "p95"),
        nodeProcess=central("node", "processMs"),
        bunProcess=central("bun", "processMs"),
    )


def inputs(plan):
    assert plan["runtime"] == RUNTIMES
    for name, expected in plan["proof"].items():
        assert sha(HERE / name) == expected, name
    for key in ("build", "acceptance"):
        assert sha(HERE / f"{key}.json") == plan[key]
    build = json.loads((HERE / "build.json").read_text())
    original = json.loads((BASE / "inputs-F1.json").read_text())
    assert build["archive"] == original["archive"]
    for name, expected in build["dependencies"].items():
        assert original["dependencies"][name] == expected, name
    for name, expected in build["sources"].items():
        assert sha(HERE.parents[3] / name) == expected, name
    checked = json.loads((HERE / "acceptance.json").read_text())
    assert checked["environment"] == plan["environment"]
    expected = {
        (runtime, code, policy)
        for runtime in RUNTIMES.values()
        for code, policies in POLICIES.items()
        for policy in policies
    }
    shared = {}
    for test in checked["checks"]:
        code, policy = test["id"], test["policy"]
        expected.remove((test["runtime"], code, policy))
        assert test["workers"] == (0 if policy == "S" else {"E2": 9, "E3": 4, "E5": 2}[code])
        assert shared.setdefault(code, test["hash"]) == test["hash"]
    assert not expected
    node = json.loads((BASE / "node.json").read_text())
    node.pop("node")
    for runtime in RUNTIMES.values():
        result = checked["acceptance"][runtime]
        result.pop("reportedNodeVersion")
        assert result == node


def verify():
    plan = json.loads((HERE / "manifest.json").read_text())
    inputs(plan)
    key_hash = sha(HERE / "manifest.json")
    ref = references()
    jobs = schedule(ref)
    assert plan["rows"] == jobs
    assert {x.name for x in (HERE / "ledger").iterdir()} == {j["key"] + ".json" for j in jobs}
    assert {x.name for x in (HERE / "data").iterdir()} == {
        f"{j['key']}-{s}.json.gz" for j in jobs for s in RUNTIMES
    }
    arms = table("arms", "key", "side")
    groups = table("groups", "id", "policy")
    pair_table = table("pairs", "key")
    hashes = []
    for job in jobs:
        for side in RUNTIMES:
            name = f"data/{job['key']}-{side}.json.gz"
            hashes.append(f"{sha(HERE / name)}  {name}")
    assert (HERE / "record.sha256").read_text().splitlines() == hashes
    totals = {name: Counter() for name in RUNTIMES.values()}
    versions = {
        "node": plan["environment"]["node"].lstrip("v"),
        "bun": plan["environment"]["bun"].split("+")[0],
    }
    previous = plan["created"]
    pairs = []
    for row in jobs:
        key = row["key"]
        lease = json.loads((HERE / "ledger" / (key + ".json")).read_text())
        assert (lease["key"], lease["manifest"]) == (key, key_hash)
        assert previous <= lease["at"]
        previous = lease["at"]
        pair = {}
        tag = row["id"], row["policy"]
        for side in row["order"]:
            runtime = RUNTIMES[side]
            path = HERE / "data" / f"{key}-{side}.json.gz"
            try:
                data = read(path)
                assert data["trial"] == dict(row, side=side, runtime=runtime)
                assert data["manifest"] == key_hash and data["exit"] == 0
                assert previous <= data["before"] < data["after"]
                previous = data["after"]
                assert data["runtimeVersion"] == versions[runtime]
                assert data["context"]["logical"] == plan["environment"]["logical"]
                pair[runtime] = calculate(data, ref[tag], totals[runtime])
                compare(arms.pop((key, side)), pair[runtime])
            except Exception:
                print("First difference in", path.name)
                raise
        node, bun = pair["node"], pair["bun"]
        expected = {k: row[k] for k in ("key", "id", "policy", "repeat", "order")}
        expected.update(
            nodeWall=node["wall"],
            bunWall=bun["wall"],
            speed=node["wall"] / bun["wall"],
            nodeP95=node["p95"],
            bunP95=bun["p95"],
            nodeProcess=node["processMs"],
            bunProcess=bun["processMs"],
        )
        compare(pair_table.pop((key,)), expected)
        pairs.append(pair)
        if row["repeat"] == 4:
            compare(groups.pop(tag), summarize(*tag, pairs))
            pairs = []
    assert not pairs and not arms and not groups and not pair_table
    print(json.dumps(dict(pairs=len(jobs), runtimes=totals), sort_keys=True))


if __name__ == "__main__":
    verify()
