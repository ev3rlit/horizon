"""P3 acceptance checks using actual locally trained checkpoints."""
import argparse
from copy import deepcopy
import json
from pathlib import Path
import shutil
import tempfile
from unittest import TestCase
from unittest.mock import patch

import grpc
import numpy as np
import torch

from bundle import FrozenPolicy, seal
from evaluate import evaluate
from policy import pb, rpc, serve
from task import SLOTS, TASK, Task, allocation
from transport import host, session
from vec import DraftVec

CHECK = TestCase()


def invalid_bundles(folder, task, tmp):
    # Alter a copy and recompute the hash list for semantic failures. A checksum
    # mismatch alone must not be why invalid variance, version or shape fails.
    def altered(file, edit, reseal=True):
        dest = tmp / str(len(list(tmp.iterdir())))
        shutil.copytree(folder, dest)
        path = dest / file
        data = json.loads(path.read_bytes())
        edit(data)
        path.write_text(json.dumps(data, separators=(",", ":")))
        if reseal:
            seal(dest)
        return dest

    with patch("bundle.MaskablePPO.load", side_effect=AssertionError("early model load")):
        for filename, edit in (
            ("space.json", lambda s: s["fields"].reverse()),
            ("space.json", lambda s: s["seats"][0]["actions"].reverse()),
            ("spec.json", lambda s: s.update(task="bad")),
            ("spec.json", lambda s: s["weights"].pop()),
            ("spec.json", lambda s: s.update(mask="true=forbidden")),
            ("spec.json", lambda s: s.update(transform=2)),
        ):
            bad = altered(filename, edit)
            with CHECK.assertRaises(ValueError):
                Task(bad)
            with CHECK.assertRaises(ValueError):
                FrozenPolicy(bad, task)
        for edit in (
            lambda s: s["mean"].pop(), lambda s: s["variance"].pop(),
            lambda s: s["mean"].__setitem__(0, float("nan")),
            lambda s: s["variance"].__setitem__(0, -1),
            lambda s: s.update(count=0), lambda s: s.update(clip=11),
            lambda s: s.update(epsilon=float("inf")),
        ):
            with CHECK.assertRaisesRegex(ValueError, "normalization"):
                FrozenPolicy(altered("normalization.json", edit), task)
        bad = tmp / "corrupt"
        shutil.copytree(folder, bad)
        with (bad / "model.zip").open("ab") as stream:
            stream.write(b"!")
        with CHECK.assertRaisesRegex(ValueError, "digest"):
            FrozenPolicy(bad, task)


def recommendations(policy):
    server, endpoint = serve(policy, 0)
    try:
        with grpc.insecure_channel(endpoint) as channel:
            call = rpc.RecommenderStub(channel).Recommend
            inputs = json.loads((policy.folder / "probes.json").read_bytes())["inputs"]
            mask = [True] + [False] * (policy.task.actions - 1)
            args = dict(task=TASK, bundle_id=policy.identity, spec_sha256=policy.task.spec_id,
                        request_id="rq-0", observation=inputs[0]["observation"], mask=mask)

            def recommend(**updates):
                return call(pb.RecommendationRequest(**{**args, **updates}), timeout=2)

            answer = recommend()
            CHECK.assertTrue(answer.HasField("action"))
            CHECK.assertEqual(answer.action, 0)
            CHECK.assertEqual(answer.request_id, "rq-0")
            CHECK.assertEqual(answer.bundle_id, policy.identity)
            for update in (dict(task="wrong"), dict(bundle_id="wrong"), dict(spec_sha256="wrong")):
                with CHECK.assertRaises(grpc.RpcError) as err:
                    recommend(**update)
                CHECK.assertEqual(err.exception.code(), grpc.StatusCode.FAILED_PRECONDITION)
            for update in (dict(request_id=""), dict(observation=[]), dict(mask=[]),
                           dict(mask=[False] * len(mask)),
                           dict(observation=[float("nan")] * policy.task.width)):
                with CHECK.assertRaises(grpc.RpcError) as err:
                    recommend(**update)
                CHECK.assertEqual(err.exception.code(), grpc.StatusCode.INVALID_ARGUMENT)
            CHECK.assertEqual(answer, recommend())
    finally:
        server.stop(0).wait()


def reject_masked(task, tmp):
    with host(task, tmp / "mask.ndjson") as address, session(address, task) as game:
        env = DraftVec(game, task, allocation(101000, 16))
        env.seed(999)
        env.reset()
        CHECK.assertEqual([info["seed"] for info in env.reset_infos], list(range(101000, 101004)))
        actions = np.array([list(game.points[s].mask).index(True) for s in SLOTS])
        actions[-1] = list(game.points["D"].mask).index(False)
        with CHECK.assertRaisesRegex(ValueError, "forbidden action"):
            env.step_async(actions)
        CHECK.assertEqual(game.request, 1)
        CHECK.assertEqual(game.wire.stats["StepBatch"], 0)


def verify_training(run):
    stats = json.loads((run / "train.json").read_bytes())
    CHECK.assertEqual(stats["reload"], dict(before=64, after=64))
    CHECK.assertEqual(stats["observations"], 68)
    CHECK.assertEqual(stats["wire"]["ResetBatch"], 5)
    CHECK.assertEqual(stats["wire"]["StepBatch"], 16)
    CHECK.assertGreater(stats["maxActionWeightChange"], 0)
    CHECK.assertEqual(stats["substitutions"], 0)
    rows = [json.loads(line) for line in (run / "records.ndjson").read_text().splitlines()]
    CHECK.assertEqual(len(rows), 84)
    CHECK.assertEqual(len({x["threadId"] for x in rows}), 2)
    for s in SLOTS:
        trace = [x for x in rows if x["slot"] == s]
        CHECK.assertEqual(len(trace), 21)
        for i in range(4):
            episode = trace[i * 5 : i * 5 + 5]
            CHECK.assertEqual([x["token"]["decision"] for x in episode], list(range(5)))
            for j, row in enumerate(episode):
                CHECK.assertEqual(row["event"]["seed"], stats["schedule"][s][i])
                CHECK.assertFalse(row["event"]["tailReset"])
                if j:
                    CHECK.assertTrue(episode[j - 1]["event"]["point"]["mask"][row["event"]["action"]])
        CHECK.assertEqual(trace[-1]["token"]["generation"], 5)
        CHECK.assertTrue(trace[-1]["event"]["tailReset"])
        CHECK.assertEqual(trace[-1]["event"]["point"], trace[0]["event"]["point"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--spec", type=Path, required=True)
    parser.add_argument("--run", type=Path, required=True)
    args = parser.parse_args()
    torch.set_num_threads(1)
    task = Task(args.spec)
    folder = args.run / "after"
    verify_training(args.run)
    with tempfile.TemporaryDirectory() as tmp:
        reject_masked(task, Path(tmp))
        invalid_bundles(folder, task, Path(tmp))
    policy = FrozenPolicy(folder, task)
    weights = {k: v.clone() for k, v in policy.model.policy.state_dict().items()}
    original = deepcopy((policy.mean, policy.scale))
    with patch("evaluate.host", side_effect=AssertionError("unexpected host startup")):
        with CHECK.assertRaisesRegex(ValueError, "independently trained"):
            evaluate(policy, None, final=True)
    recommendations(policy)
    CHECK.assertEqual(policy.verify(), 64)
    for k, v in policy.model.policy.state_dict().items():
        CHECK.assertTrue(torch.equal(v, weights[k]))
    np.testing.assert_array_equal(original, (policy.mean, policy.scale))
    CHECK.assertEqual(policy.model.num_timesteps, 64)
    print("64 steps, terminal snapshots, 4 tail resets, forbidden action, integrity and Recommend OK")
