"""Use the existing session transport and supply only the one-seat contract."""
from contextlib import contextmanager
import json
import subprocess
import sys

from task import HERE, ROOT, SLOTS

sys.path.insert(0, str(ROOT / "examples" / "training" / "python"))
from client import Session, pb


def valid_point(point, token, previous):
    # Common session code already checked dimensions, range, token and reset zeros.
    d = token.decision
    obs = point.observation
    terminal = d == 4
    if (d > 4 or obs[0] != (d + 1) / 5 or obs[1] not in (-1, 0, 1)
            or obs[13] != terminal or any(point.mask) == terminal):
        return False
    if not d:
        return point.reason == "initial"
    # Recover integer ticks, accumulate, then round once (60 Hz).
    total = round(previous.at_us * 60 / 1_000_000) + point.ticks
    if (not 1 <= point.ticks <= 2100 or obs[2] != point.ticks / 2100
            or point.at_us != round(total * 1_000_000 / 60)):
        return False
    if terminal:
        result = {1: "victory", -1: "defeat", 0: "draw"}[obs[1]]
        return (point.reason == result and point.reward == obs[1]
                and not any(obs[5:7]) and not any(obs[9:13]) and not any(obs[14:]))
    return point.reason == "decision" and point.reward == obs[1] * .1


@contextmanager
def session(endpoint, task):
    with Session(endpoint, SLOTS, space=pb.Space(**task.space), validate_point=valid_point) as game:
        if game.max_rows < len(SLOTS):
            raise ValueError("cannot send all four rows")
        yield game


@contextmanager
def host(task, records, *flags, monitor=None):
    """Own a private Node host and verify that shutdown drains the worker pool."""
    with subprocess.Popen(
        ["node", "--import", "tsx", str(HERE.parent / "server.mjs"),
         "--port", "0", "--records", str(records.resolve()), *flags],
        cwd=ROOT, stdout=subprocess.PIPE, text=True,
    ) as proc:
        try:
            line = proc.stdout.readline()
            if not line:
                raise RuntimeError("training host failed to open")
            ready = json.loads(line)
            if ready.get("specSha256") != task.spec_id:
                # Env.OpenSession negotiates field order, not the game's implementation.
                raise ValueError("host game fingerprint differs from spec.json")
            yield ready["address"]
        finally:
            proc.terminate()
            try:
                output, _ = proc.communicate(timeout=30)
            except subprocess.TimeoutExpired:
                proc.kill()
                raise
            if not proc.returncode and output:
                closed = json.loads(output.splitlines()[-1])
                resources = ("rooms", "workers", "outstanding", "leases", "sessions", "traceErrors")
                if any(closed.get(key) != 0 for key in resources):
                    raise RuntimeError(f"host not drained: {closed}")
                if monitor:
                    monitor.closed({k: closed[k] for k in resources})
            elif monitor or sys.exc_info()[0] is None:
                raise RuntimeError(f"missing host release evidence ({proc.returncode})")
