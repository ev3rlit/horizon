"""Attach to exactly one existing masked rollout without replacing SB3's collector."""
from base64 import b64encode
from contextlib import ExitStack, contextmanager
from hashlib import sha256
from importlib.metadata import version
from time import perf_counter_ns

import numpy as np

from task import SLOTS


def token(t):
    return dict(slot=t.slot, generation=t.generation, episode=t.episode, decision=t.decision)


def statistics(env):
    stats = env.obs_rms
    digest = sha256(stats.mean.astype("<f8", copy=False).tobytes())
    digest.update(stats.var.astype("<f8", copy=False).tobytes())
    return dict(count=float(stats.count), clip=float(env.clip_obs), epsilon=float(env.epsilon),
                meanVarianceSha=digest.hexdigest())


@contextmanager
def instrument(model, env, vec, monitor):
    """Restore all per-instance hooks before policy saving, including exception paths."""
    if not monitor:
        yield
        return
    if any(version(pkg) != "2.9.2" for pkg in ("stable-baselines3", "sb3-contrib")):
        raise RuntimeError("unsupported SB3 collector revision")
    ctl = monitor.controls
    timing = monitor.timing
    policy = model.policy
    buffer = model.rollout_buffer
    forward, add, update, reset = policy.forward, buffer.add, model.train, vec._reset
    current = None
    included = []

    def timed_reset(slots):
        if not slots:
            return reset(slots)
        start = perf_counter_ns()
        try:
            return reset(slots)
        finally:
            elapsed = perf_counter_ns() - start
            timing["resetNs" if current else "preparationNs"] += elapsed

    def selected(obs, *, action_masks):
        nonlocal current
        if current or buffer.pos != len(timing["rows"]) or buffer.full:
            raise RuntimeError("unexpected policy call outside rollout")
        ctl.boundary("before-policy")
        start = perf_counter_ns()
        previous = [token(vec.game.tokens[slot]) for slot in SLOTS]
        current = start, timing["resetNs"], previous
        actions, values, log_probs = forward(obs, action_masks=action_masks)
        if monitor.journal:
            samples = []
            for i, key in enumerate(previous):
                row = dict(token=key, action=int(actions[i]))
                if buffer.pos < 16:
                    raw = obs[i].detach().cpu().numpy().astype("<f4", copy=False)
                    row.update(input=b64encode(raw.tobytes()).decode("ascii"),
                               logProb=float(log_probs[i]), value=float(values[i, 0]),
                               mask=action_masks[i].tolist())
                samples.append(row)
            monitor.emit("Selected", rowIndex=buffer.pos, rows=samples, normalization=statistics(env))
        return actions, values, log_probs

    def buffered(*args, **kwargs):
        nonlocal current
        if not current:
            raise RuntimeError("buffer addition without a decision")
        start, reset_before, previous = current
        index = buffer.pos
        result = add(*args, **kwargs)
        if (buffer.pos != index + 1 or buffer.full != (buffer.pos == buffer.buffer_size)
                or len(vec.records) != buffer.pos * len(SLOTS)):
            raise RuntimeError("unexpected buffer/transition order")
        rows = []
        for key, t in zip(previous, vec.records[-len(SLOTS):], strict=True):
            expected = dict(key, decision=key["decision"] + 1)
            if not all(t[k] == v for k, v in expected.items()):
                raise RuntimeError("buffered action does not follow its input")
            rows.append(dict(token=expected, previous=key, request=t["request"]))
        included.extend(row["token"] for row in rows)
        ctl.row = index
        timing["buffered"] += len(rows)
        if monitor.journal:
            monitor.emit("Buffered", rowIndex=index, rows=rows, buffered=timing["buffered"])
        elapsed = perf_counter_ns() - start
        excluded = timing["resetNs"] - reset_before
        timing["rows"].append(dict(rowIndex=index, elapsedNs=elapsed, resetNs=excluded))
        timing["collectionNs"] += elapsed - excluded
        current = None
        return result

    def train():
        if current or not buffer.full or timing["buffered"] != buffer.buffer_size * len(SLOTS):
            raise RuntimeError("incomplete rollout")
        monitor.emit("RolloutClosed", buffered=timing["buffered"], keys=included,
                     normalization=statistics(env))
        ctl.boundary("before-update")
        monitor.emit("UpdateStarted")
        start = perf_counter_ns()
        try:
            result = update()
        except BaseException:
            timing["updateNs"] = perf_counter_ns() - start
            monitor.emit("UpdateFailed", durationMs=timing["updateNs"] / 1e6)
            ctl.complete("failed")
            raise
        timing["updateNs"] = perf_counter_ns() - start
        ctl.update += 1
        metrics = {k: float(v) for k, v in model.logger.name_to_value.items()
                   if k.startswith("train/") and np.isfinite(v)}
        monitor.emit("UpdateSucceeded", durationMs=timing["updateNs"] / 1e6, metrics=metrics)
        ctl.complete("finished")
        return result

    with ExitStack() as hooks:
        for owner, name, fn in ((policy, "forward", selected), (buffer, "add", buffered),
                                (model, "train", train), (vec, "_reset", timed_reset)):
            # Keep closures, credentials, live connections and threads out of model.zip.
            if name in vars(owner):
                hooks.callback(setattr, owner, name, vars(owner)[name])
            else:
                hooks.callback(delattr, owner, name)
            setattr(owner, name, fn)
        yield
