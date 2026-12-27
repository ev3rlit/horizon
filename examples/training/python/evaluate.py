"""Reload both checkpoints in a fresh process. Swap seats on identical seeds."""

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

import torch

from client import ACTIONS, SEATS, Session, rule, view
from train import FrozenPolicy, digest


def duel(game, seed, pair, policies, tape, live):
    game.reopen()
    game.reset({"A": seed})
    trace = []
    rewards = [0.0, 0.0]
    while len(trace) < 1000:
        old = game.points["A"]
        actions = []
        for seat, name in zip(SEATS, pair, strict=True):
            obs, mask = view(old, seat)
            if name == "device":
                if live:
                    print(seat, obs, [i for i, ok in enumerate(mask) if ok], file=sys.stderr)
                    action = int(input())
                else:
                    action = tape[len(trace)] if len(trace) < len(tape) else 0
            else:
                action = policies[name](obs, mask)
            if type(action) is not int or not 0 <= action < len(ACTIONS) or not mask[action]:
                raise ValueError(f"invalid action for {seat} at decision {len(trace) + 1}")
            actions.append(action)
        batch = game.step({"A": actions})
        row = batch.rows[0]
        p = row.point
        rewards[0] += p.reward
        # Both seats pay the same clock cost. Damage and outcome have opposite signs.
        rewards[1] += -p.reward - .02 * p.ticks / 120
        trace.append(dict(request=batch.request, decision=row.token.decision,
                          actions=actions, ticks=p.ticks, atUs=p.at_us, blueReward=p.reward))
        if row.status == "terminal":
            return dict(session=game.session, seed=seed, blue=pair[0], red=pair[1],
                        reason=p.reason, rewards=rewards, trace=trace)
    raise RuntimeError("evaluation decision budget exhausted")


def evaluate(endpoint, out, seeds, tape, live):
    torch.set_num_threads(1)
    training = json.loads((out / "train.json").read_text())
    if set(training["seeds"]).intersection(seeds) or len(set(seeds)) != len(seeds):
        raise ValueError("use unique held-out evaluation seeds")
    policies = {"rule": rule}
    for name in ("before", "after"):
        if digest(out / name) != training[name]:
            raise ValueError(f"wrong checkpoint for {name}")
        policies[name] = FrozenPolicy(out / name)
    policies["history"] = policies["before"]
    pairs = [(model, opp) for model in ("before", "after") for opp in ("rule", "history")]
    pairs.extend([("after", "device"), ("rule", "device")])
    results = []
    counts = {}
    with Session(endpoint, ["A"]) as game:
        for left, right in pairs:
            totals = Counter()
            for seed in seeds:
                for index, pair in enumerate(((left, right), (right, left))):
                    match = duel(game, seed, pair, policies, tape, live)
                    results.append(match)
                    reason = match["reason"]
                    if index == 1:
                        reason = {"victory": "defeat", "defeat": "victory"}.get(reason, reason)
                    totals[reason] += 1
            decisive = totals["victory"] + totals["defeat"] + totals["draw"]
            counts[left + "/" + right] = dict(totals, valid=decisive,
                                               winRate=totals["victory"] / decisive if decisive else None)
    summary = dict(before=training["before"], after=training["after"], history=training["before"],
                   device="interactive" if live else "recorded-input", seeds=seeds,
                   matches=len(results), substitutions=0, scores=counts)
    (out / "evaluation.json").write_text(json.dumps(dict(summary, games=results), indent=2) + "\n")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("endpoint")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seeds", type=int, nargs="+", default=[2147483719, 2147483720])
    inputs = parser.add_mutually_exclusive_group()
    inputs.add_argument("--device", type=Path, help="JSON integer action sequence, then idle")
    inputs.add_argument("--live", action="store_true", help="read one legal index per decision")
    args = parser.parse_args()
    tape = json.loads(args.device.read_text()) if args.device else [3, 0, 9, 15, 21, 0]
    print(json.dumps(evaluate(args.endpoint, args.out, args.seeds, tape, args.live)))
