"""Read saved rows through the installed collector. No RPC, model load, prediction or optimization."""
from importlib.metadata import version
import json
from pathlib import Path
import sys
from types import SimpleNamespace as Row
from unittest.mock import Mock

import numpy as np
from sb3_contrib import MaskablePPO
from sb3_contrib.common.maskable.buffers import MaskableRolloutBuffer
from stable_baselines3.common.vec_env import VecNormalize
import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "examples/spellimals/learning/python"))
from task import SLOTS, Task
from vec import DraftVec

if not __debug__ or len(sys.argv) != 2:
    raise SystemExit("Use python -B collector.probe.py RUN_DIRECTORY with assertions enabled")

root = Path(sys.argv[1])
task = Task(root / "spec")
run = root / "run"
report = json.loads((run / "train.json").read_bytes())
records = json.loads((run / "transitions.json").read_bytes())
batches = {}
for line in (run / "records.ndjson").read_bytes().splitlines():
    r = json.loads(line)
    assert r["session"] == report["session"] and not r.get("recoveryOf")
    group = batches.setdefault(r["request"], {})
    assert r["slot"] not in group
    group[r["slot"]] = r

assert sorted(batches) == list(range(1, 22)) and len(records) == 64
print("sb3-contrib", version("sb3-contrib"), "stable-baselines3", version("stable-baselines3"))


class Injected(Exception):
    pass


class Tape:
    """Stand in for the game using the original four rows of each batch."""

    request = 0
    pending = False

    def next_batch(self):
        return [batches[self.request + 1][s] for s in SLOTS]

    def read(self):
        rows = self.next_batch()
        self.request += 1
        self.points = {}
        for r in rows:
            p = r["event"]["point"].copy()
            p["at_us"] = p.pop("atUs")
            self.points[r["slot"]] = Row(**p)
        return rows

    def reset(self, seeds):
        if self.request == 5 and self.fail_reset:
            raise Injected("reset")
        rows = self.read()
        assert seeds == {r["slot"]: r["event"]["seed"] for r in rows}

    def submit(self, actions):
        assert actions == {r["slot"]: [r["event"]["action"]] for r in self.next_batch()}

    def receive(self):
        rows = self.read()
        return Row(request=self.request, rows=[
            Row(token=Row(**r["token"]), point=self.points[r["slot"]],
                status="terminal" if r["event"]["round"] == 5 else "ready")
            for r in rows
        ])

    def close(self):
        pass


def check(case, expected):
    tape = Tape()
    tape.fail_reset = case == "reset"
    vec = DraftVec(tape, task, report["schedule"])
    env = VecNormalize(vec, norm_obs=True, norm_reward=False)
    buffer = MaskableRolloutBuffer(16, env.observation_space, env.action_space, device="cpu", n_envs=4)
    events = []

    def recorded_actions(obs, action_masks):
        selected = [r["event"]["action"] for r in tape.next_batch()]
        assert action_masks[np.arange(4), selected].all()
        # Synthetic values/log probabilities are never interpreted as measurements.
        return torch.tensor(selected), torch.zeros(4), torch.zeros(4)

    def train_boundary():
        events.append("train called")
        if case == "train":
            raise Injected("train")
        events.append("stub returned")

    callbacks = Mock()
    callbacks.on_step.return_value = case != "callback"
    callbacks.on_rollout_end.side_effect = lambda: events.append("collected")
    policy = Mock(side_effect=recorded_actions)
    policy.predict_values.return_value = torch.zeros(4)
    # Delegate only flow control and buffer handling to the installed library.
    control = Row(env=env, device="cpu", policy=policy, rollout_buffer=buffer,
                  n_steps=16, num_timesteps=0, action_space=env.action_space,
                  _last_obs=env.reset(), _last_episode_starts=np.ones(4, dtype=bool),
                  _setup_learn=lambda *args: (64, callbacks),
                  _update_info_buffer=Mock(), _update_current_progress_remaining=Mock(),
                  train=train_boundary)
    control.collect_rollouts = MaskablePPO.collect_rollouts.__get__(control)
    try:
        MaskablePPO.learn(control, 64, log_interval=None)
    except Injected as exc:
        assert str(exc) == case
    finally:
        env.close()
    assert vec.records == records[:len(vec.records)]
    counts = (len(vec.records), control.num_timesteps, 4 * buffer.pos)
    assert (counts, events) == expected
    print(case, "DraftVec / timesteps / buffered", counts, events)
    if case == "complete":
        stats = json.loads((run / "after/normalization.json").read_bytes())
        np.testing.assert_allclose(env.obs_rms.mean, stats["mean"], rtol=0, atol=1e-12)
        np.testing.assert_allclose(env.obs_rms.var, stats["variance"], rtol=0, atol=1e-12)
        assert env.obs_rms.count == stats["count"]
        print("replayed normalization count", env.obs_rms.count)
        first = np.asarray(batches[1]["A"]["event"]["point"]["observation"], dtype=np.float32)
        delta = np.abs(buffer.observations[0, 0] - env.normalize_obs(first))
        print("first A, replay vs final stats", int((delta > 1e-6).sum()), "of", delta.size)


check("callback", ((4, 4, 0), []))
check("reset", ((16, 12, 12), []))
check("train", ((64, 64, 64), ["collected", "train called"]))
check("complete", ((64, 64, 64), ["collected", "train called", "stub returned"]))
