"""Exercise the installed SB3 collector against one captured four-slot smoke schedule."""
import argparse
from base64 import b64decode
import json
from pathlib import Path
from queue import Queue
import random
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic
from types import SimpleNamespace as Row
from unittest.mock import patch

import numpy as np
from sb3_contrib import MaskablePPO
from stable_baselines3.common.vec_env import VecNormalize
import torch

from bundle import CONFIG
from instrument import instrument
from monitor import Controls, Interrupted, Journal, Monitor, pb
from task import SLOTS, Task, allocation
from vec import DraftVec

SCOPE = dict(runId="run", attemptId="attempt", trainerId="trainer", hostId="host")


def command(op, revision=0, command_id="cmd"):
    return pb.Request(command=pb.Command(run_id="run", attempt_id="attempt", trainer_id="trainer",
                                         expected_revision=revision, command_id=command_id, op=op))


class Fault(Exception):
    pass


class Tape:
    """No game or policy emulation. Substitute only the existing gRPC replies."""
    request = 0
    pending = False

    def __init__(self, batches, case, controls):
        self.batches = batches
        self.case = case
        self.controls = controls

    def next_batch(self):
        return [self.batches[self.request + 1][s] for s in SLOTS]

    def read(self):
        rows = self.next_batch()
        self.request += 1
        self.tokens = {r["slot"]: Row(**r["token"]) for r in rows}
        self.points = {r["slot"]: Row(**r["event"]["point"], at_us=r["event"]["point"]["atUs"])
                       for r in rows}
        return rows

    def reset(self, seeds):
        if self.request == 5:
            if self.case == "reset":
                raise Fault()
            if self.case == "pause-reset":
                self.controls.receive(command("pause"))
        if self.request == 20 and self.case == "pause-final":
            self.controls.receive(command("pause"))
        rows = self.read()
        assert seeds == {r["slot"]: r["event"]["seed"] for r in rows}

    def submit(self, actions):
        if self.case == "pause-step" and self.request == 1:
            self.controls.receive(command("pause"))
        assert actions == {r["slot"]: [r["event"]["action"]] for r in self.next_batch()}

    def receive(self):
        rows = self.read()
        return Row(request=self.request, rows=[
            Row(token=self.tokens[r["slot"]], point=self.points[r["slot"]],
                status="terminal" if r["event"]["round"] == 5 else "ready") for r in rows])

    def close(self):
        pass


def check(root, task, batches, case):
    folder = root / case
    folder.mkdir()
    observer = Monitor(folder, dict(SCOPE, timingOnly=True))
    if case != "baseline":
        observer.journal = Journal(observer.folder, SCOPE)
    ctl = observer.controls
    game = Tape(batches, case, ctl)
    vec = DraftVec(game, task, allocation(101000, 16))
    env = VecNormalize(vec, norm_obs=True, norm_reward=False)
    model = MaskablePPO("MlpPolicy", env, seed=71, **CONFIG)
    buffer = model.rollout_buffer
    actions = []
    raw_inputs = []
    calls = []
    actual = model.policy.forward

    def watch(obs, *, action_masks):
        result = actual(obs, action_masks=action_masks)
        raw_inputs.append(obs.numpy().copy())
        actions.append((action_masks.copy(), *(t.numpy().copy() for t in result)))
        return result

    def resume():
        with ctl.cv:
            if ctl.cv.wait_for(lambda: ctl.phase == "paused", timeout=5):
                calls.append((ctl.row, ctl.place, model._last_episode_starts.tolist()))
                ctl.receive(command("resume", 1, "resume"))

    worker = None
    if case.startswith("pause-"):
        worker = Thread(target=resume, daemon=True)
        worker.start()
    train = model.train
    first_step = model.policy.optimizer.step

    def optimize(*args, **kwargs):
        result = first_step(*args, **kwargs)
        if case == "optimizer":
            raise Fault()
        if case == "late-pause" and not ctl.pending:
            ctl.receive(command("pause"))
        return result

    def enter():
        if case == "before-train":
            raise Fault()
        return train()

    with (patch.object(model.policy, "forward", watch), patch.object(model, "train", enter),
          patch.object(model.policy.optimizer, "step", optimize)):
        if case == "add":
            buffer.add = lambda *a, **kw: (_ for _ in ()).throw(Fault())
        try:
            with instrument(model, env, vec, observer):
                model.learn(total_timesteps=64,
                            callback=(lambda *_: False) if case == "callback" else None)
        except Fault:
            assert case in ("optimizer", "before-train", "reset", "add")
        finally:
            if worker:
                worker.join(timeout=6)
            if observer.journal:
                observer.journal.finish()

    if worker:
        index = {"pause-step": 0, "pause-reset": 3, "pause-final": 15}[case]
        assert calls == [(index, "before-update" if index == 15 else "before-policy",
                          [index != 0] * 4)], calls
    if case == "late-pause":
        assert ctl.ledger["cmd"][1].receipt.status == "expired"
    n = observer.timing["buffered"]
    assert n == 4 * buffer.pos
    assert (len(vec.records), n) == {"callback": (4, 0), "add": (4, 0),
                                     "reset": (16, 12)}.get(case, (64, 64))
    success = case not in ("callback", "add", "reset", "optimizer", "before-train")
    assert ctl.update == int(success)
    if observer.journal:
        events = [json.loads(line) for line in observer.journal.path.read_bytes().splitlines()]
        assert [e["seq"] for e in events] == list(range(1, len(events)+1))
        by_kind = lambda name: [e for e in events if e["kind"] == name]
        assert len(by_kind("Selected")) == len(actions)
        assert len(by_kind("Buffered")) == buffer.pos
        assert len(by_kind("UpdateSucceeded")) == int(success)
        for i, selection in enumerate(by_kind("Selected")):
            assert selection["normRevision"] == i + 1
            assert selection["policyRevision"] == 0
            masks, choices, values, probabilities = actions[i]
            for j, sample in enumerate(selection["rows"]):
                assert sample["mask"] == masks[j].tolist()
                assert sample["action"] == choices[j] and sample["logProb"] == probabilities[j]
                assert sample["value"] == values[j, 0]
                assert b64decode(sample["input"]) == raw_inputs[i][j].astype("<f4").tobytes()
                if i < buffer.pos:
                    edge = by_kind("Buffered")[i]["rows"][j]
                    assert sample["token"] == edge["previous"]
                    assert edge["token"]["decision"] == sample["token"]["decision"] + 1
        if success:
            close = by_kind("RolloutClosed")[0]
            assert close["normRevision"] == 17 and len(close["keys"]) == 64
            change = by_kind("UpdateSucceeded")[0]
            assert change["policyRevision"] == 1 and change["durationMs"] > 0
            assert change["metrics"]["train/n_updates"] == 2
            for key, value in change["metrics"].items():
                assert float(model.logger.name_to_value[key]) == value
        if case in ("before-train", "optimizer"):
            assert events[-1]["kind"] == "UpdateFailed"
    time = observer.timing
    assert time["collectionNs"] == sum(r["elapsedNs"] - r["resetNs"] for r in time["rows"])
    print(case, "environment", len(vec.records), "buffered", n, "updates", ctl.update)
    return (vec.records, [v.numpy().tobytes() for v in model.policy.state_dict().values()],
            torch.get_rng_state().numpy().tobytes(), np.random.get_state()[1].tobytes(),
            random.getstate(), len(actions))


def control_tests():
    ctl = Controls(SCOPE)
    ctl.outbox = Queue(maxsize=16)
    ctl.receive(command("pause"))
    ctl.receive(command("pause"))
    ctl.receive(command("stop"))
    assert [ctl.outbox.get_nowait().receipt.status for _ in range(3)] == ["accepted", "accepted", "failed"]
    worker = Thread(target=ctl.boundary, args=("before-policy",), daemon=True)
    worker.start()
    with ctl.cv:
        assert ctl.cv.wait_for(lambda: ctl.phase == "paused", timeout=1)
        ctl.receive(command("pause"))
        assert ctl.ledger["cmd"][1].receipt.status == "applied"
        ctl.receive(command("resume", 1, "next"))
    worker.join(timeout=1)
    assert ctl.revision == 2 and not worker.is_alive()
    ctl.receive(command("stop", 2, "stop"))
    try:
        ctl.boundary("before-update")
        raise AssertionError("expected interruption")
    except Interrupted:
        assert ctl.phase == "stopping"
    ctl = Controls(SCOPE)
    ctl.receive(command("pause"))
    ctl.lost = monotonic() - 31
    try:
        ctl.boundary("before-policy")
        raise AssertionError("lost controller")
    except Interrupted:
        assert ctl.phase == "stopping"


def receipt_loss():
    """Lose the applied receipt on one stream, query it on the next without reapplying."""
    ctl = Controls(SCOPE)
    ctl.outbox = Queue(maxsize=16)
    pause = command("pause")
    ctl.receive(pause)
    assert ctl.outbox.get_nowait().receipt.status == "accepted"
    ctl.disconnect()
    worker = Thread(target=ctl.boundary, args=("before-update",), daemon=True)
    worker.start()
    with ctl.cv:
        assert ctl.cv.wait_for(lambda: ctl.phase == "paused", timeout=1)
        assert ctl.outbox is None and ctl.lost is not None
        ctl.outbox = Queue(maxsize=16)
        ctl.lost = None
        ctl.receive(pb.Request(query="missing"))
        assert ctl.outbox.get_nowait().receipt.status == "unknown"
        ctl.receive(pb.Request(query="cmd"))
        receipt = ctl.outbox.get_nowait().receipt
        assert receipt.status == "applied" and receipt.state.revision == 1
        assert receipt.state.phase == "paused" and receipt.state.safe_point == "before-update"
        ctl.receive(pause)
        assert ctl.outbox.get_nowait().receipt == receipt
        ctl.receive(command("resume", 1, "resume"))
    worker.join(timeout=1)
    assert not worker.is_alive() and ctl.phase == "running"
    assert [x["op"] for x in ctl.applied] == ["pause", "resume"]
    assert ctl.revision == 2
    ctl.receive(pb.Request(query="cmd"))
    assert ctl.outbox.get_nowait().receipt.status == "accepted"
    assert ctl.outbox.get_nowait().receipt.status == "applied"
    assert ctl.outbox.get_nowait().state.phase == "running"
    assert ctl.outbox.get_nowait().receipt == receipt
    print("lost pause receipt recovered by query; one pause and one resume")


def gap_tests(folder):
    journal = Journal(folder, SCOPE)
    with journal.cv:  # block the writer to create deterministic backpressure
        for i in range(131):
            journal.emit("Selected", i=i)
        assert journal.max_events == 128
    journal.finish()
    assert journal.gaps == [[129, 131]] and journal.done
    other = folder / "overflow"
    other.mkdir()
    journal = Journal(other, SCOPE)
    with journal.cv:
        journal.emit("Selected", data="a"*65536)
        for _ in range(40):
            journal.emit("Selected", data="a"*64000)
        assert journal.max_bytes <= 2*1024*1024
    journal.finish()
    assert journal.gaps == [[1, 1], [34, 41]]
    # A failed sidecar writer must not cancel the training thread.
    broken = Journal(folder / "missing", SCOPE)
    broken.emit("Selected")
    broken.finish()
    assert broken.gaps == [[1, 1]]


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("run without -O")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path, help="existing smoke output folder (read only)")
    root = parser.parse_args().root
    task = Task(root / "spec")
    torch.set_num_threads(1)
    batches = {}
    for line in (root / "run" / "records.ndjson").read_bytes().splitlines():
        row = json.loads(line)
        batches.setdefault(row["request"], {})[row["slot"]] = row
    control_tests()
    receipt_loss()
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        gap_tests(folder)
        reference = check(folder, task, batches, "baseline")
        for case in ("complete", "pause-step", "pause-reset", "pause-final", "late-pause"):
            assert check(folder, task, batches, case) == reference
        for case in ("callback", "add", "reset", "before-train", "optimizer"):
            check(folder, task, batches, case)
    print("P3/P5: original policy calls, weights, RNG, receipts, overflow, faults and timing checked")
