"""SB3 adapter for synchronous four-slot drafts. The host owns every journey."""
from functools import partial

import gymnasium as gym
import numpy as np
from stable_baselines3.common.vec_env import VecEnv

from task import SLOTS


def observation(point):
    return np.array(point.observation, dtype=np.float32)


class DraftVec(VecEnv):
    render_mode = None

    def __init__(self, game, task, schedule):
        super().__init__(len(SLOTS), gym.spaces.Box(-1, 1, (task.width,), np.float32),
                         gym.spaces.Discrete(task.actions))
        self.game = game
        self.schedule = {slot: tuple(schedule[slot]) for slot in SLOTS}
        self.completed = {slot: 0 for slot in SLOTS}
        self.tail = set()
        self.initial = {}
        self.started = False
        self.records = []

    def _reset(self, slots):
        seeds = {}
        for slot in slots:
            n = self.completed[slot]
            if n == len(self.schedule[slot]):
                self.tail.add(slot)
                n = 0
            seeds[slot] = self.schedule[slot][n]
        if seeds:
            self.game.reset(seeds)
            for slot, seed in seeds.items():
                point = self.game.points[slot]
                if not self.completed[slot]:
                    self.initial[slot] = point
                if slot in self.tail and point != self.initial[slot]:
                    raise RuntimeError(f"tail reset changed initial state for {slot}")
                self.reset_infos[SLOTS.index(slot)] = dict(seed=seed, tailReset=slot in self.tail)
        return np.stack([observation(self.game.points[slot]) for slot in SLOTS])

    def reset(self):
        if self.started or any(self._options):
            raise RuntimeError("one training schedule per session")
        self.started = True
        # Never substitute the model initialization seed for an episode seed.
        self._reset_seeds()
        self._reset_options()
        return self._reset(SLOTS)

    def step_async(self, actions):
        if (not self.started or self.tail or self.game.pending or np.shape(actions) != (len(SLOTS),)
                or not np.issubdtype(np.asarray(actions).dtype, np.integer)):
            raise ValueError("invalid training step")
        inputs = {}
        for slot, action in zip(SLOTS, actions, strict=True):
            if not self.action_space.contains(action) or not self.game.points[slot].mask[action]:
                raise ValueError(f"forbidden action {action} in {slot}")
            inputs[slot] = [int(action)]
        self.game.submit(inputs)

    def step_wait(self):
        batch = self.game.receive()
        rows = {row.token.slot: row for row in batch.rows}
        rewards, infos, dones, finished = [], [], [], []
        for slot in SLOTS:
            row = rows[slot]
            token, p = row.token, row.point
            done = row.status == "terminal"
            record = dict(slot=slot, seed=self.schedule[slot][self.completed[slot]],
                          episode=token.episode, generation=token.generation,
                          decision=token.decision, request=batch.request, ticks=p.ticks,
                          atUs=p.at_us, reason=p.reason, reward=p.reward)
            self.records.append(record)
            info = {**record, "TimeLimit.truncated": False}
            # SB3 reserves "episode" for a Monitor summary dictionary.
            info["journey_episode"] = info.pop("episode")
            if done:
                # The next observation belongs to the new generation.
                info["terminal_observation"] = observation(p)
                self.completed[slot] += 1
                finished.append(slot)
            infos.append(info)
            dones.append(done)
            rewards.append(p.reward)
        return (self._reset(finished), np.asarray(rewards, np.float32),
                np.asarray(dones, bool), infos)

    def action_masks(self, i):
        return np.array(self.game.points[SLOTS[i]].mask, dtype=bool)

    def get_attr(self, attr_name, indices=None):
        rows = self._get_indices(indices)
        if attr_name == "action_masks":
            return [partial(self.action_masks, i) for i in rows]
        if attr_name not in {"render_mode", "observation_space", "action_space"}:
            raise AttributeError(attr_name)
        return [getattr(self, attr_name) for _ in rows]

    def set_attr(self, attr_name, value, indices=None):
        raise AttributeError(f"read-only attribute {attr_name}")

    def env_method(self, method_name, *args, indices=None, **kwargs):
        return [method(*args, **kwargs) for method in self.get_attr(method_name, indices)]

    def env_is_wrapped(self, wrapper_class, indices=None):
        return [False for _ in self._get_indices(indices)]

    def close(self):
        self.game.close()
