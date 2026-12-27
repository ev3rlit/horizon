"""Reload both checkpoints in a fresh process. Swap seats on identical seeds."""

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

import torch

from client import ACTIONS, SEATS, Session, rule, view
from train import FrozenPolicy, digest


def choose(point, match, policies, tape, live):
    actions = []
    turn = len(match["trace"])
    for seat in SEATS:
        obs, mask = view(point, seat)
        name = match[seat]
        if name == "device":
            if live:
                print(seat, obs, [i for i, ok in enumerate(mask) if ok], file=sys.stderr)
                action = int(input())
            else:
                action = tape[turn] if turn < len(tape) else 0
        else:
            action = policies[name](obs, mask)
        if type(action) is not int or not 0 <= action < len(ACTIONS) or not mask[action]:
            raise ValueError(f"invalid action for {seat} at decision {turn + 1}")
        actions.append(action)
    return actions


def duels(game, jobs, policies, tape, live=False):
    """One step per active slot, with the same per-seat inference as a solo match."""
    if not 1 <= len(jobs) <= min(len(game.slots), game.max_rows) or (live and len(jobs) != 1):
        raise ValueError("invalid evaluation batch")
    matches = {slot: dict(session=game.session, slot=slot, seed=seed, blue=blue, red=red,
                          rewards=[0., 0.], trace=[])
               for slot, (seed, blue, red) in zip(game.slots[:len(jobs)], jobs, strict=True)}
    game.reset({slot: match["seed"] for slot, match in matches.items()})
    active = matches.copy()
    for _ in range(1000):
        inputs = {slot: choose(game.points[slot], match, policies, tape, live)
                  for slot, match in active.items()}
        batch = game.step(inputs)
        for row in batch.rows:
            slot, p = row.token.slot, row.point
            match = active[slot]
            match["rewards"][0] += p.reward
            # Damage and outcome have opposite signs. Both seats pay the clock cost.
            match["rewards"][1] += -p.reward - .02 * p.ticks / 120
            match["trace"].append(dict(request=batch.request, decision=row.token.decision,
                                       actions=inputs[slot], ticks=p.ticks, atUs=p.at_us,
                                       blueReward=p.reward))
            if row.status == "terminal":
                match["reason"] = p.reason
                del active[slot]
        if not active:
            return list(matches.values())
    raise RuntimeError("evaluation decision budget exhausted")


def evaluate(endpoint, out, seeds, tape, live, batch=1):
    if not 1 <= batch <= 64 or (live and batch != 1):
        raise ValueError("use 1..64 matches per batch, or exactly 1 for live play")
    if not seeds or any(type(s) is not int or not 0 <= s < 2**32 for s in seeds):
        raise ValueError("expected uint32 evaluation seeds")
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
    jobs = [(seed, blue, red) for left, right in pairs for seed in seeds
            for blue, red in ((left, right), (right, left))]
    width = min(batch, len(jobs))
    slots = [chr(65 + i) if i < 26 else f"M{i}" for i in range(width)]
    results = []
    with Session(endpoint, slots) as game:
        for start in range(0, len(jobs), width):
            if start:
                game.reopen()
            results.extend(duels(game, jobs[start:start + width], policies, tape, live))
        stats = game.wire.stats
    counts = {}
    per_pair = 2 * len(seeds)
    for i, (left, right) in enumerate(pairs):
        totals = Counter()
        for index, match in enumerate(results[i * per_pair:(i + 1) * per_pair]):
            reason = match["reason"]
            if index % 2:
                reason = {"victory": "defeat", "defeat": "victory"}.get(reason, reason)
            totals[reason] += 1
        decisive = totals["victory"] + totals["defeat"] + totals["draw"]
        counts[left + "/" + right] = dict(totals, valid=decisive,
                                           winRate=totals["victory"] / decisive if decisive else None)
    summary = dict(before=training["before"], after=training["after"], history=training["before"],
                   device="interactive" if live else "recorded-input", seeds=seeds,
                   batch=width, stepCalls=stats["StepBatch"], resetCalls=stats["ResetBatch"],
                   queryCalls=stats["GetResult"], transitions=sum(len(m["trace"]) for m in results),
                   matches=len(results), substitutions=0, scores=counts)
    (out / "evaluation.json").write_text(json.dumps(dict(summary, games=results), indent=2) + "\n")
    return summary


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("endpoint")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seeds", type=int, nargs="+", default=[2147483719, 2147483720])
    parser.add_argument("--batch", type=int, default=1, help="1..64 simultaneous evaluation matches")
    inputs = parser.add_mutually_exclusive_group()
    inputs.add_argument("--device", type=Path, help="JSON integer action sequence, then idle")
    inputs.add_argument("--live", action="store_true", help="read one legal index per decision")
    args = parser.parse_args()
    tape = json.loads(args.device.read_text()) if args.device else [3, 0, 9, 15, 21, 0]
    print(json.dumps(evaluate(args.endpoint, args.out, args.seeds, tape, args.live, args.batch)))
