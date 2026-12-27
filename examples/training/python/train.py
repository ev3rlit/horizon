"""Train on real arena transitions and save both sides of a policy update."""

import argparse
import hashlib
import json
import platform
import time
from importlib.metadata import version
from pathlib import Path

import numpy as np
import torch
from sb3_contrib import MaskablePPO
from stable_baselines3.common.vec_env import VecNormalize

from adapters import ArenaVec
from client import ACTIONS, FIELDS, SPACE

SPEC = dict(format=1, task=SPACE.task, protocol=SPACE.protocol, fields=FIELDS,
            actions=ACTIONS, allowed=True, encoding="arena-v1-f32")


def digest(path):
    return hashlib.sha256(path.with_suffix(".zip").read_bytes()).hexdigest()


def snapshot(path, model, env):
    model.save(path)
    stats = env.obs_rms
    data = dict(space=SPEC, sha256=digest(path), steps=model.num_timesteps,
                mean=stats.mean.tolist(), variance=stats.var.tolist(),
                count=float(stats.count), clip=float(env.clip_obs), epsilon=float(env.epsilon))
    path.with_suffix(".json").write_text(json.dumps(data, indent=2, allow_nan=False) + "\n")
    return data["sha256"]


class FrozenPolicy:
    """Load a trusted local checkpoint and keep its own normalization fixed."""

    def __init__(self, path):
        meta = json.loads(path.with_suffix(".json").read_text())
        if meta["space"] != SPEC or meta["sha256"] != digest(path):
            raise ValueError("policy and arena space or checkpoint do not match")
        self.mean = np.array(meta["mean"])
        var = np.array(meta["variance"])
        self.clip = meta["clip"]
        if (self.mean.shape != (len(FIELDS),) or var.shape != self.mean.shape
                or not np.isfinite(self.mean).all() or not np.isfinite(var).all()
                or (var < 0).any() or not 0 < meta["epsilon"] <= 1 or not 0 < self.clip <= 100):
            raise ValueError("invalid normalization")
        self.scale = np.sqrt(var + meta["epsilon"])
        self.model = MaskablePPO.load(path, device="cpu")

    def batch(self, views):
        obs, masks = zip(*views)
        normalized = np.clip((np.asarray(obs) - self.mean) / self.scale, -self.clip, self.clip)
        actions, _ = self.model.predict(normalized.astype(np.float32),
                                        action_masks=np.asarray(masks, dtype=bool), deterministic=True)
        if any(not mask[a] for mask, a in zip(masks, actions, strict=True)):
            raise RuntimeError("masked action during evaluation")
        return actions.tolist()

    def __call__(self, obs, allowed):
        return self.batch([(obs, allowed)])[0]


def train(endpoint, out, count, updates, seed):
    if count < 1 or updates < 1 or seed < 0 or seed + (updates * 16 + 1) * count >= 2**31:
        raise ValueError("reserve the upper half of uint32 for evaluation")
    out.mkdir(parents=True, exist_ok=True)
    torch.set_num_threads(1)
    config = dict(n_steps=16, batch_size=16, n_epochs=2, seed=seed, device="cpu",
                  learning_rate=0.0003, gamma=0.99, policy_kwargs=dict(net_arch=[32, 32]))
    vec = ArenaVec(endpoint, count)
    try:
        env = VecNormalize(vec, norm_obs=True, norm_reward=False)
        model = MaskablePPO("MlpPolicy", env, **config)
        before = snapshot(out / "before", model, env)
        weights = model.policy.action_net.weight.detach().clone()
        started = time.perf_counter()
        model.learn(total_timesteps=updates * config["n_steps"] * count, use_masking=True)
        elapsed = time.perf_counter() - started
        delta = (model.policy.action_net.weight.detach() - weights).abs().max().item()
        if not 0 < delta < float("inf"):
            raise RuntimeError("no finite action head update")
        after = snapshot(out / "after", model, env)
        report = dict(space=SPEC, algorithm="MaskablePPO", config=config, worlds=count,
                      updates=updates, transitions=model.num_timesteps, trainSeconds=elapsed,
                      before=before, after=after, maxActionWeightChange=delta,
                      substitutions=0, seeds=vec.episode_seeds, python=platform.python_version(),
                      versions={p: version(p) for p in ("torch", "gymnasium", "numpy", "grpcio",
                                                        "stable-baselines3", "sb3-contrib")})
        (out / "train.json").write_text(json.dumps(report, indent=2) + "\n")
        return report
    finally:
        vec.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("endpoint")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--worlds", type=int, default=4)
    parser.add_argument("--updates", type=int, default=1)
    parser.add_argument("--seed", type=int, default=71)
    args = parser.parse_args()
    print(json.dumps(train(args.endpoint, args.out, args.worlds, args.updates, args.seed)))
