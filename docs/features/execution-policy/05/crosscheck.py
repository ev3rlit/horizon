"""Read-only audit of the frozen 05 records. Run with Python 3.10+ and no -O."""

import gzip
import hashlib
import importlib.util
import itertools
import json
import math
import os
import statistics
import sys
from array import array
from collections import Counter, defaultdict
from functools import cache
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
if not __debug__:
    raise RuntimeError("This verifier requires assertions")


def reader(directory):
    # 04 has a command-line module initializer. Give it an isolated set of paths
    # for this read and use only its Python trace/ledger primitives, never verify().
    source = HERE.parent / "04/crosscheck.py"
    spec = importlib.util.spec_from_file_location("trace_reader", source)
    module = importlib.util.module_from_spec(spec)
    with (
        patch.dict(os.environ, POLICY04_OUT=str(directory.parent)),
        patch.object(sys, "argv", [str(source), directory.name]),
    ):
        spec.loader.exec_module(module)
    return module


def read(path):
    return json.loads(path.read_bytes())


def digest(value, *, ordered=False):
    packed = json.dumps(value, sort_keys=ordered, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(packed.encode()).hexdigest()


def verify_inputs(m):
    plan = m.PLAN
    draw = read(HERE / "draw.json")
    m.same(plan["phase"], "05")
    m.same(plan["previous"], 0)
    m.same(plan["build"], m.sha(HERE / "freeze.json"))
    m.same(draw["build"], plan["build"])
    m.same(plan["draw"], m.sha(HERE / "draw.json"))
    m.same(plan["planned"], 24)
    assert draw["at"] <= plan["created"]["at"]

    # Independently enumerate the registered candidate sets. Decode the saved
    # integer in mixed radix. Never generate a seed or choose a replacement.
    worlds = [i for i in range(11, 26) if i not in (12, 17)]
    fields = [[i, j] for i in range(21, 40) for j in range(3, 8) if (i, j) != (32, 4)]
    weights = (9, 1, 7, 1, 5, 1)
    skew = [list(p) for p in sorted(set(itertools.permutations(weights)) - {weights})]
    m.same(draw["options"], dict(worlds=worlds, fields=fields, skew=skew))
    seed = draw["seed"]
    assert type(seed) is int and 0 <= seed < 13 * 94 * 119
    quotient, w = divmod(seed, len(worlds))
    k, f = divmod(quotient, len(fields))
    m.same(draw["selected"], dict(E2=worlds[w], E3=fields[f], E5=skew[k]))
    grid, owners = fields[f]
    settings = {
        "E2": dict(opens=1, rounds=120, villages=worlds[w]),
        "E3": dict(
            opens=16, rounds=16, limit=4, grid=grid, owners=owners, units=grid * grid * owners, grain=1536
        ),
        "E5": dict(opens=1, rounds=120, limit=2, owners=6, checkpoint=60, weights=skew[k]),
    }
    rows = []
    for host in ("node", "chrome"):
        for code, (a, b) in zip(settings, ["SD", "GD", "RB"], strict=True):
            for i, order in enumerate(["AB", "BA", "BA", "AB"], 1):
                rows.append(
                    dict(
                        key=f"05-{len(rows) + 1:03}",
                        host=host,
                        id=code,
                        input="held",
                        settings=settings[code],
                        A=a,
                        B=b,
                        repeat=i,
                        order=order,
                        versions={"A": "F1", "B": "F1"},
                    )
                )
    m.same(plan["rows"], rows, "registered jobs")
    m.same(sorted(p.name for p in (HERE / "ledger").iterdir()), [r["key"] + ".json" for r in rows])
    names = [f"data/{r['key']}-{s}.json.gz" for r in rows for s in "AB"]
    m.same(sorted("data/" + p.name for p in (HERE / "data").iterdir()), names)
    lines = [f"{m.sha(HERE / name)}  {name}" for name in names]
    m.same((HERE / "record.sha256").read_text().splitlines(), lines, "archive inventory")


@cache
def gradient(i, j, seed):
    # Ground-plane PCG3D, using unsigned integer arithmetic.
    offsets = (seed * 0x9E3779B9 + i, seed * 0x7F4A7C15, seed * 0x94D049BB + j)
    x, y, z = [(v * 1664525 + 1013904223) % 2**32 for v in offsets]
    for turn in range(2):
        x = (x + y * z) % 2**32
        y = (y + z * x) % 2**32
        z = (z + x * y) % 2**32
        if not turn:
            x, y, z = (n ^ (n >> 16) for n in (x, y, z))
    return (x >> 8) / 2**23 - 1, (z >> 8) / 2**23 - 1


def raster(n, size, seed):
    # Independent scalar evaluation of the five ground octaves at 8 m spacing.
    samples = [0.0] * (n * n)
    axis = range(-4 * (n - 1), 4 * n, 8)
    turns = [(1, 0, 1), (4, 3, 5), (12, 5, 13), (8, 15, 17)]
    norm = math.sqrt(sum(0.25**k for k in range(5)))

    def fade(t):
        return t * t * t * (10 + t * (-15 + 6 * t))

    for k in range(5):
        a, b, h = turns[k % 4]
        spacing = size / 2**k
        step = 2 ** (math.floor(math.log2(1 / (spacing * h))) - 8)
        scale = round(1 / (spacing * h * step)) * step
        t = max(0, (8 / spacing - 0.3) / 0.6)
        visibility = 1 - t * t * (3 - 2 * t)
        for index, (z, x) in enumerate(itertools.product(axis, repeat=2)):
            u, v = (a * x + b * z) * scale, (a * z - b * x) * scale
            i, j = math.floor(u), math.floor(v)
            fx, fz = u - i, v - j
            wx, wz = fade(fx), fade(fz)
            dot = 0.0
            for dz, dw in enumerate((1 - wz, wz)):
                for dx, du in enumerate((1 - wx, wx)):
                    gx, gz = gradient(i + dx, j + dz, seed + k * 101)
                    dot += du * dw * (gx * (fx - dx) + gz * (fz - dz))
            samples[index] += dot * 1.8956 * visibility * (0.5**k / norm)
    return array("f", samples)


@cache
def terrain(n, owner, seq):
    seed = 10000 * owner + 2 * seq
    heights = [60 * a + 22 * b for a, b in zip(raster(n, 960, seed), raster(n, 360, seed + 1))]
    # Preserve the original left-to-right addition even on Python 3.12+.
    total = 0.0
    for h in heights:
        total += h
    return [total, min(heights), max(heights)]


def snapshot(settings, generation, seq):
    """Reconstruct a complete closed one-Hz lane from its declared producer pair."""
    grid = "grid" in settings
    if grid:
        root, clock, port, contract = "terrain", "author", "value", "field"
        inputs, reduction = ("hills", "rock"), "combine"
    else:
        root, clock, port, contract = "series", "sample", "samples", "series"
        inputs, reduction = ("left", "right"), "total"
    children, work = [], {}
    for name in (*inputs, reduction):
        parents = inputs if name == reduction else ()
        reads = {k: {"mode": "same", "from": {"child": k, "port": port}} for k in parents}
        trigger = dict(kind="frequency", count=1, window=1)
        children.append(dict(kind="unit", id=name, work=name, clock=clock, when=trigger, reads=reads))
        work[name] = dict(
            executor="cpu",
            writes=[name],
            effects=["publish"] if parents else [],
            inputs={k: contract for k in parents},
            outputs={} if parents else {port: contract},
        )
    group = dict(kind="group", id=root, pause="inherit", inputs={}, outputs={}, children=children)
    document = dict(version=1, root=group, sources={}, maps={})
    registry = dict(work=work, contracts={contract: "value"})
    sessions = []
    tick = seq * 1_000_000
    for i in range(settings["owners"]):
        scope = dict(id=root + str(i), generation=generation)
        request = dict(scope=scope, clock=clock, seq=seq, through=tick, inputs=[], cuts={})
        counters = [dict(run=seq, last=tick, due=tick + 1_000_000, phase=0)] * 3
        history = [
            [dict(clock=clock, source=[root, op, port], at=tick, revision=seq, scope=scope)]
            for op in inputs
        ]
        lane = dict(
            clock=clock, request=request, position=tick, counters=counters, history=history, done=True
        )
        state = dict(clocks=[lane], sources={}, stopped=False, paused=[])
        saved = dict(scope=scope, document=document, registry=registry, version=1, state=state)
        config = dict(id=i, n=settings["grid"]) if grid else dict(index=i, weight=settings["weights"][i])
        sessions.append(dict(scope=scope, config=config, lastSeq=seq, snapshot=saved))
    if grid:
        return [session["snapshot"] for session in sessions]
    adapter = dict(id="policy.series", version=1, schema="weighted-u32")
    return dict(version=1, adapter=adapter, sessions=sessions)


def results(m, data, shared):
    m.output_checks(data)  # Includes modular closed-form E5 results and commit order.
    trial = data["trial"]
    s = trial["settings"]
    world = trial["id"] == "E2"
    kind = "world" if world else "batch"
    receipt = []
    if not world:
        expected = digest(snapshot(s, 1, s["rounds"]), ordered=True)
    for loop, item in enumerate(data["audit"]):
        m.same(list(item), [kind])
        value = item[kind]
        logical = dict(value)
        if world:
            # The serialized world image includes physical worker partitioning.
            logical.pop("checkpoint")
        else:
            prefix, work = (
                ("terrain", ["hills", "rock", "combine"])
                if "grid" in s
                else ("series", ["left", "right", "total"])
            )
            owners = [dict(id=prefix + str(i), generation=1) for i in range(s["owners"])]
            m.same(value["tickets"]["owners"], owners)
            m.same(value["tickets"]["paths"], [[prefix, op] for op in work])
            m.same("boundary" in value, "checkpoint" in s)
            m.same(value["checkpoint"], expected, "closed batch snapshot")
            if "checkpoint" in s:
                m.same(value["boundary"], digest(snapshot(s, 1, s["checkpoint"]), ordered=True))
                m.TOTAL["matching_boundaries"] += 1
            m.TOTAL["batch_snapshots"] += 1
            if "grid" in s:
                for seq, outputs in enumerate(value["values"], 1):
                    for j, (summary,) in enumerate(outputs):
                        m.same(summary, terrain(s["grid"], j, seq), ("terrain", j, seq))
        m.same(shared.setdefault(trial["id"], logical), logical, ("cross-host result", loop))
        receipt.append(
            [
                item.get(k, {}).get(field)
                for k, fields in (
                    ("world", ("actual", "observe", "first", "last", "commits")),
                    ("batch", ("actual", "first", "last", "checkpoint", "boundary")),
                )
                for field in fields
            ]
        )
    return digest(receipt)


def event_order(s):
    yield "open", None
    if "villages" in s:
        for i in range(1, 87):
            yield "prelude", i
        yield "split", None
    for i in range(1, s["rounds"] + 1):
        yield "round", i
        if i == s.get("checkpoint"):
            yield "mid", i
    if "villages" in s:
        yield "view", None
        yield "observe", None
    yield "save", None
    yield "close", None


def decisions(m, data):
    trial = data["trial"]
    s, policy = trial["settings"], trial["policy"]
    logical = data["context"]["logical"]
    cap = min(16, logical - 1)
    world = "villages" in s
    kind = "world" if world else "batch"
    m.same(data["lifetime"], "reuse")
    m.same(data["probeMs"], 0)
    m.same(len(data["decisions"]), s["opens"])
    m.same(data["initial"], dict(used=0, retiring=0, pending=0, bytes=0, idle=0, live=0, limit=cap))
    m.same(data["initial"], data["final"])
    rules = {"S": "serial", "G": "available", "D": "adaptive", "R": "roundRobin", "B": "balance"}
    rule = [dict(op=rules[policy])]
    if policy in ("R", "B"):
        rule.insert(0, dict(op="fixed", count=2))
    m.same(data["rule"], dict(kind="execution.policy", version=1, rules=rule))
    constraints = [dict(path=["engine", "rules", 0], limit=cap)]
    if "limit" in s:
        constraints.append(dict(path=["project", "executionPolicy", "rules", 0], limit=s["limit"]))
        m.same(data["limit"]["rules"], [dict(op="limit", count=s["limit"])])
    else:
        assert "limit" not in data
    expected = [(i, op, seq, kind) for i in range(s["opens"]) for op, seq in event_order(s)]
    m.same([(e["loop"], e["op"], e.get("seq"), e["kind"]) for e in data["events"]], expected)
    history = m.History()
    for i, d in enumerate(data["decisions"]):
        m.same((d["loop"], d["kind"], d["restored"], d["probe"]), (i, kind, False, False))
        a, b = d["before"], d["after"]
        events = [e for e in data["events"] if e["loop"] == i]
        idle = data["decisions"][i - 1]["released"]["idle"] if i else 0
        maximum, free, width, reason, weights = m.facts(trial, d, history, logical, idle)
        placement = m.lane_map(weights, width, policy == "R")
        origin = dict(
            width=["engine", "rules", 1] if policy == "D" else ["request", "policy", "rules", 0],
            goal=["engine", "rules", 3],
            placement=["request", "policy", "rules", 1] if policy in ("R", "B") else ["engine", "rules", 2],
        )
        for record in (a, b):
            m.same(
                (record["maximum"], record["available"], record["width"], record["actual"]),
                (maximum, free, width, width),
                ("width", i),
            )
            m.same((record["logical"], record["groups"]), (logical, len(weights) - int(world)))
            m.same(
                (record["goal"], record["constraints"], record["origin"]),
                ("throughput", constraints, origin),
            )
            m.same((record["placement"], record["reason"]), (placement, reason))
            m.same(
                (record["slots"], record["reused"], record["launched"]),
                (a["slots"], b["reused"], b["launched"]),
            )
        m.same(len(set(a["slots"])), width)
        m.same(b["activeSlots"], width)
        m.same(a["activeSlots"], int(world and width > 0))
        m.same(m.scores(a["scores"]), history.cost)
        m.same(a.get("winner"), history.current)
        if policy == "D" and reason in ("sample", "warm", "hold", "probe"):
            m.same(a["learning"], "pending")
            price = m.learning_price(events, kind, "throughput")
            history.update(width, price, reason, b)
            m.same(b["learning"], "observed")
            m.TOTAL["updates"] += 1
        else:
            m.same((a["learning"], b["learning"]), (reason, reason))
        m.same(m.scores(b["scores"]), history.cost, ("score", i))
        m.same(b.get("winner"), history.current, ("winner", i))
        if world:
            m.same(d["initial"]["owners"], [["Original", 1, a["slots"][0] if width else 0]])
            owners = [
                [f"Village{j}", j + 1, a["slots"][placement[j]] if width else 0]
                for j in range(1, s["villages"] + 1)
            ]
            m.same(d["split"]["owners"], owners)
            m.same(d["final"]["owners"], owners)
            m.same(d["split"]["lastPublished"], 88)
        for r, last in ((d["initial"], 1 if world else 0), (d["final"], s["rounds"] + 88 * world)):
            m.same(r["lastPublished"], last)
            m.same(r["selected"], ("resident" if world else "sessions") if width else "serial")
            if not world:
                m.same((r["workers"], r["pending"]), (width, 0))
        m.TOTAL["decisions"] += 1
        m.TOTAL["reused"] += b["reused"]


def overlap(intervals, guard):
    for (slot, a, b), (other, x, y) in itertools.combinations(intervals, 2):
        if slot != other and min(b, y) - max(a, x) > guard:
            return 1
    return 0


def check_traces(m, data, tag, slots):
    s, context = data["trial"]["settings"], data["context"]
    world = "villages" in s
    raw = m.port_checks(data)
    m.same(data["life"]["ended"], data["life"]["created"])
    m.TOTAL["ended"] += data["life"]["ended"]
    assert data["start"] <= data["setupEnd"] <= data["closeStart"] <= data["finish"]
    last = data["start"]
    alive = set()
    for worker, event, timestamp in data["life"]["events"]:
        assert last <= timestamp <= data["finish"]
        if event == "spawn":
            assert worker not in alive
            alive.add(worker)
        else:
            m.same(event, "exit")
            alive.remove(worker)
        assert len(alive) <= min(s.get("limit", 16), 16, context["logical"] - 1)
        last = timestamp
    assert not alive
    samples = data["samples"]
    assert samples[0][0] <= data["start"] and samples[-1][0] >= data["finish"]
    assert all(a[0] <= b[0] for a, b in zip(samples, samples[1:]))
    assert all(0 <= x[2] <= data["life"]["high"] for x in samples)
    for e in data["events"]:
        begin, end = e["marks"]
        assert e["start"] <= begin <= end <= e["end"]
        b = e["balance"]
        m.same(b["limit"], data["initial"]["limit"])
        assert 0 <= b["idle"] <= b["live"] <= b["limit"]
        if e["op"] == "prelude":
            m.same(e["commit"], e["seq"] + 1)
        if e["op"] == "round":
            assert begin <= e[e["kind"]] <= e["end"]
        for p in e["packets"]:
            m.same(p["kind"], "resident" if world else "execution")
            assert 0 <= p["moved"] and p["used"] <= b["limit"]
        for op, owner, a, z in e.get("compute", []):
            assert e["start"] <= a <= z <= e["end"]
    runs = [e for e in data["events"] if e["op"] == "round"]
    m.same(data["first"], runs[0]["end"])
    guard = 2 * context["quantumUs"] / 1000
    metric = Counter()
    spread, post = [], []
    local = defaultdict(Counter)
    for e in runs:
        handlers, work, finishes = [], [], []
        relevant = [p for p in e["packets"] if p["phase"] in ("run", "advance")]
        if not world:
            prefix = "terrain" if "grid" in s else "series"
            for part in relevant or [e]:
                names = part.get("ids", [prefix + str(i) for i in range(s["owners"])])
                ops = ["hills", "rock", "combine"] if prefix == "terrain" else ["left", "right", "total"]
                wanted = [(op, int(name.removeprefix(prefix))) for name in names for op in ops]
                m.same([(op, owner) for op, owner, _, _ in part["compute"]], wanted, "ticket sequence")
            if relevant:
                assert not e.get("compute")
        for p in relevant:
            slot = p["slot"]
            finishes.append(p["received"])
            if not p["count"]:
                continue
            row = local[slot]
            row["packets"] += 1
            row["rows"] += p["count"]
            row["handler"] += m.duration(p)
            row["replyLag"] += p["received"] - p["sent"]
            row["tail"] += e["end"] - p["received"]
            handlers.append((slot, p["start"], p["end"]))
            if world:
                work.append(handlers[-1])
            row["compute"] += 0
            for _, _, a, b in p.get("compute", []):
                row["compute"] += b - a
                work.append((slot, a, b))
        metric["overlap"] += overlap(work, guard)
        metric["possible"] += overlap(work, 0)
        metric["handlers"] += overlap(handlers, guard)
        if finishes:
            spread.append(max(finishes) - min(finishes))
            post.append(e["end"] - max(finishes))
    for slot, counts in local.items():
        check_fields(m, slots.pop((tag["key"], tag["side"], slot)), dict(tag, slot=slot, **counts))
    return dict(
        metric,
        bytes=raw,
        spread95=m.cut(spread, 0.95) if spread else None,
        post95=m.cut(post, 0.95) if post else None,
    )


def check_fields(m, row, expected):
    m.same(set(row), set(expected), "report fields")
    for name, value in expected.items():
        try:
            if isinstance(value, float):
                m.close(row[name], value)
            elif isinstance(value, list):
                m.same(json.loads(row[name]), value)
            else:
                m.same(row[name], str(value) if value is not None else "-")
        except Exception:
            print("Mismatched report field", row.get("key"), name, row[name], value)
            raise


def measurement(m, data, tag, tables, shared):
    t, events = data["trial"], data["events"]
    s = t["settings"]
    env, ctx = m.PLAN["environment"], data["context"]
    m.same(ctx["logical"], env["logical"])
    if t["host"] == "chrome":
        assert ctx["secure"] and ctx["visible"] and not ctx["isolated"] and not data["hidden"]
        m.same(data["chrome"], env["chrome"])
        m.same(data["spawned"], data["life"]["created"])
    else:
        m.same(ctx["node"], env["node"])
    origin = (t["host"], ctx["origin"])
    assert origin not in m.ROOTS
    m.ROOTS.add(origin)
    decisions(m, data)
    values = check_traces(m, data, tag, tables["slots"])
    receipt = results(m, data, shared)
    life = data["life"]
    ds = [d["after"] for d in data["decisions"]]
    widths = [d["width"] for d in ds]
    m.same(
        tables["audit"].pop((t["key"], t["side"])),
        dict(
            key=t["key"],
            side=t["side"],
            receipt=receipt,
            slots=life["created"],
            ended=life["ended"],
            checked=len(ds),
            worlds=s.get("villages", 0) * s["rounds"],
            tickets=s.get("owners", 0) * len(ds) * s["rounds"] * 3,
            last=[d["final"]["lastPublished"] for d in data["decisions"]],
            balance=data["final"],
        ),
    )

    start = data["start"]
    wall = data["finish"] - start
    packets = [p for e in events for p in e["packets"]]
    phases = Counter(p["phase"] for p in packets)
    runs = [e for e in events if e["op"] == "round"]
    periodic = [e for e in runs if any(p["phase"] == "checkpoint" for p in e["packets"])]
    mid = s.get("checkpoint")
    latencies = [m.duration(e) for e in runs]
    if mid:
        (save,) = [e for e in events if e["op"] == "mid"]
        latencies[mid - 1] = save["end"] - runs[mid - 1]["start"]

    def latency(kind):
        return m.cut([e[kind] - e["start"] for e in runs], 0.95) if kind in runs[0] else None

    def elapsed(group, *ops):
        return sum(m.duration(e) for e in group if not ops or e["op"] in ops)

    def volume(group, phase):
        return sum(p["bytes"] + p["reply"] for p in group if p["phase"] == phase)

    memory = [x[1] or 0 for x in data["samples"]]
    values.update(
        tag,
        order=t["order"],
        repeat=t["repeat"],
        firstOpened="-",
        clockUs=ctx["quantumUs"],
        compile=data["compileMs"],
        wall=wall,
        outer=wall,
        probe=0,
        setup=data["setupEnd"] - start,
        open=elapsed(events, "open"),
        prelude=elapsed(events, "prelude"),
        split=elapsed(events, "split"),
        first=data["first"] - start,
        work=sum(latencies),
        elapsed=runs[-1]["end"] - runs[0]["start"],
        rounds=len(runs),
        rate=1000 * len(runs) / wall,
        first20=sum(latencies[:20]) if len(runs) == 120 else None,
        last100=sum(latencies[20:]) if len(runs) == 120 else None,
        p50=m.cut(latencies, 0.5),
        p95=m.cut(latencies, 0.95),
        p99=m.cut(latencies, 0.99),
        slowest=max(latencies),
        firstRound=latencies[0],
        lastRound=latencies[-1],
        lastReply=runs[-1]["end"] - start,
        periodic=len(periodic),
        periodicMs=elapsed(periodic),
        ordinary95=m.cut([m.duration(e) for e in runs if e not in periodic and e["seq"] != mid], 0.95),
        world95=latency("world"),
        batch95=latency("batch"),
        worldLast=runs[-1]["world"] - start if "world" in runs[-1] else None,
        batchLast=runs[-1]["batch"] - start if "batch" in runs[-1] else None,
        mid=elapsed(events, "mid"),
        resume=0,
        reopenGap=None,
        boundaryGap=runs[mid]["end"] - runs[mid - 1]["end"] if mid else None,
        tail60=sum(latencies[mid:]) if mid else None,
        save=elapsed(events, "view", "observe", "save"),
        close=elapsed(events, "close"),
        shutdown=data["finish"] - data["closeStart"],
        check=data["verifyMs"],
        created=life["created"],
        reused=sum(d["reused"] for d in ds),
        switches=sum(x != y for x, y in zip(widths, widths[1:])),
        widths=",".join(map(str, widths)),
        packets=len(packets),
        moved=sum(p["moved"] for p in packets),
        installs=phases["install"],
        installBytes=volume(packets, "install"),
        releases=phases["release"],
        ack=phases["finish"],
        periodicBytes=sum(volume(e["packets"], "checkpoint") for e in periodic),
        usedBytes=life["high"],
        processPeak=max(memory),
        sampleDelta=max(memory) - memory[0],
        localReduction=sum(
            b - a for e in events for op, _, a, b in e.get("compute", []) if op in ("combine", "total")
        ),
        receipt=receipt,
    )
    check_fields(m, tables["arms"].pop((t["key"], t["side"])), values)
    cumulative = []
    for i, d in enumerate(ds):
        group = [e for e in events if e["loop"] == i]
        span = elapsed(group)
        cumulative.append(span + (cumulative[-1] if cumulative else 0))
        measured = latencies[i * s["rounds"] : (i + 1) * s["rounds"]]
        row = tables["sessions"].pop((t["key"], t["side"], i + 1))
        delta = row.pop("adaptiveMinusOther")
        check_fields(
            m,
            row,
            dict(
                tag,
                n=i + 1,
                distribution=t["input"],
                span=span,
                open=elapsed(group, "open"),
                work=sum(measured),
                save=elapsed(group, "view", "observe", "save"),
                close=elapsed(group, "close"),
                rate=1000 * len(measured) / span,
                p95=m.cut(measured, 0.95),
                p99=m.cut(measured, 0.99),
                actual=d["actual"],
                reason=d["reason"],
                active=d["activeSlots"],
                launched=d["launched"],
                reused=d["reused"],
                learning=d["learning"],
                scores=[d["scores"]],
                winner=d.get("winner"),
                cumulative=cumulative[-1],
            ),
        )
        tables["deltas"][t["key"], t["side"], i] = delta
    m.TOTAL["arms"] += 1
    m.TOTAL["rounds"] += len(runs)
    return values, cumulative


def reports(m):
    def index(rows, extra):
        indexed = {}
        for row in rows:
            key = tuple(int(row[k]) if k in ("n", "slot") else row[k] for k in extra)
            assert key not in indexed, key
            indexed[key] = row
        return indexed

    return dict(
        arms=index(m.table("arms"), ["key", "side"]),
        sessions=index(m.table("sessions"), ["key", "side", "n"]),
        slots=index(m.table("slots"), ["key", "side", "slot"]),
        pairs=index(m.table("pairs"), ["key"]),
        groups=index(m.table("groups"), ["host", "id"]),
        audit=index(map(json.loads, (m.BASE / "audit.jsonl").read_text().splitlines()), ["key", "side"]),
        deltas={},
    )


def pair(m, row, arms, tables):
    (a, ca), (b, cb) = arms
    key = row["key"]
    m.same(a["receipt"], b["receipt"])
    diffs = [y - x for x, y in zip(ca, cb, strict=True)]
    for i, value in enumerate(diffs):
        for side in "AB":
            recorded = tables["deltas"].pop((key, side, i))
            if row["B"] == "D":
                m.close(recorded, value)
            else:
                m.same(recorded, "-")
    expected = {k: row[k] for k in ("key", "host", "id", "input", "A", "B", "order", "repeat")}
    expected.update(
        first="-",
        a=a["wall"],
        b=b["wall"],
        delta=b["wall"] - a["wall"],
        speed=a["wall"] / b["wall"],
        p95ratio=b["p95"] / a["p95"],
        firstCross=None,
        sustainedFrom=None,
        reversals=None,
        adaptiveDelta=None,
    )
    for name in ("p95", "p99", "first", "work", "last100", "overlap", "created"):
        expected[name + "A"] = a[name]
        expected[name + "B"] = b[name]
    if row["id"] == "E3":
        behind = [i + 1 for i, d in enumerate(diffs) if d > 0]
        expected.update(
            firstCross=next((i + 1 for i, d in enumerate(diffs) if d <= 0), None),
            sustainedFrom=max(behind, default=0) + 1 if diffs[-1] <= 0 else None,
            reversals=sum((x > 0) != (y > 0) for x, y in zip(diffs, diffs[1:])),
            adaptiveDelta=diffs[-1],
        )
    check_fields(m, tables["pairs"].pop((key,)), expected)
    return expected


def group(m, saved, pairs, measurements):
    m.same([p["order"] for p in pairs], ["AB", "BA", "BA", "AB"])

    def column(name):
        return [p[name] for p in pairs]

    ratio = column("speed")
    latency = column("p95ratio")
    med = statistics.median
    expected = {k: pairs[0][k] for k in ("host", "id", "input", "A", "B")}
    expected.update(
        n=4,
        medA=med(column("a")),
        medB=med(column("b")),
        speed=med(ratio),
        min=min(ratio),
        max=max(ratio),
        aggregate=sum(column("a")) / sum(column("b")),
        delta=med(column("delta")),
        faster=sum(v < 0 for v in column("delta")),
        latency=med(latency),
        low=min(latency),
        high=max(latency),
        lowerP95=sum(x < 1 for x in latency),
        AB=med([ratio[0], ratio[3]]),
        BA=med(ratio[1:3]),
    )
    fields = """first work p95 p99 last100 open prelude split elapsed world95 batch95 boundaryGap
    tail60 mid resume periodicMs ordinary95 shutdown created reused switches overlap spread95 post95
    localReduction processPeak usedBytes bytes packets installs ack rate compile"""
    for field in fields.split():
        for side in "AB":
            xs = [a[field] for a in measurements if a["side"] == side and a[field] is not None]
            expected[field + side] = med(xs) if xs else None
    check_fields(m, saved, expected)


def verify_build(m):
    frozen = read(HERE / "freeze.json")
    m.same(frozen["phase"], "05")
    m.same(frozen["environment"], m.PLAN["environment"])
    m.same(frozen["inputs"], m.sha(HERE / "inputs-F1.json"))
    m.same(m.PLAN["builds"], frozen["builds"])
    assert frozen["created"]["at"] <= read(HERE / "draw.json")["at"]
    inputs = read(HERE / "inputs-F1.json")
    m.same(inputs["version"], "F1")
    for entries in (frozen["files"], inputs["sources"]):
        for name, fingerprint in entries.items():
            m.same(m.sha(HERE.parents[3] / name), fingerprint, name)
    info = frozen["builds"]["F1"]
    for name in ("archive", "source", "compiled", "hosts"):
        m.same(info[name], inputs[name], name)
    m.same(info["compiled"], digest(inputs["dependencies"]))
    m.same(info["source"], digest(inputs["sources"]))
    m.same(set(info["hosts"]), {"node", "chrome"})
    m.same(info["profile"], m.sha(HERE / "preflight-F1.json"))
    profile = read(HERE / "preflight-F1.json")
    previous = read(HERE.parent / "04/preflight-B1.json")
    m.same(profile["checks"], previous["checks"])
    m.same(profile["hosts"], info["hosts"])
    m.same(profile["source"], info["source"])
    for host in ("node", "chrome"):
        m.same(set(info["hosts"][host]), {"main", "worker", "restore"})
        m.same(profile[host]["ir"], frozen["ir"])
        m.same(profile[host]["ir"], previous[host]["ir"])
        m.same(profile[host]["environment"]["logical"], frozen["environment"]["logical"])
        m.same(read(HERE / f"{host}.json"), read(HERE.parent / f"04/B1/{host}-check.json"))


def verify_restore(m, observed):
    saved = read(HERE / "restore.json")
    m.same(saved["matchingArms"], m.TOTAL["matching_boundaries"])
    m.same(saved["matchingArms"], 16)
    s = next(row["settings"] for row in m.PLAN["rows"] if row["id"] == "E5")
    initial = snapshot(s, 1, s["checkpoint"])
    final = snapshot(s, 2, s["rounds"])
    m.same(digest(initial, ordered=True), observed["boundary"])
    for host in ("node", "chrome", "isolated"):
        trace = saved[host]
        m.same(trace["resume"], initial, (host, "resume"))
        m.same(trace["final"], final, (host, "restored result"))
        for i, (policy, fact) in enumerate(zip("RB", trace["facts"], strict=True)):
            m.same(fact["id"], policy)
            m.same(fact["placement"], m.lane_map(s["weights"], 2, policy == "R"))
            m.same((fact["from"], fact["to"]), (s["checkpoint"] + 1, s["rounds"]))
            m.same(fact["boundary"], observed["boundary"])
            m.same(fact["restored"], digest(final, ordered=True))
            m.same((fact["learning"], fact["activeSlots"]), ("resumed", 2))
            m.same((fact["launched"], fact["reused"]), (0, 2) if i else (2, 0))
            m.TOTAL["restores"] += 1


def verify():
    m = reader(HERE)
    verify_build(m)
    verify_inputs(m)
    tables = reports(m)
    shared = {}
    previous = m.PLAN["created"]["at"]
    manifest = m.sha(HERE / "manifest.json")
    pairs, measurements = [], []
    for index, row in enumerate(m.PLAN["rows"], 1):
        key = row["key"]
        ledger = read(HERE / f"ledger/{key}.json")
        m.same((ledger["key"], ledger["number"], ledger["manifest"]), (key, index, manifest))
        assert previous <= ledger["stamp"]["at"]
        previous = ledger["stamp"]["at"]
        arms = {}
        for side in row["order"]:
            path = HERE / f"data/{key}-{side}.json.gz"
            try:
                with gzip.open(path) as stream:
                    data = json.load(stream)
                trial = dict(row, side=side, policy=row[side], version=row["versions"][side])
                m.same(data["trial"], trial)
                assert not data.get("error"), data.get("error")
                m.same(data["manifest"], manifest)
                assert previous <= data["before"]["at"] <= data["after"]["at"]
                previous = data["after"]["at"]
                tag = {k: trial[k] for k in ("key", "side", "id", "host", "input", "policy", "version")}
                arms[side] = measurement(m, data, tag, tables, shared)
                measurements.append(arms[side][0])
            except Exception:
                print("First difference in", path)
                raise
        pairs.append(pair(m, row, (arms["A"], arms["B"]), tables))
        m.BY_HOST[row["host"]]["pairs"] += 1
        m.TOTAL["pairs"] += 1
        if len(pairs) == 4:
            group(m, tables["groups"].pop((row["host"], row["id"])), pairs, measurements)
            pairs, measurements = [], []
    for name, table in tables.items():
        m.same(len(table), 0, name + " extra rows")
    m.same(len(m.ROOTS), 48)
    m.same(m.TOTAL["workers"], m.TOTAL["ended"])
    verify_restore(m, shared["E5"])
    print(json.dumps(dict(phase="05", hosts=m.BY_HOST, **m.TOTAL), sort_keys=True))


if __name__ == "__main__":
    verify()
