"""Run a bounded PPO experiment, then verify both snapshots in a fresh process."""
import argparse
from contextlib import nullcontext
import json
import math
from pathlib import Path
from time import perf_counter_ns
import subprocess
import sys

import torch
from sb3_contrib import MaskablePPO
from stable_baselines3.common.vec_env import VecNormalize

from bundle import CONFIG, save
from task import HERE, SLOTS, Task, allocation, write_json
from transport import host, session
from vec import DraftVec


def train(endpoint, task, out, probes, seed, mode, monitor=None):
    episodes = 16 if mode == "smoke" else 512
    schedule = allocation(101000 if mode == "smoke" else 100000, episodes)
    with session(endpoint, task) as game:
        if monitor:
            monitor.opened(game.session)
        vec = DraftVec(game, task, schedule)
        env = VecNormalize(vec, norm_obs=True, norm_reward=False)
        model = MaskablePPO("MlpPolicy", env, seed=seed, **CONFIG)
        start = perf_counter_ns()
        before = save(out / "before", task, model, env, probes, schedule, mode, seed)
        weights = model.policy.action_net.weight.detach().clone()
        if monitor:
            from instrument import instrument
            monitor.timing["saveNs"] += perf_counter_ns() - start
            hooks = instrument(model, env, vec, monitor)
        else:
            hooks = nullcontext()
        with hooks:
            model.learn(total_timesteps=episodes * 4, use_masking=True)
        delta = (model.policy.action_net.weight.detach() - weights).abs().max().item()
        count = float(env.obs_rms.count)
        if (not 0 < delta < math.inf or len(vec.records) != episodes * 4
                or model.num_timesteps != episodes * 4 or vec.tail != set(SLOTS)
                or any(done != episodes // 4 for done in vec.completed.values())
                or not math.isclose(count, episodes * 4 + 4 + .0001)):
            raise RuntimeError("rollout, normalization or weight update mismatch")
        start = perf_counter_ns()
        after = save(out / "after", task, model, env, probes, schedule, mode, seed)
        if monitor:
            monitor.timing["saveNs"] += perf_counter_ns() - start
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
    parser.add_argument("--monitor-fd", type=int, help="inherited private runner configuration")
    args = parser.parse_args()
    torch.set_num_threads(1)
    task = Task(args.spec)
    probes = json.loads(args.probes.read_bytes())
    if len(probes) != 64:
        raise ValueError("expected 16 journeys of four probes")
    observer = None
    if args.monitor_fd is not None:
        if args.endpoint or args.full:
            parser.error("editor supports private smoke runs only")
        from monitor import Monitor, Interrupted, atomic, read_config
        config = read_config(args.monitor_fd, task)
    args.out.mkdir(parents=True)
    if args.monitor_fd is not None:
        observer = Monitor(args.out.parent, config)
    try:
        with (nullcontext(args.endpoint) if args.endpoint else
              host(task, args.out / "records.ndjson", monitor=observer)) as endpoint:
            report = train(endpoint, task, args.out, probes, args.full or 71,
                           "full" if args.full else "smoke", observer)
        # Reload only after all host resources have been released.
        start = perf_counter_ns()
        raw = subprocess.check_output([sys.executable, str(HERE / "policy.py"), "--spec",
                                       str(args.spec), "--verify", str(args.out)], text=True)
        report["reload"] = json.loads(raw)
        if observer:
            observer.timing["reloadNs"] = perf_counter_ns() - start
            observer.emit("BundleVerified", before=report["before"], after=report["after"])
        write_json(args.out / "train.json", report)
        print(json.dumps(report))
    except Exception as error:
        if observer:
            if isinstance(error, Interrupted):
                rows = (args.out / "records.ndjson").read_text().splitlines()
                unused = [row["token"] for line in rows if (row := json.loads(line))["token"]["decision"]]
                atomic(args.out.parent, "interrupted.json", dict(
                    id=config["runId"], attemptId=config["attemptId"], reason=str(error),
                    lastSuccessfulUpdate=observer.controls.update, buffered=observer.timing["buffered"],
                    unused=unused))
                raise SystemExit(75) from None
            observer.controls.complete("failed")
        raise
    finally:
        if observer:
            observer.finish()
