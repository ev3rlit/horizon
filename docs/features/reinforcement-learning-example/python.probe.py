"""01 analysis only. Run at the repo root with the arena client and generated stubs on PYTHONPATH."""

import json
import subprocess
import sys
from concurrent.futures import Future
from copy import copy, deepcopy
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import grpc
from sb3_contrib import MaskablePPO
from stable_baselines3.common.vec_env import VecNormalize

from adapters import ArenaVec
from client import ACTIONS, MAX_BYTES, TIMEOUT, EnvironmentStub, Session, pb, view
from train import FrozenPolicy, snapshot


# These two labels identify a negotiation probe, not the proposed observation vector.
space = pb.Space(protocol=1, task="spellimals-draft-v1", fields=["round", "partySize"],
                 seats=[pb.Seat(name="dawn", actions=[f"a{i}" for i in range(42)])])


def recorded(endpoint):
    # A generated stub can read the control sample, independent of the arena client.
    with grpc.insecure_channel(endpoint) as channel:
        stub = EnvironmentStub(channel)
        opened = stub.OpenSession(pb.Open(space=space, slots=["A"], max_bytes=MAX_BYTES), timeout=TIMEOUT)
        sid = opened.session
        try:
            assert opened.space == space
            reset = pb.ResetRow(token=opened.tokens[0], seed=47341)
            initial = stub.ResetBatch(pb.Reset(session=sid, request=1, rows=[reset]), timeout=TIMEOUT).rows[0]
            assert list(initial.point.observation) == [1, 3] and len(initial.point.mask) == 42
            assert [i for i, ok in enumerate(initial.point.mask) if ok] == [0, 8, 9, 10, 15, 16, 17]
            for request, action in [(2, 1), (3, 8)]:
                step = pb.StepRow(token=initial.token, actions=[action])
                row = stub.StepBatch(pb.Step(session=sid, request=request, rows=[step]), timeout=TIMEOUT).rows[0]
                if action == 1:
                    assert row.code == "training.action" and row.token == initial.token
                else:
                    p = row.point
                    assert row.token.decision == 1 and list(p.observation) == [2, 3]
                    assert (p.reason, p.reward, p.ticks, p.at_us) == ("decision", -0.1, 1413, 23550000)
                    assert stub.GetResult(pb.Query(session=sid, request=3), timeout=TIMEOUT).rows[0] == row
            print("Recorded gRPC: 1 rejected; 8 returned decision 1, 1413 ticks, -0.1")
        finally:
            closed = stub.CloseSession(pb.Close(session=sid), timeout=TIMEOUT)
            assert closed.released


def wire(endpoint):
    with Session(endpoint, ["A"]) as game:
        with TestCase().assertRaises(grpc.RpcError) as error:
            game.stub.OpenSession(pb.Open(space=space, slots=["A"], max_bytes=MAX_BYTES),
                                  timeout=TIMEOUT)
        assert error.exception.code() == grpc.StatusCode.INVALID_ARGUMENT
        assert error.exception.details() == "training.spec"

        initial = game.reset({"A": 47341}).rows[0].point
        assert (len(initial.observation), len(initial.mask)) == (38, 54)
        assert (ACTIONS[8], ACTIONS[0]) == ("ne.dash", "idle.wait")
        game.submit({"A": [8, 0]})
        request, _, start = game.pending
        tokens, points = game.tokens.copy(), game.points.copy()
        reply = game.receive()  # The server drops request 2's response after commit.
        row = reply.rows[0]
        assert (row.token.decision, row.point.ticks, row.point.at_us) == (1, 12, 100000)
        assert game.wire.stats["StepBatch"] == game.wire.stats["GetResult"] == 1

        # Change one field in a copy, then run the unmodified Python validator offline.
        for field in ("mask", "ticks"):
            changed = deepcopy(reply)
            point = changed.rows[0].point
            if field == "mask":
                del point.mask[42:]
            else:
                point.ticks = 1413
            replay, future = copy(game), Future()
            future.set_result(changed)
            replay.tokens, replay.points = tokens.copy(), points.copy()
            replay.pending = (request, future, start)
            with TestCase().assertRaisesRegex(RuntimeError, "invalid transition for A request 2"):
                replay.receive()
            assert replay.tokens == tokens and replay.points == points

        with TestCase().assertRaisesRegex(RuntimeError, "invalid batch 3 training.shape"):
            game.step({"A": [8]})
        assert game.tokens["A"].decision == 1
        print("OpenSession: training.spec; arena [8,0]: ne.dash + idle.wait, recovered once;"
              " [8]: training.shape; offline mask=42 and ticks=1413: rejected separately")


def untrained(endpoint):
    vec = ArenaVec(endpoint, 4)
    try:
        env = VecNormalize(vec, norm_reward=False)
        model = MaskablePPO("MlpPolicy", env, seed=71, device="cpu", n_steps=16, batch_size=16)
        obs = env.reset()
        assert vec.episode_seeds == [71, 72, 73, 74]
        views = [view(vec.game.points[s], "blue") for s in vec.game.slots]
        masks = [mask for _, mask in views]
        actions, _ = model.predict(obs, action_masks=masks, deterministic=True)
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "untrained"
            snapshot(path, model, env)
            assert FrozenPolicy(path).batch(views) == actions.tolist()
            metadata = path.with_suffix(".json")
            changed = json.loads(metadata.read_text())
            changed["space"]["task"] = "spellimals-draft-v1"
            metadata.write_text(json.dumps(changed))
            with TestCase().assertRaisesRegex(ValueError, "policy and arena space"):
                FrozenPolicy(path)
        assert model.num_timesteps == 0 and vec.game.wire.stats["StepBatch"] == 0
        print("ArenaVec seeds:", vec.episode_seeds, "reload matched in-process, task mismatch rejected,"
              " no training or StepBatch")
    finally:
        vec.close()


if __name__ == "__main__":
    if sys.argv[1:2] == ["--recorded"]:
        recorded(sys.argv[2])
        sys.exit(0)
    command = ["node", "--import", "tsx", "examples/training/server.mjs",
               "--capacity", "4", "--workers", "2", "--drop", "2"]
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True) as server:
        try:
            address = server.stdout.readline().strip()
            if not address:
                raise RuntimeError("arena loopback server did not start")
            wire(address)
            untrained(address)
        finally:
            server.terminate()
            output, _ = server.communicate(timeout=TIMEOUT)
    stats = json.loads(output)
    assert stats["transitions"] == 1 and stats["free"] == 4
    assert stats["worlds"] == stats["workers"] == stats["borrowed"] == 0
    print("Host closed:", stats)
