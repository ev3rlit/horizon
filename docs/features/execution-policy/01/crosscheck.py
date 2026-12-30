"""Replay the 01 raw receipts independently of the engine and the JS model."""

import gzip
import json
import math
import sys
from collections import Counter
from itertools import combinations
from pathlib import Path


# Policies by side, number of independently opened sessions, rounds per session.
CASES = {
    "E2": (("S", "D"), 1, 120),
    "E3": (("F2", "D"), 16, 16),
    "E4": (("D", "T"), 36, 20),
    "E5": (("R", "B"), 1, 120),
    "E6": (("F2", "D"), 1, 100),
}


def p95(values):
    return sorted(values)[len(values) - len(values) // 20 - 1]


class Replay:
    """An independent history per arm. A probe is scheduled after eight holds."""

    def __init__(self):
        self.costs = {}
        self.last = {}
        self.winner = self.challenger = None
        self.holds = 0

    def choose(self, policy, maximum, free):
        if policy == "S":
            return 0, "serial"
        if policy in ("F2", "R", "B"):
            return 2, "fixed"
        if free < 2:
            return 0, "insufficient"
        if free < maximum:
            return free, "contended"
        for width in [maximum, 0] + [n for n in (2, 4, 8) if n < maximum]:
            if width not in self.costs:
                return width, "sample"
        if self.holds < 8:
            return self.winner, "hold"
        others = set(self.costs) - {self.winner}
        return min(others, key=lambda n: (self.last[n], n)), "probe"

    def learn(self, index, width, reason, score):
        if score is None or reason not in ("sample", "probe", "hold"):
            return
        old = self.costs.get(width, score)
        self.costs[width] = (3 * old + score + 2) // 4
        self.last[width] = index
        best = min(self.costs, key=lambda n: (self.costs[n], n))
        previous = self.winner
        if reason == "sample":
            self.winner = best
        elif self.costs[best] >= self.costs[previous]:
            self.challenger = None
        elif self.challenger == best:
            self.winner, self.challenger = best, None
        else:
            self.challenger = best
        self.holds = self.holds + 1 if reason == "hold" and previous == self.winner else 0


def placement(case, index, policy, width):
    if not width:
        return []
    if case in ("E3", "E6"):
        weights = [1] * 4
    elif case == "E5" or 12 <= index < 24:
        weights = [9, 1, 7, 1, 5, 1]
    else:
        weights = [4] * 6
    if policy == "R":
        return [i % width for i in range(len(weights))]
    loads = [0] * width
    result = [None] * len(weights)
    for i in sorted(range(len(weights)), key=lambda i: -weights[i]):
        slot = loads.index(min(loads))
        loads[slot] += weights[i]
        result[i] = slot
    return result


def replay(case, index, policy, capacity, history, session, durations):
    world = {"E2": 17, "E6": 12}.get(case, 0)
    execution = {"E3": 4, "E4": 6, "E5": 6, "E6": 4}.get(case, 0)
    free = capacity
    slots = {}
    installed = {}
    decisions = iter(session["decisions"])
    for domain, count in enumerate((world, execution)):
        if not count:
            continue
        decision = next(decisions)
        limit = min(capacity, count)
        available = min(free, limit)
        width, reason = history.choose(policy, limit, available)
        assert (decision["maximum"], decision["available"]) == (limit, available)
        assert (decision["width"], decision["reason"]) == (width, reason), decision
        assert width <= available
        layout = placement(case, index, policy, width) if domain else []
        assert decision["placement"] == layout
        offset = capacity - free
        assert decision["used"] == offset and decision["retiring"] == 0
        for slot in range(offset, offset + width):
            slots[slot] = domain
        prefix = "terrain" if case in ("E3", "E6") else "series"
        for owner, worker in enumerate(layout):
            installed.setdefault((offset + worker, worker), []).append(prefix + str(owner))
        free -= width
    assert next(decisions, None) is None
    actual = {(row["slot"], row["local"]): row["ids"] for row in session["installs"]}
    assert actual == installed and len(actual) == len(session["installs"])
    assert session["live"]["alive"] == session["live"]["used"] == len(slots)
    for ledger in ("before", "after"):
        assert all(session[ledger][k] == 0 for k in ("alive", "bytes", "used", "retiring", "pending"))
    if case == "E6":
        assert session["remainder"]["used"] == len(installed)
        assert len(session["joint"]) == len(session["rounds"])
        for pair, elapsed in zip(session["joint"], session["rounds"]):
            assert len(pair) == 2 and all(0 <= t <= elapsed for t in pair)
    score = None
    if policy in ("D", "T") and case != "E6":
        # Mirror the JS left-to-right float addition before nearest-us rounding.
        elapsed = 0.0
        for duration in durations:
            elapsed += duration
        x = p95(session["rounds"]) if policy == "T" else elapsed / len(session["rounds"])
        score = math.floor(x + 0.5) or None
        history.learn(index, width, reason, score)
    assert score == session["score"], (score, session["score"])
    snapshot = session["history"]
    assert {int(k): v for k, v in snapshot.get("scores", {}).items()} == history.costs
    assert snapshot.get("winner") == history.winner and snapshot.get("held", 0) == history.holds
    assert snapshot.get("challenger") == history.challenger
    expected_rows = {slot: len(ids) for (slot, _), ids in installed.items()}
    return slots, expected_rows, world


def packets(session, durations, allocation, seen, byte_limit, stats):
    slots, expected_rows, world = allocation
    assert len(session["trace"]) == len(durations)
    for index, (duration, trace) in enumerate(zip(durations, session["trace"])):
        work = []
        if "managed" in trace:
            assert 0 <= trace["managed"] <= byte_limit
        for packet in trace["packets"]:
            (kind, slot, generation, lease, request, phase, rows, sent, received, moved,
             issued, posted, start, end, arrived, done, service) = packet
            assert slots[slot] == kind and min(lease, generation, request) >= 1
            assert 0 <= issued <= posted <= arrived <= done <= duration + 0.01
            assert math.isfinite(start) and math.isfinite(end) and start <= end
            assert rows >= 0 and service >= 0 and 0 <= moved <= received
            bound = {"install": 16, "checkpoint": 32, "attach": 32}.get(phase, 8) << 20
            assert min(sent, received) > 0 and max(sent, received) <= bound
            assert request > seen.get(lease, 0)
            seen[lease] = request
            stats["packets"] += 1
            stats["bytes"] += sent + received
            if phase in ("run", "advance") and rows:
                work.append((slot, start, end, rows))
        if not 1 <= index <= len(session["rounds"]):
            continue
        # Work, not a reservation or a handshake, proves actual use of each slot.
        actual = Counter()
        for slot, _, _, rows in work:
            actual[slot] += rows
        assert set(actual) == set(slots)
        assert {s: n for s, n in actual.items() if slots[s]} == expected_rows
        if 0 in slots.values():
            assert sum(n for s, n in actual.items() if not slots[s]) == world
        stats["overlap"] += any(
            a[0] != b[0] and max(a[1], b[1]) < min(a[2], b[2])
            for a, b in combinations(work, 2)
        )


def arm(path, host, case, side, policy, count, size):
    with gzip.open(path, "rt", encoding="utf-8") as file:
        raw = json.load(file)
    assert [raw[k] for k in ("host", "id", "side", "policy")] == [host, case, side, policy]
    cap = min(16 if case == "E2" else 4, max(raw["logical"] - 1, 0))
    assert raw["capacity"] == cap and len(raw["sessions"]) == count
    assert all(raw["final"][k] == 0 for k in ("used", "retiring", "pending", "bytes", "alive"))
    history, stats, seen = Replay(), Counter(), {}
    spans = [raw["setup"], raw["shutdown"]]
    rounds, digests = [], []
    byte_limit = (128 if host == "web" else 256) << 20
    for i, session in enumerate(raw["sessions"]):
        assert len(session["rounds"]) == size and session["digest"]
        durations = [session["open"], *session["rounds"], session["save"], session["close"]]
        try:
            allocation = replay(case, i, policy, cap, history, session, durations)
            packets(session, durations, allocation, seen, byte_limit, stats)
        except (AssertionError, KeyError, StopIteration) as error:
            raise ValueError(f"{path} session {i + 1}") from error
        digests.append(session["digest"])
        rounds.extend(session["rounds"])
        spans.extend(durations)
    assert all(math.isfinite(t) and t >= 0 for t in spans)
    return (math.fsum(spans), math.fsum(rounds), p95(rounds)), stats, digests


def ratio(a, b):
    return f"{a/b:.6f}" if b else "NA"


def main(root):
    if not __debug__:
        raise RuntimeError("Run without -O to enable receipt verification")
    print("host case policy totalA_us totalB_us activeA_us activeB_us p95A_us p95B_us "
          "total_A/B active_A/B p95_B/A packetsA packetsB bytesA bytesB overlapA overlapB")
    for host in ("node", "web"):
        for case, (pair, count, size) in CASES.items():
            (a, left, x), (b, right, y) = [
                arm(root / host / f"{case}-{side}.json.gz", host, case, side, policy, count, size)
                for side, policy in zip("AB", pair)
            ]
            assert x == y, (host, case, "different session digests")
            times = (f"{t:.3f}" for ab in zip(a, b) for t in ab)
            counters = (s[k] for k in ("packets", "bytes", "overlap") for s in (left, right))
            print(host, case, "/".join(pair), *times, ratio(a[0], b[0]), ratio(a[1], b[1]),
                  ratio(b[2], a[2]), *counters)


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent / "data")
