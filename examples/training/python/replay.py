"""Exercise real gRPC before loading any learner or tensor library."""

import argparse
import json
import math
from pathlib import Path

import grpc

from client import ACTIONS, DIRECTIONS, TIMEOUT, Session


def encode(self, enemies, hits):
    visible = []
    for enemy in enemies:
        if not enemy["visible"]:
            continue
        dx, dy = enemy["x"] - self["x"], enemy["y"] - self["y"]
        d2 = dx ** 2 + dy ** 2
        if d2 <= 100:
            visible.append((d2, enemy["id"], dx, dy, enemy["hp"]))
    result = [self["hp"] / 100, self["energy"] / 100]
    for _, _, x, y, hp in sorted(visible)[:4]:
        result.extend((x / 10, y / 10, hp / 100))
    result.extend([0] * (14 - len(result)))
    result.append(min(10, max(0, hits)) / 10)
    return result + [int(i < len(visible)) for i in range(4)]


def check_vectors(path):
    data = json.loads(path.read_text())
    counts = set()
    for case in data["vectors"]:
        encoded = encode(case["self"], case["enemies"], case["hits"])
        counts.add(sum(encoded[-4:]))
        for expected, observed in zip(encoded, case["observation"], strict=True):
            assert math.isclose(expected, observed, abs_tol=1e-7), (expected, observed)
    assert {0, 2, 4} <= counts
    for name, action in zip(ACTIONS, data["actions"], strict=True):
        direction, skill = name.split(".")
        x, y = DIRECTIONS[direction]
        length = math.hypot(x, y) or 1
        assert math.isclose(x / length, action["x"], abs_tol=1e-7)
        assert math.isclose(y / length, action["y"], abs_tol=1e-7)
        assert skill == action["skill"]
    allowed = [True, False, True] * 9
    assert sum(allowed) == 18 and sum(not x for x in allowed) == 9
    assert all(allowed[i] == (not name.endswith("attack")) for i, name in enumerate(ACTIONS))


def points(batch):
    return [dict(observation=list(p.observation), mask=list(p.mask), reward=p.reward,
                 ticks=p.ticks, atUs=p.at_us, reason=p.reason)
            for p in (r.point for r in batch.rows)]


def replay(endpoint, fixture, drop):
    with Session(endpoint, ["A"]) as game:
        game.reset({"A": 71})
        one = points(game.step({"A": [0, 0]}))
    with Session(endpoint, ["A", "B", "C"]) as game:
        game.request = 40
        game.reset(dict.fromkeys(game.slots, 71))
        game.submit({"A": [0, 0], "B": [0, 1], "C": [0, 0]})
        request = game.pending[0]
        channel = game.wire.channel
        batch = game.receive()
        recovered = game.wire.stats["GetResult"] > 0
        assert batch.request == 42 and (recovered or not drop)
        assert game.wire.stats["OpenSession"] == game.wire.stats["StepBatch"] == 1
        assert request.session == batch.session == game.session
        if recovered:
            assert channel is not game.wire.channel and game.wire.stats["reconnects"] == 1
        # Deliberate idempotency probes after recovery. Neither may step twice.
        assert game.stub.StepBatch(request, timeout=TIMEOUT) == batch
        request.rows[1].actions[1] = 0
        try:
            game.stub.StepBatch(request, timeout=TIMEOUT)
        except grpc.RpcError as exc:
            assert exc.code() == grpc.StatusCode.ALREADY_EXISTS
        else:
            raise AssertionError("conflicting body accepted")
        three = points(batch)
        assert one[0] == three[0] == three[2]
        reset = None
        if fixture:
            assert [r.status for r in batch.rows] == ["ready", "terminal", "ready"]
            assert three[1]["reason"] == "defeat" and three[1]["observation"][0] == 0
            reset = points(game.reset({"B": 71}))[0]
            assert reset["observation"][0] == 1
            assert [t.decision for t in game.tokens.values()] == [1, 0, 1]
            assert [t.episode for t in game.tokens.values()] == [1, 2, 1]
        return dict(one=one, three=three, reset=reset, recovered=recovered)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("enable Python assertions")
    parser = argparse.ArgumentParser()
    parser.add_argument("endpoint")
    parser.add_argument("--vectors", type=Path)
    parser.add_argument("--fixture", action="store_true")
    parser.add_argument("--drop", action="store_true")
    args = parser.parse_args()
    if args.vectors:
        check_vectors(args.vectors)
    print(json.dumps(replay(args.endpoint, args.fixture, args.drop)))
