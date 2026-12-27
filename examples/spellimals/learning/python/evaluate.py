"""Play a frozen model, without training resets or user intervention."""
import argparse
import json
from pathlib import Path

import torch

from bundle import FrozenPolicy
from task import SLOTS, TASK, Task, write_json
from transport import host, session


def evaluate(policy, out, final):
    if final and policy.meta["mode"] != "full":
        raise ValueError("final evaluation requires an independently trained full policy")
    start, length = (200000, 64) if final else (110000, 4)
    result = dict(task=TASK, specSha256=policy.task.spec_id, bundleId=policy.identity,
                  purpose="final" if final else "check", modelSeed=policy.meta["modelSeed"],
                  stage=policy.meta["stage"], journeys=[])
    out.mkdir(parents=True)
    with host(policy.task, out / "records.ndjson") as address, session(address, policy.task) as game:
        for base in range(start, start + length, len(SLOTS)):
            seeds = {slot: base + i for i, slot in enumerate(SLOTS)}
            game.reset(seeds)
            journeys = {s: dict(seed=seeds[s], slot=s, episode=game.tokens[s].episode,
                                actions=[], reward=[]) for s in SLOTS}
            for _ in range(4):
                inputs = [dict(observation=game.points[s].observation,
                               mask=game.points[s].mask) for s in SLOTS]
                actions = policy.act(inputs)
                game.step({s: [a] for s, a in zip(SLOTS, actions, strict=True)})
                for s, action in zip(SLOTS, actions, strict=True):
                    journeys[s]["actions"].append(action)
                    journeys[s]["reward"].append(game.points[s].reward)
            for slot in SLOTS:
                journeys[slot]["outcome"] = {"victory": "dawn", "defeat": "dusk",
                                              "draw": "draw"}[game.points[slot].reason]
                result["journeys"].append(journeys[slot])
    policy.verify()
    write_json(out / "evaluation.json", result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spec", required=True, type=Path)
    parser.add_argument("--bundle", required=True, type=Path)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--final", action="store_true", help="05 only: frozen 64-journey run")
    args = parser.parse_args()
    torch.set_num_threads(1)
    policy = FrozenPolicy(args.bundle, Task(args.spec))
    policy.verify()
    print(json.dumps(evaluate(policy, args.out, args.final)))
