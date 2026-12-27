"""Gymnasium and SB3 views of the same blue seat. One environment is one match."""

from functools import partial

import gymnasium as gym
import numpy as np
from stable_baselines3.common.vec_env import VecEnv

from client import ACTIONS, FIELDS, Session, rule, view


def spaces():
    return gym.spaces.Box(-1, 1, (len(FIELDS),), np.float32), gym.spaces.Discrete(len(ACTIONS))


def observation(point):
    return np.array(view(point, "blue")[0], dtype=np.float32)


def flags(reason):
    return reason in {"victory", "defeat", "draw"}, reason == "limit"


def joint(point, choice, opponent, allow_attempts):
    if isinstance(choice, (bool, np.bool_)) or not isinstance(choice, (int, np.integer)):
        raise ValueError("expected an integer action")
    action = int(choice)
    if not 0 <= action < len(ACTIONS):
        raise ValueError("action outside Discrete(27)")
    mask = view(point, "blue")[1]
    info = {"attempt": action}
    if not mask[action]:
        if not allow_attempts or not mask[action - action % 3]:
            raise ValueError("masked action")
        # Only checker samples may fall back to waiting in the same direction.
        info["substitution"] = "unavailable-skill"
        action -= action % 3
    info["action"] = action
    return [action, opponent(*view(point, "red"))], info


class ArenaEnv(gym.Env):
    metadata = {"render_modes": []}

    def __init__(self, endpoint, *, opponent=rule, allow_attempts=False):
        self.observation_space, self.action_space = spaces()
        self.game = Session(endpoint, ["A"])
        self.opponent = opponent
        self.allow_attempts = allow_attempts

    def reset(self, *, seed=None, options=None):
        if options:
            raise ValueError("arena-v1 has no per-step configuration")
        if seed is not None and not 0 <= seed < 2**32:
            raise ValueError("seed outside uint32")
        super().reset(seed=seed)
        if seed is None:
            seed = int(self.np_random.integers(2**32))
        if self.game.points and self.game.points["A"].reason in ("initial", "decision"):
            self.game.reopen()
        row = self.game.reset({"A": seed}).rows[0]
        return observation(row.point), {"seed": seed}

    def action_masks(self):
        return np.array(view(self.game.points["A"], "blue")[1], dtype=bool)

    def step(self, action):
        actions, info = joint(self.game.points["A"], action, self.opponent, self.allow_attempts)
        point = self.game.step({"A": actions}).rows[0].point
        info.update(reason=point.reason, ticks=point.ticks, at_us=point.at_us)
        return observation(point), point.reward, *flags(point.reason), info

    def close(self):
        self.game.close()


class ArenaVec(VecEnv):
    """Submit exactly one StepBatch per vector step. Only finished rows reset."""

    render_mode = None

    def __init__(self, endpoint, count, *, opponents=None):
        super().__init__(count, *spaces())
        self.opponents = [rule] * count if opponents is None else list(opponents)
        if count < 1 or len(self.opponents) != count:
            raise ValueError("expected one opponent per match")
        slots = [chr(65 + i) if i < 26 else f"M{i}" for i in range(count)]
        self.game = Session(endpoint, slots)
        if self.game.max_rows < count:
            self.close()
            raise ValueError("batch exceeds negotiated max_rows")
        self.next_seed = list(range(count))
        self.episode_seeds = []
        self.infos = None

    def _reset(self, indices):
        seeds = {}
        for i in indices:
            seed = self.next_seed[i]
            slot = self.game.slots[i]
            seeds[slot] = seed
            self.reset_infos[i] = {"seed": seed}
            self.episode_seeds.append(seed)
            self.next_seed[i] = (seed + self.num_envs) % 2**32
        if seeds:
            self.game.reset(seeds)
        return np.stack([observation(self.game.points[k]) for k in self.game.slots])

    def reset(self):
        if any(self._options):
            raise ValueError("arena-v1 does not accept reset options")
        if self.game.pending or self.game.points:
            self.game.reopen()
        self.infos = None
        for i, seed in enumerate(self._seeds):
            if seed is not None:
                self.next_seed[i] = int(seed)
        self._reset_seeds()
        self._reset_options()
        return self._reset(range(self.num_envs))

    def step_async(self, actions):
        if self.infos is not None or np.shape(actions) != (self.num_envs,):
            raise ValueError("pending action or invalid action batch")
        inputs, infos = {}, []
        for i, slot in enumerate(self.game.slots):
            inputs[slot], info = joint(self.game.points[slot], actions[i], self.opponents[i], False)
            infos.append(info)
        self.game.submit(inputs)
        self.infos = infos

    def step_wait(self):
        batch = self.game.receive()
        infos, self.infos = self.infos, None
        rewards, dones, finished = [], [], []
        for i, row in enumerate(batch.rows):
            p = row.point
            terminated, truncated = flags(p.reason)
            rewards.append(p.reward)
            dones.append(terminated or truncated)
            infos[i].update(reason=p.reason, ticks=p.ticks, at_us=p.at_us,
                            arena_episode=row.token.episode, request=batch.request)
            infos[i]["TimeLimit.truncated"] = truncated and not terminated
            if dones[-1]:
                infos[i]["terminal_observation"] = observation(p)
                finished.append(i)
        obs = self._reset(finished)
        return obs, np.asarray(rewards, np.float32), np.asarray(dones, bool), infos

    def action_masks(self, index):
        return np.array(view(self.game.points[self.game.slots[index]], "blue")[1], dtype=bool)

    def get_attr(self, attr_name, indices=None):
        rows = self._get_indices(indices)
        if attr_name == "action_masks":
            return [partial(self.action_masks, i) for i in rows]
        if attr_name not in {"render_mode", "observation_space", "action_space"}:
            raise AttributeError(attr_name)
        return [getattr(self, attr_name) for _ in rows]

    def set_attr(self, attr_name, value, indices=None):
        raise AttributeError(f"read-only arena attribute {attr_name}")

    def env_method(self, method_name, *args, indices=None, **kwargs):
        return [method(*args, **kwargs) for method in self.get_attr(method_name, indices)]

    def env_is_wrapped(self, wrapper_class, indices=None):
        return [False for _ in self._get_indices(indices)]

    def close(self):
        self.game.close()
