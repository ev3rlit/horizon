"""Trusted local snapshots. A saved policy owns an immutable normalizer."""
from importlib.metadata import version
import json
import math
import platform
import shutil

import numpy as np
from sb3_contrib import MaskablePPO

from task import SLOTS, SPACE_ID, allocation, digest, write_json

FILES = ("space.json", "spec.json", "model.zip", "normalization.json",
         "training.json", "probes.json")
CONFIG = dict(n_steps=16, batch_size=16, n_epochs=2, device="cpu",
              learning_rate=.0003, gamma=.99, policy_kwargs=dict(net_arch=[32, 32]))


def versions():
    return dict(python=platform.python_version(), **{
        package: version(package) for package in
        ("torch", "gymnasium", "numpy", "grpcio", "stable-baselines3", "sb3-contrib")
    })


def checksums(folder):
    return {name: digest(folder / name) for name in FILES}


def seal(folder):
    write_json(folder / "hashes.json", checksums(folder))
    identity = digest(folder / "hashes.json")
    (folder / "bundle.id").write_text(identity + "\n")
    return identity


def predict(model, observations, masks):
    actions, _ = model.predict(observations, action_masks=masks, deterministic=True)
    if not np.all(masks[np.arange(len(actions)), actions]):
        raise RuntimeError("forbidden action in policy")
    return actions.tolist()


def vectors(task, probes):
    obs = np.asarray([row["observation"] for row in probes], dtype=np.float64)
    masks = np.asarray([row["mask"] for row in probes])
    if (not len(probes) or obs.shape != (len(probes), task.width)
            or masks.shape != (len(probes), task.actions) or masks.dtype != bool
            or not np.all(np.abs(obs) <= 1) or not np.all(masks.any(axis=1))):
        raise ValueError("invalid observation or mask")
    return obs.astype(np.float32), masks


def answers(model, observations, masks):
    singles = [predict(model, obs[None], mask[None])[0]
               for obs, mask in zip(observations, masks, strict=True)]
    batch = predict(model, observations, masks)
    if singles != batch:
        raise ValueError("batch and single deterministic actions differ")
    return batch


def save(folder, task, model, env, probes, schedule, mode, seed):
    folder.mkdir()
    for name in ("space.json", "spec.json"):
        shutil.copyfile(task.root / name, folder / name)
    stats = env.obs_rms
    write_json(folder / "normalization.json", dict(
        mean=stats.mean.tolist(), variance=stats.var.tolist(), count=float(stats.count),
        clip=float(env.clip_obs), epsilon=float(env.epsilon)))
    write_json(folder / "training.json", dict(
        stage=folder.name, mode=mode, modelSeed=seed, schedule=schedule, config=CONFIG,
        transitions=model.num_timesteps, versions=versions(), algorithm="MaskablePPO",
        policy="MlpPolicy", normReward=False, normObs=True))
    obs, masks = vectors(task, probes)
    expected = answers(model, env.normalize_obs(obs), masks)
    write_json(folder / "probes.json", dict(inputs=probes, actions=expected))
    model.save(folder / "model.zip")
    return seal(folder)


class FrozenPolicy:
    def __init__(self, folder, task):
        self.task = task
        self.folder = folder
        self.identity = (folder / "bundle.id").read_text().strip()
        hashes = json.loads((folder / "hashes.json").read_bytes())
        if (digest(folder / "hashes.json") != self.identity or hashes != checksums(folder)
                or hashes["space.json"] != SPACE_ID or hashes["spec.json"] != task.spec_id):
            raise ValueError("manifest, game or model digest mismatch")
        meta = self.meta = json.loads((folder / "training.json").read_bytes())
        stats = json.loads((folder / "normalization.json").read_bytes())
        self.mean = np.asarray(stats["mean"], dtype=np.float64)
        variance = np.asarray(stats["variance"], dtype=np.float64)
        smoke = meta["mode"] == "smoke"
        steps = (64 if smoke else 2048) if meta["stage"] == "after" else 0
        count = .0001 + (steps + len(SLOTS) if steps else 0)
        if (meta["stage"] not in ("before", "after") or meta["mode"] not in ("smoke", "full")
                or meta["modelSeed"] not in ((71,) if smoke else (71, 72, 73))
                or meta["schedule"] != (allocation(101000, 16) if smoke else allocation(100000, 512))
                or meta["config"] != CONFIG or meta["transitions"] != steps
                or meta["normReward"] or not meta["normObs"]
                or meta["algorithm"] != "MaskablePPO" or meta["policy"] != "MlpPolicy"
                or meta["versions"] != versions()):
            raise ValueError("incompatible training metadata")
        if (self.mean.shape != (task.width,) or variance.shape != self.mean.shape
                or not np.isfinite(self.mean).all() or not np.isfinite(variance).all()
                or np.any(variance < 0) or stats["clip"] != 10 or stats["epsilon"] != 1e-8
                or not math.isclose(stats["count"], count, rel_tol=1e-10)):
            raise ValueError("invalid normalization")
        self.scale = np.sqrt(variance + stats["epsilon"])
        self.model = MaskablePPO.load(folder / "model.zip", device="cpu")
        if (self.model.observation_space.shape != (task.width,)
                or self.model.action_space.n != task.actions
                or self.model.num_timesteps != steps):
            raise ValueError("incompatible policy inputs or outputs")

    def normalized(self, observations):
        return np.clip((observations - self.mean) / self.scale, -10, 10).astype(np.float32)

    def act(self, inputs):
        obs, masks = vectors(self.task, inputs)
        return predict(self.model, self.normalized(obs), masks)

    def verify(self):
        probes = json.loads((self.folder / "probes.json").read_bytes())
        obs, masks = vectors(self.task, probes["inputs"])
        actions = answers(self.model, self.normalized(obs), masks)
        if (len(actions) != 64 or actions != probes["actions"]
                or digest(self.folder / "hashes.json") != self.identity
                or checksums(self.folder) != json.loads((self.folder / "hashes.json").read_bytes())):
            raise ValueError("deterministic replay mismatch")
        return len(actions)
