"""Run a bounded PPO experiment, then verify both snapshots in a fresh process."""
import argparse
from contextlib import nullcontext
import json
import math
from pathlib import Path
import subprocess
import sys

import torch
from sb3_contrib import MaskablePPO
from stable_baselines3.common.vec_env import VecNormalize

from bundle import CONFIG, save
from task import HERE, SLOTS, Task, allocation, write_json
from transport import host, session
from vec import DraftVec


def train(endpoint, task, out, probes, seed, mode):
    episodes = 16 if mode == "smoke" else 512
    schedule = allocation(101000 if mode == "smoke" else 100000, episodes)
    with session(endpoint, task) as game:
        vec = DraftVec(game, task, schedule)
        env = VecNormalize(vec, norm_obs=True, norm_reward=False)
        model = MaskablePPO("MlpPolicy", env, seed=seed, **CONFIG)
        before = save(out / "before", task, model, env, probes, schedule, mode, seed)
        weights = model.policy.action_net.weight.detach().clone()
        model.learn(total_timesteps=episodes * 4, use_masking=True)
        delta = (model.policy.action_net.weight.detach() - weights).abs().max().item()
        count = float(env.obs_rms.count)
        if (not 0 < delta < math.inf or len(vec.records) != episodes * 4
                or model.num_timesteps != episodes * 4 or vec.tail != set(SLOTS)
                or any(done != episodes // 4 for done in vec.completed.values())
                or not math.isclose(count, episodes * 4 + 4 + .0001)):
            raise RuntimeError("rollout, normalization or weight update mismatch")
        after = save(out / "after", task, model, env, probes, schedule, mode, seed)
        write_json(out / "transitions.json", vec.records)
        return dict(modelSeed=seed, episodes=episodes, schedule=schedule, mode=mode,
                    transitions=model.num_timesteps, observations=round(count),
                    session=game.session, tailReset=sorted(vec.tail), substitutions=0,
                    maxActionWeightChange=delta, before=before, after=after, wire=game.wire.stats)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spec", type=Path, required=True)
    parser.add_argument("--probes", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--endpoint", help="reuse a running 127.0.0.1:PORT host")
    parser.add_argument("--full", type=int, choices=[71, 72, 73],
                        help="05 only: full 512-journey training for this model seed")
    args = parser.parse_args()
    torch.set_num_threads(1)
    task = Task(args.spec)
    probes = json.loads(args.probes.read_bytes())
    if len(probes) != 64:
        raise ValueError("expected 16 journeys of four probes")
    args.out.mkdir(parents=True)
    with (nullcontext(args.endpoint) if args.endpoint else
          host(task, args.out / "records.ndjson")) as endpoint:
        report = train(endpoint, task, args.out, probes, args.full or 71,
                       "full" if args.full else "smoke")
    # Reload only after all host resources have been released.
    raw = subprocess.check_output([sys.executable, str(HERE / "policy.py"), "--spec",
                                   str(args.spec), "--verify", str(args.out)], text=True)
    report["reload"] = json.loads(raw)
    write_json(args.out / "train.json", report)
    print(json.dumps(report))
