"""Measure one channel in batch order, with or without a frozen external policy."""

import argparse
import json
import math
import resource
import sys
import time
from pathlib import Path

from client import Session, rule, view


def chunks(rows, size):
    for i in range(0, len(rows), size):
        yield rows[i:i + size]


def reset(game, slots, seed):
    for group in chunks(slots, game.max_rows):
        game.reset(dict.fromkeys(group, seed))


def run(game, batch, rounds, seconds, policy, seed, check=False):
    if not 1 <= batch <= min(game.max_rows, len(game.slots)):
        raise ValueError("batch exceeds world count or negotiated max_rows")
    stats = game.wire.stats
    stats.clear()
    ticks = early = episodes = transitions = count = 0
    reward = inference = 0.0
    latency = []
    points = []
    cycle = {}
    round_latency = []
    start = time.perf_counter()
    while count < rounds or time.perf_counter() - start < seconds:
        round_start = time.perf_counter()
        done = []
        for slots in chunks(game.slots, batch):
            begin = time.perf_counter()
            if policy is None:
                inputs = dict.fromkeys(slots, [0, 0])
            else:
                actions = policy.batch([view(game.points[s], "blue") for s in slots])
                inputs = {s: [a, rule(*view(game.points[s], "red"))]
                          for s, a in zip(slots, actions, strict=True)}
                inference += time.perf_counter() - begin
            result = game.step(inputs)
            latency.append((time.perf_counter() - begin) * 1000)
            for row in result.rows:
                p = row.point
                if check:
                    # Every slot repeats the same ten decisions. Compare all
                    # wire values, returning just one copy per phase to Node.
                    phase = count % 10
                    if phase not in cycle:
                        cycle[phase] = p
                        points.append(dict(round=phase, observation=list(p.observation),
                                           mask=list(p.mask), ticks=p.ticks, atUs=p.at_us,
                                           reward=p.reward, reason=p.reason))
                    elif p != cycle[phase]:
                        raise RuntimeError(f"wire mismatch at {row.token} round {count} "
                                           f"input {inputs[row.token.slot]} expected {cycle[phase]} got {p}")
                transitions += 1
                ticks += p.ticks
                reward += p.reward
                if row.status == "terminal":
                    episodes += 1
                    early += p.ticks < 12
                    done.append(row.token.slot)
        round_latency.append((time.perf_counter() - round_start) * 1000)
        reset(game, done, seed)
        count += 1
    elapsed = time.perf_counter() - start
    if transitions != count * len(game.slots) or stats["StepBatch"] != count * math.ceil(len(game.slots) / batch):
        raise RuntimeError("incomplete or duplicate transition batch")
    latency.sort()
    round_latency.sort()

    def percentile(p, samples=latency):
        return samples[math.ceil(p * len(samples)) - 1]

    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    wire = {name: dict(sendBytes=stats[name + "SendBytes"],
                       receiveBytes=stats[name + "ReceiveBytes"])
            for name in ("ResetBatch", "StepBatch", "GetResult")}
    return dict(wire=wire, **({"points": points, "wireChecked": transitions} if check else {}),
                roundP50Ms=percentile(.50, round_latency), roundP95Ms=percentile(.95, round_latency),
                roundP99Ms=percentile(.99, round_latency),
                worlds=len(game.slots), batch=batch, rounds=count, seed=seed, transitions=transitions,
                ticks=ticks, episodes=episodes, early=early, failures=0, reward=reward,
                stepCalls=stats["StepBatch"], resetCalls=stats["ResetBatch"], queryCalls=stats["GetResult"],
                sendBytes=stats["sendBytes"], receiveBytes=stats["receiveBytes"],
                protobufMs=stats["protobufMs"], rpcMs=stats["rpcMs"], inferenceMs=inference * 1000,
                elapsedMs=elapsed * 1000, p50Ms=percentile(.50), p95Ms=percentile(.95),
                p99Ms=percentile(.99), rssBytes=peak if sys.platform == "darwin" else peak * 1024,
                transitionsPerSec=transitions / elapsed, ticksPerSec=ticks / elapsed,
                episodesPerSec=episodes / elapsed)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("endpoint")
    parser.add_argument("--worlds", type=int, default=64)
    parser.add_argument("--batch", help="comma-separated widths, default up to 64 negotiated rows")
    parser.add_argument("--rounds", type=int, default=1)
    parser.add_argument("--seconds", type=float, default=0)
    parser.add_argument("--warmup", type=float, default=0)
    parser.add_argument("--model", type=Path)
    parser.add_argument("--check", action="store_true", help="check each repeated ten-decision cycle")
    parser.add_argument("--seed", type=int, default=71)
    args = parser.parse_args()
    if (args.worlds < 1 or args.rounds < 1 or not 0 <= args.seconds < math.inf
            or not 0 <= args.warmup < math.inf):
        parser.error("invalid workload")
    policy = None
    if args.model:
        import torch
        from train import FrozenPolicy
        torch.set_num_threads(1)
        policy = FrozenPolicy(args.model)
    with Session(args.endpoint, [f"W{i}" for i in range(args.worlds)]) as game:
        maximum = min(game.max_rows, args.worlds)
        try:
            widths = [min(64, maximum)] if args.batch is None else list(map(int, args.batch.split(",")))
        except ValueError:
            parser.error("expected comma-separated integer widths")
        if any(not 1 <= n <= maximum for n in widths):
            parser.error("batch exceeds world count or negotiated max_rows")
        reset(game, game.slots, args.seed)
        results = []
        for n in widths:
            warmup = 0
            if args.warmup:
                warmup = run(game, n, 1, args.warmup, policy, args.seed)["elapsedMs"]
                game.reopen()
                reset(game, game.slots, args.seed)
            result = run(game, n, args.rounds, args.seconds, policy, args.seed, args.check)
            results.append(dict(result, warmupMs=warmup))
    print(json.dumps(results))
