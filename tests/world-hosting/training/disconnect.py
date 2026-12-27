"""Close an in-flight StepBatch stream and recover on a different channel."""

import json
import sys

from client import (MAX_BYTES, TIMEOUT, expect_error, grpc, open_game, pb,
                    prepare_42, reset, services, step)


def run(endpoint, cut):
    options = [("grpc.enable_retries", 0), ("grpc.max_receive_message_length", MAX_BYTES),
               ("grpc.max_send_message_length", MAX_BYTES)]
    with grpc.insecure_channel(endpoint, options=options) as channel:
        stub = services.EnvironmentStub(channel)
        opened = open_game(stub, ["A", "B", "C"])
        sid = opened.session
        original = prepare_42(stub, opened)
        key = pb.Query(session=sid, request=42)
        blocked = stub.StepBatch.future(original, timeout=TIMEOUT)
        # Query 41 waits until the server has reached the named cut. No sleep or polling.
        assert stub.GetResult(pb.Query(session=sid, request=41), timeout=TIMEOUT).status == "completed"
        state = {"before": "missing", "during": "pending", "after": "completed"}[cut]
        if state == "missing":
            expect_error(stub.GetResult, key, grpc.StatusCode.NOT_FOUND, "training.missing")
        else:
            seen = stub.GetResult(key, timeout=TIMEOUT)
            assert seen.status == state and len(seen.rows) == (0 if state == "pending" else 3)
        assert blocked.cancel()
        assert blocked.cancelled()

    with grpc.insecure_channel(endpoint, options=options) as channel:
        stub = services.EnvironmentStub(channel)
        # Even a missing result can still arrive. Let the original finish. Never reissue it.
        assert stub.GetResult(pb.Query(session=sid, request=39), timeout=TIMEOUT).status == "completed"
        saved = stub.GetResult(key, timeout=TIMEOUT)
        assert saved.status == "completed"
        assert [r.token.slot for r in saved.rows] == ["A", "B", "C"]
        assert [r.status for r in saved.rows] == ["ready", "terminal", "ready"]
        assert [r.point.ticks for r in saved.rows] == [12, 1, 12]
        a, b, c = saved.rows
        assert b.point.reason == "victory" and b.point.observation[4] == 0
        if cut == "after":
            assert saved == seen
        different = pb.Step()
        different.CopyFrom(original)
        different.rows[0].actions[0] = 0
        expect_error(stub.StepBatch, different, grpc.StatusCode.ALREADY_EXISTS, "training.conflict")
        fresh = stub.ResetBatch(reset(sid, 43, [b.token]), timeout=TIMEOUT).rows[0]
        assert (fresh.token.generation, fresh.token.episode, fresh.token.decision) == (2, 2, 0)
        assert stub.GetResult(key, timeout=TIMEOUT) == saved
        # Evict 42 without advancing any world. Late replays must stay expired.
        for request in [44, 45, 46]:
            bad = step(sid, request, (a.token, [1]), (c.token, [1, 0]))
            assert stub.StepBatch(bad, timeout=TIMEOUT).code == "training.shape"
        expect_error(stub.GetResult, key, grpc.StatusCode.OUT_OF_RANGE, "training.expired")
        expect_error(stub.StepBatch, original, grpc.StatusCode.OUT_OF_RANGE, "training.expired")
        assert stub.CloseSession(pb.Close(session=sid), timeout=TIMEOUT).released
        assert not stub.CloseSession(pb.Close(session=sid), timeout=TIMEOUT).released
        print(json.dumps(dict(cut=cut, status=state, cancelled=True, reset="B",
                              reward=sum(r.point.reward for r in saved.rows),
                              rows=[r.status for r in saved.rows])))


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Do not disable assertions")
    run(*sys.argv[1:])
