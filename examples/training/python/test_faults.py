"""Exercise request cuts on a real channel, then check the Gym and SB3 views."""

import json
import math
import sys
from contextlib import contextmanager
from unittest.mock import patch

import grpc

import client
from client import ACTIONS, TIMEOUT, Session, pb, view


@contextmanager
def rejects(status, details):
    try:
        yield
    except grpc.RpcError as exc:
        assert (exc.code(), exc.details()) == (status, details), exc
    else:
        raise AssertionError(f"expected {details}")


def check_fault(endpoint, cut, width):
    slots = [f"{cut}{i}" for i in range(width)]
    try:
        with Session(endpoint, slots) as game:
            game.request = 40
            game.reset(dict.fromkeys(slots, 71))
            initial = game.points.copy()
            # Set only the mutation deadline. Recovery keeps its own full budget.
            with patch.object(client, "TIMEOUT", 1 if cut == "deadline" else TIMEOUT):
                game.submit(dict.fromkeys(slots, [1, 0]))
            request, future, _ = game.pending
            key = pb.Query(session=game.session, request=42)
            if cut == "lost":
                game.receive()
                raise AssertionError("lost session returned a training batch")

            old = game.stub.GetResult(pb.Query(session=game.session, request=41), timeout=TIMEOUT)
            assert old.status == "completed"
            if cut == "deadline":
                assert future.code() == grpc.StatusCode.DEADLINE_EXCEEDED
                batch = game.receive()
                assert game.wire.stats["reconnects"] == game.wire.stats["StepBatch"] == 1
                assert game.wire.stats["GetResult"] == 2
                assert not game.pending
            else:
                assert future.cancel() and future.cancelled()
                assert game.points == initial
                if cut == "before":
                    with rejects(grpc.StatusCode.NOT_FOUND, "training.missing"):
                        game.stub.GetResult(key, timeout=TIMEOUT)
                    game.release()
                    with rejects(grpc.StatusCode.NOT_FOUND, "training.session"):
                        game.stub.GetResult(key, timeout=TIMEOUT)
                    return
                batch = game.stub.GetResult(key, timeout=TIMEOUT)
            assert batch.status == "completed" and batch.request == 42
            assert [row.token.slot for row in batch.rows] == slots
            for row in batch.rows:
                assert row.status == "ready" and row.token.decision == 1
                assert row.point.ticks == 12 and row.point.at_us == 100000
                assert math.isclose(row.point.reward, .119)
            # These retransmissions are protocol checks only. No second submission
            # to the learner or movement of the game cursor is permitted.
            assert game.stub.StepBatch(request, timeout=TIMEOUT) == batch
            request.rows[-1].actions[0] = 0
            with rejects(grpc.StatusCode.ALREADY_EXISTS, "training.conflict"):
                game.stub.StepBatch(request, timeout=TIMEOUT)
            assert game.stub.GetResult(key, timeout=TIMEOUT) == batch
            # Only a recovered response has reached Session.receive().
            assert all(t.decision == int(cut == "deadline") for t in game.tokens.values())
    except grpc.RpcError as exc:
        if cut != "lost":
            raise
        assert (exc.code(), exc.details()) == (grpc.StatusCode.NOT_FOUND, "training.session")
        if hasattr(exc, "add_note"):
            assert "arena cleanup failed: session already lost" in exc.__notes__
        assert game.points == initial and all(t.decision == 0 for t in game.tokens.values())
        assert game.wire.stats["StepBatch"] == game.wire.stats["GetResult"] == 1
        assert not game.pending and not game.session


def check_close(endpoint):
    # Without an active exception, a failed release must remain visible.
    try:
        with Session(endpoint, ["gone"]) as game:
            assert game.stub.CloseSession(pb.Close(session=game.session), timeout=TIMEOUT).released
    except RuntimeError as exc:
        assert str(exc) == "session already lost"
    else:
        raise AssertionError("lost session closed without error")


def check_space(data):
    # Hidden origin excluded, visible origin first, then a before z at equal
    # distance, then the fourth closest. The fifth visible row is discarded.
    expected = [.71, .56, 0, 0, .44, 0, .1, .44, .1, 0, .44, .3, .4, .44, 1, 1, 1, 1, 1]
    for a, b in zip(expected, data["vectors"][-1]["observation"], strict=True):
        assert math.isclose(a, b, abs_tol=1e-7)
    axes = [(0, 0), (1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)]
    for i, action in enumerate(data["actions"]):
        x, y = axes[i // 3]
        scale = math.hypot(x, y) or 1
        assert action["skill"] == ("wait", "attack", "dash")[i % 3]
        assert math.isclose(action["x"], x / scale) and math.isclose(action["y"], y / scale)
    assert len(data["actions"]) == len(ACTIONS) == 27


def idle(*_):
    return 0


def check_masks(endpoint):
    from adapters import joint

    with Session(endpoint, ["check"]) as game:
        game.reset({"check": 71})
        p = game.step({"check": [1, 0]}).rows[0].point
        mask = view(p, "blue")[1]
        assert mask == [True, False, True] * 9
        for index, allowed in enumerate(mask):
            choices, info = joint(p, index, idle, True)
            assert info["attempt"] == index
            assert choices == [index if allowed else index - 1, 0]
            if allowed:
                assert joint(p, index, idle, False) == (choices, info)
                assert "substitution" not in info
                continue
            assert info["substitution"] == "unavailable-skill"
            try:
                joint(p, index, idle, False)
            except ValueError as exc:
                assert str(exc) == "masked action"
            else:
                raise AssertionError("strict policy accepted a masked action")
            game.request += 1
            row = pb.StepRow(token=game.tokens["check"], actions=[index, 1])
            result = game.stub.StepBatch(pb.Step(session=game.session, request=game.request,
                                                rows=[row]), timeout=TIMEOUT).rows[0]
            assert result.code == "training.action" and not result.HasField("point")
            assert result.token == row.token
        done = game.step({"check": [0, 0]}).rows[0]
        assert done.token.decision == 2 and done.point.at_us == 200000
        assert done.point.observation[0] == 1 and math.isclose(done.point.reward, -.001)
        return dict(allowed=sum(mask), rejected=mask.count(False))


def check_limits(endpoint):
    import numpy as np
    from adapters import ArenaEnv, ArenaVec

    with ArenaEnv(endpoint, opponent=idle) as env:
        for seed, reason in [(71, "limit"), (72, "victory")]:
            env.reset(seed=seed)
            for decision in range(1, 601):
                _, reward, terminated, truncated, info = env.step(0)
                assert info["at_us"] == decision * 100000
                if decision < 600:
                    assert not (terminated or truncated)
            assert info["reason"] == reason
            assert (terminated, truncated) == (seed == 72, seed == 71)
            assert math.isclose(reward, 1.999 if terminated else -.001)

    env = ArenaVec(endpoint, 3, opponents=[idle] * 3)
    try:
        env.seed(71)
        env.reset()
        actions = np.zeros(3, dtype=int)
        for decision in range(1, 601):
            obs, rewards, dones, infos = env.step(actions)
            assert all(done == (decision == 600) for done in dones)
        assert [i["reason"] for i in infos] == ["limit", "victory", "defeat"]
        assert [i["TimeLimit.truncated"] for i in infos] == [True, False, False]
        assert all(i["at_us"] == 60000000 for i in infos)
        np.testing.assert_allclose(rewards, [-.001, 1.999, -2.001])
        final = infos[2]["terminal_observation"]
        assert final[0] == 0 and obs[2, 0] == 1 and not np.shares_memory(final, obs)
        env.step(actions)
        assert final[0] == 0
    finally:
        env.close()


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("enable Python assertions")
    address = sys.argv[1]
    with open(sys.argv[2], encoding="utf8") as vectors:
        check_space(json.load(vectors))
    for size in (1, 64):
        for fault in ("before", "after", "deadline", "lost"):
            check_fault(address, fault, size)
    check_close(address)
    summary = dict(actions=len(ACTIONS))
    if "--wire" not in sys.argv:
        summary.update(check_masks(address))
        check_limits(address)
    print(json.dumps(summary))
