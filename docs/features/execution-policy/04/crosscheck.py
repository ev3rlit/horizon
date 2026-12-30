"""Reconstruct the registered input, work, slot lifetimes, decisions and costs without engine code."""

import csv
import gzip
import hashlib
import json
import math
import os
import statistics
import sys
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = Path(os.environ.get("POLICY04_OUT", HERE))
SPEC = json.loads((HERE.parent / "02/matrix.json").read_text())
PHASE = sys.argv[1] if len(sys.argv) > 1 else "A"
PARTIAL = "--partial" in sys.argv
BASE = ROOT / PHASE
PLAN = json.loads((BASE / "manifest.json").read_text())
TOTAL = Counter()
ROOTS = set()
BY_HOST = defaultdict(Counter)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def same(x, y, note=""):
    if x != y:
        raise AssertionError((note, str(x)[:480], str(y)[:480]))


def close(a, b):
    assert abs(float(a) - float(b)) < 1.1e-6, (a, b)


def cut(values, p):
    return sorted(values)[math.ceil(len(values) * p) - 1]


def arms():
    for host in SPEC["hosts"]:
        for code, pairs in SPEC["matrix"].items():
            for case, a, b in pairs:
                if PHASE != "A":
                    if "/".join([code, case, a, b]) != PLAN["target"]["contrast"]:
                        continue
                    a = b = PLAN["target"]["policy"]
                settings = dict(SPEC["inputs"][code])
                settings.update(settings.pop("byInput", {}).get(case, {}))
                if code == "E4":
                    settings["weights"] = [SPEC["weights"][phase] for phase in settings["phases"]]
                if code == "E5":
                    settings["weights"] = SPEC["weights"][case]
                for i, order in enumerate(["AB", "BA", "BA", "AB"]):
                    yield dict(
                        host=host,
                        id=code,
                        input=case,
                        A=a,
                        B=b,
                        repeat=i + 1,
                        order=order,
                        settings=settings,
                        **({"first": ["world", "batch"][i % 2]} if code == "E6" else {}),
                    )


def scores(items):
    return {int(w): v for w, v in items.items()}


class History:
    def __init__(self):
        self.cost = {}
        self.current = None
        self.rival = None
        self.last = {}
        self.held = 0
        self.round = 0
        self.new_first = False
        self.prepared = set()

    def choose(self, c, f, idle):
        if f < 2:
            return (0, "insufficient")
        if f < c:
            return (f, "contended")
        widths = [c, 0] + [n for n in [2, 4, 8] if n < c]
        for n in widths:
            if n not in self.cost:
                return (n, "sample")
        if (
            self.round == len(widths)
            and self.new_first
            and self.current in self.prepared
            and 0 < self.current < c
            and idle >= c
        ):
            return c, "warm"
        if self.held < 8:
            return self.current, "hold"
        return min((n for n in widths if n != self.current), key=lambda n: (self.last[n], n)), "probe"

    def update(self, w, price, why, physical):
        fresh = physical["launched"] == w and w > 0
        reused = physical["reused"] == w and w > 0
        if not self.round:
            self.new_first = fresh
        if why == "sample" and reused:
            self.prepared.add(w)
        if why == "warm":
            assert reused and physical["activeSlots"] == w
            del self.cost[w]
            TOTAL["warm_rechecks"] += 1
        self.round += 1
        self.last[w] = self.round
        self.cost[w] = (3 * self.cost[w] + price + 2) // 4 if w in self.cost else price
        best = min(self.cost, key=lambda k: (self.cost[k], k))
        old = self.current
        if why == "sample":
            self.current = best
        elif self.cost[best] < self.cost[old]:
            if self.rival != best:
                self.rival = best
                self.held = self.held + 1 if why == "hold" else 0
                return
            self.current = best
        self.held = self.held + 1 if why == "hold" and old == self.current else 0
        self.rival = None


def lane_map(weights, width, cyclic):
    if not width:
        return []
    if cyclic:
        return [i % width for i in range(len(weights))]
    result = [None] * len(weights)
    loads = [0] * width
    for i in sorted(range(len(weights)), key=lambda j: -weights[j]):
        chosen = loads.index(min(loads))
        result[i] = chosen
        loads[chosen] += weights[i]
    return result


def facts(trial, d, history, logical, idle):
    policy = trial["policy"]
    s = trial["settings"]
    is_world = d["kind"] == "world"
    groups = s["villages"] if is_world else s["owners"]
    cap = min(logical - 1, 16, s.get("limit", 16), groups)
    weights = [1] * (groups + int(is_world and not d["restored"]))
    if trial["id"] == "E4":
        weights = s["weights"][d["loop"] // s["phase"]]
    if trial["id"] == "E5":
        weights = s["weights"]
    if policy == "S":
        return 0, 0, 0, "serial", weights
    if policy in ["F2", "F2-fresh", "F2+F2", "R", "B", "stay4", "4to4", "4to2"] or d["probe"]:
        width = 2
        if trial["id"] == "E8":
            width = 2 if policy == "4to2" and d["restored"] else 4
        if d["probe"] and policy == "D+D":
            width = 4
        return width, width, width, "fixed", weights
    if policy in ["together", "limit2+limit2"]:
        cap = 2
    if policy == "G":
        return cap, cap, cap, "available", weights
    if policy == "U":
        return cap, cap, min(cap, math.ceil(s["units"] / s["grain"])), "algorithm", weights
    if cap < 2:
        cap = 0
    free = 0 if policy == "D+D" and d["kind"] != trial["first"] else cap
    return cap, free, *history.choose(cap, free, idle), weights


def learning_price(action, kind, goal):
    # In a joint open both clocks start together. The installed batch is ready
    # at the first product clock read after its last installation acknowledgement.
    elapsed = 0
    durations = []
    for event in action:
        if event["kind"] not in (kind, "both") or event["op"] in ("reclaim", "return"):
            continue
        m = event["marks"]
        first, last = m[0], m[-1]
        if event["op"] == "together" and kind == "batch":
            pos = max(p["mark"] for p in event["packets"] if p["kind"] == "execution")
            last = m[pos]
        if event["op"] == "round" and event["kind"] == "both":
            if kind == "batch":
                first = m[event["batchStart"]]
            last = m[event[kind + "End"]]
        assert first <= last
        elapsed += last - first
        if event["op"] in ("prelude", "round"):
            durations.append(last - first)
    price = cut(durations, 0.95) if goal == "lowLatency" else elapsed / len(durations)
    return math.floor(1000 * price + 0.5)


def check_decisions(data):
    h = defaultdict(History)
    trial = data["trial"]
    logical = data["context"]["logical"]
    for index, d in enumerate(data["decisions"]):
        kind = d["kind"]
        if "after" not in d:
            if trial["policy"] == "L":
                same(d["initial"]["reason"], "unmeasured")
            else:
                same(d["initial"]["selected"], "prepare")
                same(d["initial"]["workers"], int(trial["policy"][-1]))
            continue
        hist = h[kind, d["probe"], d["restored"]]
        a, b = d["before"], d["after"]
        # The only registered B1 contrast has one domain, no external borrowers
        # and an elapsed lifetime shorter than one idle expiry.
        idle = 0
        if trial["version"] == "B1" and index:
            same((trial["id"], trial["policy"], data["lifetime"]), ("E3", "D", "reuse"))
            assert data["finish"] - data["start"] < 30000
            idle = data["decisions"][index - 1]["released"]["idle"]
        maxw, free, width, reason, weights = facts(trial, d, hist, logical, idle)
        same(
            (a["logical"], a["maximum"], a["available"], a["width"], a["actual"], a["reason"]),
            (logical, maxw, free, width, width, reason),
            ("decision", d["loop"], kind),
        )
        same(a["groups"], len(weights) - int(kind == "world" and not d["restored"]))
        same(a["goal"], "lowLatency" if trial["policy"] == "T" else "throughput")
        assert len(set(a["slots"])) == width and max(a["slots"], default=-1) < min(16, logical - 1)
        expected = lane_map(weights, width, trial["policy"] == "R")
        if kind == "world" and not width:
            expected = []
        if d["restored"] and trial["policy"] == "4to4":
            expected = [s for _, _, s in data["decisions"][0]["final"]["owners"]]
        same(a["placement"], expected, "placement")
        if kind == "world":
            actual = [slot for _, _, slot in d["final"]["owners"]]
            if not d["probe"]:
                same(
                    actual,
                    (
                        [0] * a["groups"]
                        if not width
                        else [a["slots"][j] for j in (expected if d["restored"] else expected[1:])]
                    ),
                    "village owners",
                )
        for field in (
            "width",
            "slots",
            "placement",
            "logical",
            "origin",
            "reason",
            "constraints",
            "actual",
            "available",
            "maximum",
        ):
            same(a[field], b[field], field)
        same(len(b["slots"]), b["reused"] + b["launched"], "physical")
        if not d["probe"]:
            same(b["activeSlots"], width, "activeSlots")
        same(scores(a["scores"]), hist.cost, "prior")
        same(a.get("winner"), hist.current, "prior winner")
        learned = reason in ("sample", "hold", "probe", "warm") and not d["restored"]
        if learned:
            items = [e for e in data["events"] if e["loop"] == d["loop"]]
            price = learning_price(items, kind, b["goal"])
            hist.update(width, price, reason, b)
            same(b["learning"], "observed")
            TOTAL["updates"] += 1
        else:
            same(b["learning"], "resumed" if d["restored"] else reason)
        same(scores(b["scores"]), hist.cost, ("score", d["loop"], kind))
        same(b.get("winner"), hist.current, "winner")
        TOTAL["decisions"] += 1


def output_checks(data):
    t = data["trial"]
    s = t["settings"]
    same(len(data["audit"]), s.get("opens", 1))
    for loop, row in enumerate(data["audit"]):
        for a in row.values():
            same(a["actual"], a["expected"], "serial output")
        if "world" in row:
            w = row["world"]
            same(w["rows"], s["villages"] * s["rounds"])
            same(w["commits"], list(range(89, 89 + s["rounds"])))
            TOTAL["world_rows"] += w["rows"]
        if "batch" not in row:
            continue
        b = row["batch"]
        owners = s["owners"]
        same(b["tickets"]["count"], s["rounds"] * owners * 3)
        TOTAL["tickets"] += b["tickets"]["count"]
        same(len(b["values"]), s["rounds"])
        for i, values in enumerate(b["values"], 1):
            same(len(values), owners)
            if t["id"] in ("E4", "E5"):
                weights = s["weights"][loop // s["phase"]] if t["id"] == "E4" else s["weights"]
                # A x + b iterated K times, modulo 2^32. Evaluate the closed
                # form modulo (A-1)*2^32 before the exact integer division.
                for j, weight in enumerate(weights):
                    a = 1664525
                    m = 2**32
                    step = pow(a, 4096 * weight, (a - 1) * m)
                    left = (step * (2 * j + i) + 1013904223 * ((step - 1) // (a - 1))) % m
                    right = (left + step) % m
                    same(values[j], [left, right, left + right], "integer outputs")
                    TOTAL["integer_rows"] += 1
            else:
                for (summary,) in values:
                    total, lo, hi = summary
                    assert lo <= total / s["grid"] ** 2 <= hi
                    TOTAL["terrain_rows"] += 1


def duration(e):
    return e["end"] - e["start"]


def port_checks(data):
    t = data["trial"]
    spec = t["settings"]
    maxw = min(spec.get("limit", 16), data["context"]["logical"] - 1)
    byte_cap = (128 if t["host"] == "chrome" else 256) * 1024**2
    life = data["life"]
    launches = {}
    exits = {}
    for w, op, when in life["events"]:
        table = launches if op == "spawn" else exits
        assert w not in table
        table[w] = when
    same(set(launches), set(exits))
    same(len(launches), life["created"])
    same(len(exits), life["ended"])
    for w, born in launches.items():
        assert data["start"] <= born <= exits[w] <= data["finish"]
    lease_requests = defaultdict(list)
    seen = {}
    slots = {}
    setup = {}
    last_generation = Counter()
    opened = iter(data["decisions"])
    active = {}
    high = 0
    traffic = 0
    previous = data["setupEnd"]
    for e in data["events"]:
        assert previous <= e["start"] <= e["end"] <= data["closeStart"]
        previous = e["end"]
        kind = e["kind"]
        opening = e["op"] in ("open", "together", "resume", "reclaim")
        closing = e["op"] in ("close", "return")
        if opening:
            for _ in range(2 if kind == "both" else 1):
                d = next(opened)
                assert d["kind"] not in active
                active[d["kind"]] = d
                same(e["balance"], d["balance"])
        b = e["balance"]
        high = max(high, b["bytes"])
        live = [w for w in launches if launches[w] <= e["end"] < exits[w]]
        if t["host"] == "node":
            same(len(live), b["live"])
        same((b["pending"], b["retiring"]), (0, 0))
        same(b["used"] + b["idle"], b["live"])
        assert 0 <= b["used"] <= maxw and b["bytes"] <= byte_cap
        if b["used"] == 0:
            same(b["bytes"], 0)
        actual_installs = defaultdict(list)
        reused = Counter()
        executed = defaultdict(list)
        for p in e["packets"]:
            w, slot, lease, gen = p["worker"], p["slot"], p["lease"], p["generation"]
            pk = "batch" if p["kind"] == "execution" else "world"
            d = active[pk]
            phase = p["phase"]
            assert 0 <= slot < min(16, data["context"]["logical"] - 1)
            assert 0 < p["used"] <= maxw and 0 < p["managed"] <= byte_cap
            high = max(high, p["managed"])
            if e["op"] not in ("reclaim", "return"):
                traffic += p["bytes"] + p["reply"]
            same(p["reply"], p["replyBytes"])
            assert p["bytes"] > 0 and p["reply"] > 0 and p["moved"] <= p["reply"]
            assert 0 < p["requestParts"] and 0 < p["replyParts"]
            assert e["start"] <= p["issued"] <= p["sent"] <= p["received"] <= e["end"]
            assert launches[w] <= p["issued"] <= p["received"] <= exits[w]
            if phase != "hello":
                assert p["start"] <= p["end"]
                for op, owner, x, y in p.get("compute", []):
                    assert p["start"] <= x <= y <= p["end"]
            lease_requests[lease].append(p["request"])
            identity = (w, lease, gen, pk)
            if phase == "hello":
                assert opening and slot not in slots
                same(gen, last_generation[slot] + 1, "lease generation")
                last_generation[slot] = gen
                if w in seen:
                    reused[pk] += 1
                    same(seen[w], (slot, pk))
                    same(data["lifetime"], "reuse")
                seen[w] = (slot, pk)
                slots[slot] = identity
            same(slots.get(slot), identity, "slot identity")
            if phase == "install":
                assert slot not in setup
                setup[slot] = identity
                actual_installs[pk].append(slot)
                if pk == "batch" and "after" in d:
                    dec = d["after"]
                    label = "terrain" if spec.get("grid") else "series"
                    expected = [
                        label + str(i) for i, j in enumerate(dec["placement"]) if dec["slots"][j] == slot
                    ]
                    same(p["ids"], expected, "install map")
            elif phase != "hello":
                same(setup[slot], identity)
            if phase == "release":
                assert closing
                del slots[slot], setup[slot]
            if e["op"] == "round" and phase in ("run", "advance", "prepare"):
                assert p["ids"] and len(p["ids"]) == p["count"]
                executed[pk].extend(p["ids"])
                if pk == "world":
                    mapping = {x[0]: x[2] for x in d["final"]["owners"]}
                    for name in p["ids"]:
                        same(mapping[name], slot, "world route")
                elif phase == "advance":
                    dec = d["after"]
                    for name in p["ids"]:
                        idx = int(name.removeprefix("terrain").removeprefix("series"))
                        same(dec["slots"][dec["placement"][idx]], slot, "batch route")
            TOTAL["requests"] += 1
        if opening:
            for k in [kind] if kind != "both" else list(active):
                d = active[k]
                expected = (
                    d["after"]["slots"] if "after" in d else list(range(d["initial"].get("workers", 0)))
                )
                same(sorted(actual_installs[k]), sorted(expected), "installed slots")
                if "after" in d:
                    same(d["after"]["reused"], reused[k], "reused worker identities")
                    same(d["after"]["launched"], len(expected) - reused[k], "new worker identities")
        if closing:
            d = active.pop(kind)
            same(b, d["released"])
        if e["op"] == "round":
            for k, d in active.items():
                actual = d.get("after", {}).get("actual", d["initial"].get("workers", 0))
                if k == "world":
                    same(e["commit"], 88 + e["seq"])
                    names = ["Village" + str(i + 1) for i in range(spec["villages"])]
                elif t["policy"].startswith("prepare"):
                    names = ["hills", "rock"]
                else:
                    label = "terrain" if spec.get("grid") else "series"
                    names = [label + str(i) for i in range(spec["owners"])]
                if k == "batch":
                    same(e["publication"], e["seq"])
                same(sorted(executed[k]), sorted(names) if actual else [], "rows")
        same(len(slots), b["used"])
        same(
            b["used"],
            sum(
                v.get("after", {}).get("actual", v["initial"].get("workers", 0)) for v in active.values()
            ),
        )
    same(high, life["high"])
    assert not slots and not active and not setup and next(opened, None) is None
    for requests in lease_requests.values():
        same(sorted(requests), list(range(1, len(requests) + 1)))
    same(set(launches), set(seen))
    for x in ["used", "retiring", "pending", "idle", "bytes", "live"]:
        same(data["final"][x], 0, "after shutdown")
    if "after" in data["decisions"][0]:
        same(sum(d["after"]["launched"] for d in data["decisions"]), len(launches))
        same(
            sum(d["after"]["reused"] for d in data["decisions"]),
            sum(last_generation.values()) - len(launches),
        )
    if t["policy"] == "F2" and t["id"] == "E3":
        same(len(launches), 2)
    if t["policy"] == "F2-fresh":
        same(len(launches), 32)
    TOTAL["workers"] += len(launches)
    return traffic


def arm_checks(data):
    context = data["context"]
    same(data["manifest"], sha(BASE / "manifest.json"))
    same(context["logical"], PLAN["environment"]["logical"])
    if "node" in context:
        same(context["node"], PLAN["environment"]["node"])
    else:
        same(data["chrome"], PLAN["environment"]["chrome"])
        assert context["visible"] and not context["isolated"] and not data["hidden"]
        same(data["spawned"], data["life"]["created"])
    origin = (data["trial"]["host"], context["origin"])
    assert origin not in ROOTS
    ROOTS.add(origin)
    s = data["trial"]["settings"]
    check_decisions(data)
    output_checks(data)
    traffic = port_checks(data)
    runs = [e for e in data["events"] if e["op"] == "round"]
    checkpoints = [e for e in data["events"] if e["op"] == "mid"]
    n = s.get("opens", 1)
    same(len(runs), s["rounds"] * n)
    same(
        [(e["loop"], e["seq"]) for e in runs], [(i, j + 1) for i in range(n) for j in range(s["rounds"])]
    )
    same(len(checkpoints), int("checkpoint" in s))
    first = runs[0]["end"]
    same(first, data["first"])
    measured = [e["end"] - e["start"] for e in runs]
    if checkpoints:
        pos = s["checkpoint"] - 1
        same(checkpoints[0]["seq"], s["checkpoint"])
        measured[pos] = checkpoints[0]["end"] - runs[pos]["start"]
    t = sum(measured)
    # Re-telescope the complete interval including non-call gaps.
    prev = data["start"]
    elapsed = 0
    for e in data["events"]:
        elapsed += e["start"] - prev
        elapsed += duration(e)
        prev = e["end"]
    elapsed += data["finish"] - prev - data["probeMs"]
    TOTAL["arms"] += 1
    TOTAL["rounds"] += len(measured)
    return dict(
        wall=elapsed,
        first=first - data["start"],
        work=t,
        rate=len(measured) * 1000 / elapsed,
        p95=cut(measured, 0.95),
        p99=cut(measured, 0.99),
        bytes=traffic,
        rounds=len(measured),
        created=data["life"]["created"],
        usedBytes=data["life"]["high"],
    )


def table(name):
    with (BASE / (name + ".tsv")).open() as f:
        return list(csv.DictReader(f, delimiter="\t"))


def verify_plan():
    same(PLAN["phase"], PHASE)
    previous = PLAN.get("target", {}).get("previous", "v03")
    for entry in PLAN["rows"]:
        same(entry["versions"], {"A": previous, "B": "v03" if PHASE == "A" else PHASE})
    for version, info in PLAN["builds"].items():
        bundle = json.loads((BASE / f"inputs-{version}.json").read_text())
        same(bundle["version"], version)
        for key in ("source", "archive", "compiled", "hosts"):
            same(bundle[key], info[key], key)
        for key, field in [("sources", "source"), ("dependencies", "compiled")]:
            packed = json.dumps(bundle[key], separators=(",", ":"), ensure_ascii=False)
            same(hashlib.sha256(packed.encode()).hexdigest(), info[field])
        same(sha(ROOT / f"preflight-{version}.json"), info["profile"])
    if PHASE == "B1":
        same(PLAN["previous"], 168)
        same(json.loads((BASE / "target.json").read_text()), PLAN["target"])
        same(sha(BASE / "inputs-v03.json"), sha(ROOT / "A/inputs-v03.json"))
        for k, name in [
            ("summary", "groups.tsv"),
            ("history", "adaptive.tsv"),
            ("record", "record.sha256"),
        ]:
            same(PLAN["target"]["evidence"][k], sha(ROOT / "A" / name))
        same(PLAN["builds"]["v03"]["source"], PLAN["builds"]["B1"]["source"])
        assert PLAN["target"]["created"] < PLAN["created"]["at"]


def check_trajectory(spec, samples, sessions, pair):
    # Reconstruct the per-open clocks from events, with no intermediate rounding.
    sums = [0, 0]
    diffs = []
    # E8 has one timeline, with a possible close and restore in the middle.
    for loop in range(spec["settings"].get("opens", 1)):
        for i, data in enumerate(samples):
            span = sum(
                duration(e)
                for e in data["events"]
                if e["loop"] == loop and e["op"] not in ("reclaim", "return")
            )
            sums[i] += span
            saved = sessions[spec["key"], "AB"[i], loop + 1]
            close(saved["span"], span)
            close(saved["cumulative"], sums[i])
        if "D" in (spec["A"], spec["B"]):
            diff = sums[1] - sums[0] if spec["B"] == "D" else sums[0] - sums[1]
            for side in "AB":
                close(sessions[spec["key"], side, loop + 1]["adaptiveMinusOther"], diff)
            diffs.append(diff)
    if spec["id"] in ("E3", "E4") and diffs:
        first = next((i for i, x in enumerate(diffs, 1) if x <= 0), "-")
        kept = max((i for i, x in enumerate(diffs, 1) if x > 0), default=0) + 1
        same(pair["firstCross"], str(first))
        same(pair["sustainedFrom"], str(kept) if kept <= len(diffs) else "-")
        same(int(pair["reversals"]), sum((a > 0) != (b > 0) for a, b in zip(diffs, diffs[1:])))
        close(pair["adaptiveDelta"], diffs[-1])


def check_impact(data, saved):
    events = data["events"]
    actions = [e for e in events if e["op"] == "round"]
    decisions = [d["after"] for d in data["decisions"]]
    first = next(i for i, d in enumerate(decisions) if d["reused"] == d["maximum"])
    same(int(saved["firstFullReuse"]), first + 1)
    price = learning_price([e for e in events if e["loop"] == first], "batch", "throughput")
    same(int(saved["warmCostUs"]), price)
    same(int(saved["resultingScoreUs"]), decisions[first]["scores"]["4"])
    for name, low, high in [("firstThreeMs", 0, 3), ("afterThreeMs", 3, 16), ("open14Ms", 13, 14)]:
        close(saved[name], math.fsum(duration(e) for e in events if low <= e["loop"] < high))
    slow = sorted(actions, key=duration, reverse=True)[:13]

    def local(e):
        return decisions[e["loop"]]["actual"] == 0

    same(int(saved["localRounds"]), sum(map(local, actions)))
    same(int(saved["localInSlowest13"]), sum(map(local, slow)))
    same(int(saved["open14InSlowest13"]), sum(e["loop"] == 13 for e in slow))
    same(
        int(saved["switches"]), sum(a["actual"] != b["actual"] for a, b in zip(decisions, decisions[1:]))
    )


def verify():
    verify_plan()
    manifest = PLAN["rows"]
    same(
        [dict((k, v) for k, v in r.items() if k not in ("key", "versions")) for r in manifest],
        list(arms()),
    )
    same(PLAN["planned"], 168 if PHASE == "A" else 8)
    if not PARTIAL:
        if PHASE == "B1":
            impact = {(r["key"], r["side"]): r for r in table("impact")}
            same(len(impact), 2 * len(manifest))
        lines = (BASE / "record.sha256").read_text().splitlines()
        same(
            [row.split("  ")[1] for row in lines],
            ["data/" + r["key"] + "-" + s + ".json.gz" for r in manifest for s in "AB"],
        )
        for line in lines:
            h, file = line.split("  ")
            same(sha(BASE / file), h, file)
        arm_table = {(r["key"], r["side"]): r for r in table("arms")}
        pair_table = {r["key"]: r for r in table("pairs")}
        sessions = {(r["key"], r["side"], int(r["n"])): r for r in table("sessions")}
        same(len(sessions), sum(2 * r["settings"].get("opens", 1) for r in manifest))
        group_table = {tuple(r[k] for k in ["host", "id", "input", "A", "B"]): r for r in table("groups")}
        same(len(arm_table), len(manifest) * 2)
        same(len(pair_table), len(manifest))
        same(len(group_table), len(manifest) // 4)
    grouped = defaultdict(list)
    resumed = set()
    for index, spec in enumerate(manifest, 1):
        key = spec["key"]
        same(key, PHASE + "-" + str(index).zfill(3))
        paths = [BASE / "data" / (key + "-" + side + ".json.gz") for side in "AB"]
        if PARTIAL and not all(f.exists() for f in paths):
            continue
        entry = json.loads((BASE / "ledger" / (key + ".json")).read_text())
        same(entry["number"], index + PLAN["previous"])
        same(entry["manifest"], sha(BASE / "manifest.json"))
        metrics = []
        samples = []
        for i, f in enumerate(paths):
            try:
                row = json.load(gzip.open(f))
                side = "AB"[i]
                same(
                    row["trial"], dict(spec, side=side, policy=spec[side], version=spec["versions"][side])
                )
                assert not row.get("error"), row.get("error")
                m = arm_checks(row)
                if spec["id"] == "E8":
                    world = row["audit"][0]["world"]
                    resumed.add((world["boundary"], world["observe"]))
                    TOTAL["restore_comparisons"] += 1
                if PHASE == "B1" and not PARTIAL:
                    check_impact(row, impact[key, side])
                metrics.append(m)
                samples.append(row)
                if not PARTIAL:
                    for field, value in m.items():
                        close(arm_table[(key, side)][field], value)
            except Exception:
                print("First difference:", f)
                raise
        earlier, later = samples if spec["order"] == "AB" else samples[::-1]
        assert earlier["after"]["at"] <= later["before"]["at"]
        for left, right in zip(earlier["audit"], later["audit"], strict=True):
            for kind in left:
                # Physical world snapshots legitimately partition their images by slot.
                for field, value in left[kind].items():
                    if kind == "world" and field in ("checkpoint", "boundary"):
                        continue
                    same(value, right[kind][field], (key, kind, field))
        a, b = metrics
        contrast = dict(
            a=a["wall"],
            b=b["wall"],
            delta=b["wall"] - a["wall"],
            speed=a["wall"] / b["wall"],
            p95ratio=b["p95"] / a["p95"],
            p95A=a["p95"],
            p95B=b["p95"],
            p99A=a["p99"],
            p99B=b["p99"],
        )
        group = tuple(spec[k] for k in ["host", "id", "input", "A", "B"])
        grouped[group].append(contrast)
        if not PARTIAL:
            check_trajectory(spec, samples, sessions, pair_table[key])
            for k, value in contrast.items():
                close(pair_table[key][k], value)
        TOTAL["pairs"] += 1
        BY_HOST[spec["host"]]["pairs"] += 1
    if not PARTIAL:
        same(len(list((BASE / "ledger").glob("*.json"))), len(manifest))
        same(len(list((BASE / "data").glob("*.gz"))), len(manifest) * 2)
        for tag, rows in grouped.items():
            same(len(rows), 4)

            def col(name):
                return [r[name] for r in rows]

            for label, field in [
                ("medA", "a"),
                ("medB", "b"),
                ("speed", "speed"),
                ("latency", "p95ratio"),
                ("delta", "delta"),
            ]:
                close(group_table[tag][label], statistics.median(col(field)))
            for label, value in [
                ("min", min(col("speed"))),
                ("max", max(col("speed"))),
                ("aggregate", sum(col("a")) / sum(col("b"))),
                ("faster", sum(d < 0 for d in col("delta"))),
                ("lowerP95", sum(d < 1 for d in col("p95ratio"))),
            ]:
                close(group_table[tag][label], value)
        same(TOTAL["pairs"], PLAN["planned"])
        if PHASE == "A":
            same(len(resumed), 1, "common world checkpoint and observation")
        assert PLAN["previous"] + TOTAL["pairs"] <= 184
    print(json.dumps({"phase": PHASE, "partial": PARTIAL, "hosts": BY_HOST, **TOTAL}, sort_keys=True))


if __name__ == "__main__":
    verify()
