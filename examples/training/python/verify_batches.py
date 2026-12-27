"""One real Python gRPC decision per slot, returning each response in wire order."""

import json
import sys

from client import Session
from replay import points


def capture(batch):
    rows = [[row.token.slot, row.status, point]
            for row, point in zip(batch.rows, points(batch), strict=True)]
    return batch.request, rows


def verify(endpoint, width, cases):
    seeds = {slot: seed for slot, seed, _ in cases}
    with Session(endpoint, seeds) as session:
        batches = [capture(session.reset(seeds))]
        # Step in reverse slot order so request order differs from lease order.
        actions = [(slot, pair) for slot, _, pair in reversed(cases)]
        for start in range(0, len(actions), width):
            batches.append(capture(session.step(dict(actions[start:start + width]))))
        return dict(calls=session.wire.stats["StepBatch"], batches=batches)


if __name__ == "__main__":
    print(json.dumps(verify(sys.argv[1], int(sys.argv[2]), json.loads(sys.argv[3]))))
