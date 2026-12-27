"""Real gRPC witness for four complete journeys and dropped responses."""
import argparse
from copy import copy
import json
from pathlib import Path
import tempfile
from unittest import TestCase
from unittest.mock import Mock

import grpc

from task import SLOTS, Task
from transport import Session, host, pb, session, valid_point

SEEDS = dict(A=47341, B=102, C=110000, D=110001)
CHOICES = dict(A=[8, 2, 0, 1], B=[14, 0, 14, 0])
CHECK = TestCase()


def rejected(call, request, code):
    with CHECK.assertRaises(grpc.RpcError) as error:
        call(request, timeout=15)
    CHECK.assertEqual(error.exception.details(), code)


def delivery_faults(game, request, batch, initial):
    CHECK.assertEqual(game.stub.StepBatch(request, timeout=15), batch)
    for field in ("order", "action"):
        altered = pb.Step.FromString(request.SerializeToString())
        if field == "order":
            altered.rows.reverse()
        else:
            altered.rows[0].actions[0] ^= 1
        rejected(game.stub.StepBatch, altered, "training.conflict")

    # Corrupt the return path without sending another mutation. The client must
    # fence malformed batches before exposing any row to the policy.
    for fault in ("reversed", "duplicate", "missing", "bad-clock", "partial"):
        response = pb.Batch.FromString(batch.SerializeToString())
        rows = response.rows
        if fault == "reversed":
            rows.reverse()
        elif fault == "duplicate":
            rows[-1].CopyFrom(rows[0])
        elif fault == "missing":
            del rows[-1]
        elif fault == "bad-clock":
            rows[-1].point.at_us += 1
        else:
            rows[0].status = "unknown"
        future = Mock()
        future.result.return_value = response
        # Keep the session's true state untouched.
        probe = copy(game)
        probe.tokens = dict(game.tokens)
        probe.points = dict(initial)
        probe.pending = (request, future, 0)
        if fault == "reversed":
            CHECK.assertEqual(probe.receive(), batch)
        else:
            with CHECK.assertRaises(RuntimeError):
                probe.receive()
            with CHECK.assertRaises(ValueError):
                probe.submit({"A": [0]})
            CHECK.assertEqual(probe.tokens, game.tokens)
            CHECK.assertEqual(probe.points, initial)


def run(task, file, workers):
    flags = ["--drop", "2"] if workers else ["--serial"]
    with host(task, file, *flags) as address:
        wrong = pb.Space(**task.space)
        wrong.fields.reverse()
        with CHECK.assertRaises(grpc.RpcError) as error:
            Session(address, SLOTS, space=wrong, validate_point=valid_point)
        CHECK.assertEqual(error.exception.details(), "training.spec")
        with session(address, task) as game:
            game.reset(SEEDS)
            points = {(s, 0): game.points[s] for s in SLOTS}
            initial = dict(game.points)
            for i in range(4):
                order = "DBAC" if workers else "ABCD"
                game.submit({s: [CHOICES[s][i] if s in CHOICES else
                                 list(game.points[s].mask).index(True)] for s in order})
                req = game.pending[0]
                batch = game.receive()
                points.update({(s, i + 1): game.points[s] for s in SLOTS})
                if i == 0 and workers:
                    CHECK.assertEqual(game.wire.stats["GetResult"], 1)
                    CHECK.assertEqual(game.wire.stats["StepBatch"], 1)
                    CHECK.assertEqual(game.points["A"].ticks, 1413)
                    delivery_faults(game, req, batch, initial)
                    old = req.rows[0]
                    earliest = req
            CHECK.assertEqual(game.points["B"].ticks, 636)
            CHECK.assertEqual(game.points["B"].observation[7], 1)
            if workers:
                # Old generation, then request eviction. Neither causes another step.
                for request in range(6, 20):
                    stale = pb.Step(session=game.session, request=request, rows=[old])
                    response = game.stub.StepBatch(stale, timeout=15)
                    CHECK.assertEqual(response.rows[0].code, "training.stale")
                rejected(game.stub.GetResult, pb.Query(session=game.session, request=2),
                         "training.expired")
                rejected(game.stub.StepBatch, earliest, "training.expired")
    rows = [json.loads(line) for line in file.read_text().splitlines()]
    CHECK.assertEqual(len(rows), 20)
    for row in rows:
        point = points[row["slot"], row["token"]["decision"]]
        CHECK.assertEqual(row["event"]["point"], dict(
            observation=list(point.observation), mask=list(point.mask), reason=point.reason,
            ticks=point.ticks, atUs=point.at_us, reward=point.reward))
    if workers:
        threads = {r["threadId"] for r in rows}
        CHECK.assertEqual(len(threads), 2)
        CHECK.assertGreater(min(threads), 0)
    return {(r["slot"], r["token"]["decision"]): r["event"] for r in rows}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--spec", required=True, type=Path)
    args = parser.parse_args()
    task = Task(args.spec)
    with tempfile.TemporaryDirectory() as tmp:
        stale = copy(task)
        stale.spec_id = "0" * 64
        empty = Path(tmp) / "stale.ndjson"
        with CHECK.assertRaisesRegex(ValueError, "game fingerprint"):
            with host(stale, empty):
                CHECK.fail("admitted an incompatible host")
        CHECK.assertEqual(empty.read_bytes(), b"")
        serial = run(task, Path(tmp) / "serial.ndjson", False)
        workers = run(task, Path(tmp) / "workers.ndjson", True)
        CHECK.assertEqual(len(serial), 20)
        CHECK.assertEqual(serial.keys(), workers.keys())
        for key in serial:
            CHECK.assertEqual(serial[key], workers[key], f"first mismatch {key}")
        print("serial = 2 workers / DBAC, 4 resets + 16 decisions, drop + replay OK")
