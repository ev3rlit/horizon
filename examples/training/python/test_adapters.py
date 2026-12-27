"""Run against the live arena. Deliberately use independent request validation."""

import argparse
import json

import grpc
import numpy as np
from gymnasium.utils.env_checker import check_env
from sb3_contrib.common.maskable.utils import get_action_masks

from adapters import ArenaEnv, ArenaVec, flags, joint
from client import MAX_BYTES, SPACE, TIMEOUT, Session, pb, rule
from evaluate import duels


def idle(obs, allowed):
    return 0


def check_fixture(endpoint):
    # B alone ends after one turn. Its final observation and score must not
    # be overwritten while A and C continue in the same session.
    with Session(endpoint, ["A", "B", "C"]) as game:
        jobs = [(71, "idle", "idle"), (71, "idle", "rule"), (71, "idle", "idle")]
        policies = {"idle": idle, "rule": rule}
        matches = duels(game, jobs, policies, [])
        assert [m["slot"] for m in matches] == ["A", "B", "C"]
        assert [m["reason"] for m in matches] == ["limit", "defeat", "limit"]
        assert [len(m["trace"]) for m in matches] == [10, 1, 10]
        assert {m["trace"][0]["request"] for m in matches} == {2}
        assert matches[0]["trace"] == matches[2]["trace"]
        assert game.wire.stats["StepBatch"] == 10
        assert game.points["B"].observation[0] == 0
        game.reopen()
        single = duels(game, jobs[1:2], policies, [])
        assert len(single) == 1 and single[0]["session"] != matches[0]["session"]
        assert single[0]["slot"] == "A" and single[0]["reason"] == "limit"
    env = ArenaVec(endpoint, 3, opponents=[idle, rule, idle])
    try:
        env.seed(71)
        initial = env.reset()
        env.step_async(np.array([0, 0, 0]))
        reset, rewards, dones, infos = env.step_wait()
        assert dones.tolist() == [False, True, False]
        terminal = infos[1]["terminal_observation"]
        assert terminal[0] == 0 and initial[1, 0] == reset[1, 0] == 1
        assert rewards[1] < -1 and not infos[1]["TimeLimit.truncated"]
        assert [t.episode for t in env.game.tokens.values()] == [1, 2, 1]
        assert [t.decision for t in env.game.tokens.values()] == [1, 0, 1]
        assert env.game.wire.stats["ResetBatch"] == 2 and env.game.wire.stats["StepBatch"] == 1
        env.step(np.zeros(3, dtype=int))
        assert terminal[0] == 0 and not np.shares_memory(reset, terminal)
    finally:
        env.close()
    with Session(endpoint, ["B"]) as game:
        game.reset({"B": 71})
        draw = game.step({"B": [1, 1]}).rows[0]
        assert draw.point.reason == "draw" and flags(draw.point.reason) == (True, False)


def check_protocol(endpoint):
    with Session(endpoint, ["A", "B", "C"]) as game:
        wrong = pb.Open(space=SPACE, slots=["A"], max_bytes=MAX_BYTES)
        wrong.space.seats[0].actions.reverse()
        try:
            game.stub.OpenSession(wrong, timeout=TIMEOUT)
        except grpc.RpcError as exc:
            assert exc.details() == "training.spec"
        else:
            raise AssertionError("permuted actions accepted")
        game.reset(dict.fromkeys(game.slots, 71))
        rows = [pb.StepRow(token=t, actions=[0, 0]) for t in game.tokens.values()]
        rows[0].actions.pop()
        bad = game.stub.StepBatch(pb.Step(session=game.session, request=2, rows=rows), timeout=TIMEOUT)
        assert bad.status == "rejected" and bad.code == "training.shape"
        rows[0].actions.append(0)
        game.request = 2
        game.step({"A": [0, 0], "B": [1, 0], "C": [0, 0]})
        # A cooldown blocks the second attack, but the other two rows commit.
        assert not game.points["B"].mask[1]
        for i in (1, 4, 25):
            actions, info = joint(game.points["B"], i, idle, True)
            assert actions == [i - 1, 0] and info["attempt"] == i and "substitution" in info
        for i in (-1, 27, 1.5, False):
            try:
                joint(game.points["B"], i, idle, True)
            except ValueError:
                continue
            raise AssertionError(f"invalid attempt {i} accepted")
        rows = [pb.StepRow(token=t, actions=[0, 0]) for t in game.tokens.values()]
        rows[1].actions[0] = 1
        mixed = game.stub.StepBatch(pb.Step(session=game.session, request=4, rows=rows), timeout=TIMEOUT)
        assert [r.token.decision for r in mixed.rows] == [2, 1, 2]
        assert mixed.rows[1].code == "training.action" and not mixed.rows[1].HasField("point")
        rows[1].actions[0] = 0
        retry = game.stub.StepBatch(pb.Step(session=game.session, request=5, rows=rows), timeout=TIMEOUT)
        assert [r.code for r in retry.rows] == ["training.stale", "", "training.stale"]
        assert retry.rows[1].token.decision == 2


def check_normal(endpoint):
    check_protocol(endpoint)
    with ArenaEnv(endpoint, allow_attempts=True) as gym:
        check_env(gym, skip_render_check=True)
        obs, _ = gym.reset(seed=71)
        assert np.array_equal(obs, gym.reset(seed=71)[0])
    env = ArenaVec(endpoint, 3, opponents=[idle] * 3)
    try:
        env.reset()
        assert get_action_masks(env).shape == (3, 27)
        for _ in range(10):
            _, _, dones, infos = env.step(np.zeros(3, dtype=int))
        assert dones.all() and all(i["TimeLimit.truncated"] for i in infos)
        assert all(i["reason"] == "limit" and i["at_us"] == 1_000_000 for i in infos)
        env.step_async(np.zeros(3, dtype=int))
        env.reset()
        assert all(t.decision == 0 for t in env.game.tokens.values())
    finally:
        env.close()


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("enable Python assertions")
    parser = argparse.ArgumentParser()
    parser.add_argument("endpoint")
    parser.add_argument("--fixture", action="store_true")
    args = parser.parse_args()
    (check_fixture if args.fixture else check_normal)(args.endpoint)
    print(json.dumps({"adapters": "ok", "fixture": args.fixture}))
