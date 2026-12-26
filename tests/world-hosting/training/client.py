"""Exercise Python gRPC requests using the H2 duel's public projection."""

import argparse
import json
import math
import sys
import time
from pathlib import Path

import grpc

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "packages" / "hosting-grpc"))
pb, services = grpc.protos_and_services("training.proto")

SPACE = pb.Space(
    protocol=1,
    task="DuelV1",
    fields=["Walker.x", "Ada.health", "Ada.energy", "Ada.readyAt",
            "Bo.health", "Bo.energy", "Bo.readyAt"],
    seats=[
        pb.Seat(name="left", actions=["left", "stay", "right", "left-fire", "stay-fire", "right-fire"]),
        pb.Seat(name="right", actions=["stay", "fire"]),
    ],
)
TIMEOUT = 5
MAX_BYTES = 65_536


def expect_error(method, request, code, detail):
    try:
        method(request, timeout=TIMEOUT)
    except grpc.RpcError as exc:
        assert (exc.code(), exc.details()) == (code, detail), exc
    else:
        raise AssertionError(f"Expected {detail}")


def reset(session, request, tokens):
    return pb.Reset(session=session, request=request,
                    rows=[pb.ResetRow(token=token, seed=71) for token in tokens])


def step(session, request, *pairs):
    return pb.Step(session=session, request=request,
                   rows=[pb.StepRow(token=token, actions=actions) for token, actions in pairs])


def open_game(stub, slots):
    reply = stub.OpenSession(pb.Open(space=SPACE, slots=slots, max_bytes=MAX_BYTES), timeout=TIMEOUT)
    assert reply.space == SPACE and reply.max_bytes == MAX_BYTES
    assert (reply.limits.max_rows, reply.limits.history) == (4, 4)
    assert [token.slot for token in reply.tokens] == slots
    return reply


ACTIONS = [[5, 1], [1, 0], [0, 0], [4, 0]]


def verify_point(row, index):
    after_hit = [12, 2, 4, 250000, 4, 4, 250000]
    expected = [
        (after_hit, 100000, -0.001),
        (after_hit, 200000, -0.001),
        ([0] + after_hit[1:], 300000, -0.001),
        ([0, 2, 1, 550000, 0, 4, 250000], 308333, 1.04 - 8333 / 100_000_000),
    ]
    terminal = index == 3
    observation, at, reward = expected[index]
    allowed = [True, True, True, False, False, False, True, False]
    if index >= 2:
        allowed = [not terminal] * 8
    assert row.status == ("terminal" if terminal else "ready")
    assert list(row.point.observation) == observation
    assert list(row.point.mask) == allowed
    assert row.point.ticks == (1 if terminal else 12)
    assert row.point.reason == ("victory" if terminal else "decision")
    assert row.point.at_us == at and math.isclose(row.point.reward, reward)


def received(row):
    # Retain the decoded Python values, never the session identifier.
    point = row.point
    token = row.token
    return dict(status=row.status,
                token=dict(slot=token.slot, generation=token.generation, episode=token.episode,
                           decision=token.decision),
                point=dict(observation=list(point.observation), mask=list(point.mask),
                           ticks=point.ticks, atUs=point.at_us, reward=point.reward,
                           reason=point.reason))


def check_single(stub):
    wrong = pb.Open(space=SPACE, slots=["A"], max_bytes=MAX_BYTES)
    wrong.space.fields.reverse()
    expect_error(stub.OpenSession, wrong, grpc.StatusCode.INVALID_ARGUMENT, "training.spec")
    expect_error(stub.OpenSession, pb.Open(space=SPACE, slots=["A"], max_bytes=1024),
                 grpc.StatusCode.INVALID_ARGUMENT, "training.messageLimit")
    opened = open_game(stub, ["A"])
    session = opened.session
    initial = stub.ResetBatch(reset(session, 1, opened.tokens), timeout=TIMEOUT)
    row = initial.rows[0]
    assert list(row.point.observation) == [0, 8, 7, 0, 10, 7, 0]
    assert row.point.reason == "initial" and row.point.at_us == row.point.ticks == 0
    assert list(row.point.mask) == [True] * 8
    trace = []
    for index, actions in enumerate(ACTIONS):
        result = stub.StepBatch(step(session, 2 + index, (row.token, actions)), timeout=TIMEOUT)
        row = result.rows[0]
        verify_point(row, index)
        trace.append(received(row))
    assert stub.CloseSession(pb.Close(session=session), timeout=TIMEOUT).released
    print("H6-A  seed=71 ticks=37 at_us=308333 terminal=victory")
    return trace


def prepare_42(stub, batch):
    session = batch.session
    start = stub.ResetBatch(reset(session, 38, batch.tokens), timeout=TIMEOUT)
    a, b, c = start.rows
    for n, actions in enumerate([[5, 1], [1, 0], [0, 0]], 39):
        b = stub.StepBatch(step(session, n, (b.token, actions)), timeout=TIMEOUT).rows[0]
    lost = step(session, 42, (a.token, [1, 0]), (b.token, [4, 0]), (c.token, [4, 1]))
    return lost


def check_batch(stub):
    batch = open_game(stub, ["A", "B", "C"])
    observer = open_game(stub, ["A"])
    session = batch.session
    lost = prepare_42(stub, batch)
    # The test adapter discards exactly this response after the host commits all three rows.
    future = stub.StepBatch.future(lost, timeout=TIMEOUT)
    key = pb.Query(session=session, request=42)
    deadline = time.monotonic() + TIMEOUT
    while True:
        try:
            pending = stub.GetResult(key, timeout=TIMEOUT)
            assert pending.status == "pending" and not pending.rows
            break
        except grpc.RpcError as exc:
            # RPC dispatch is concurrent, so a query can precede admission.
            if exc.details() != "training.missing" or time.monotonic() >= deadline:
                raise
    try:
        future.result(timeout=TIMEOUT)
    except grpc.RpcError as exc:
        assert exc.code() == grpc.StatusCode.UNAVAILABLE and exc.details() == "training.unavailable"
    else:
        raise AssertionError("The post-commit failure was not injected")
    recovered = stub.GetResult(key, timeout=TIMEOUT)
    assert [r.token.slot for r in recovered.rows] == ["A", "B", "C"]
    assert [r.status for r in recovered.rows] == ["ready", "terminal", "ready"]
    a, b, c = recovered.rows
    assert b.point.reason == "victory" and b.point.observation[4] == 0
    assert [r.point.ticks for r in recovered.rows] == [12, 1, 12]
    assert recovered == stub.StepBatch(lost, timeout=TIMEOUT)
    lost.rows[0].actions[0] = 0
    expect_error(stub.StepBatch, lost, grpc.StatusCode.ALREADY_EXISTS, "training.conflict")
    new = stub.ResetBatch(reset(session, 43, [b.token]), timeout=TIMEOUT).rows[0]
    assert (new.token.generation, new.token.episode, new.token.decision) == (2, 2, 0)
    assert stub.GetResult(key, timeout=TIMEOUT) == recovered
    print("H6-B  request=42 pending->recovered ordered=A,B,C decisions=2 terminal=1 reset=B")
    malformed = step(session, 44, (a.token, [1]), (c.token, [1, 0]))
    denied = stub.StepBatch(malformed, timeout=TIMEOUT)
    assert denied.status == "rejected" and denied.code == "training.shape"
    advance = step(session, 45, (a.token, [1, 0]), (b.token, [4, 0]), (c.token, [1, 0]))
    again = stub.StepBatch(advance, timeout=TIMEOUT)
    assert [r.token.decision for r in again.rows] == [2, 4, 2]
    assert [(r.token.slot, r.token.generation, r.token.episode, r.status) for r in again.rows] == [
        ("A", 1, 1, "ready"), ("B", 1, 1, "rejected"), ("C", 1, 1, "ready")]
    assert again.rows[1].code == "training.stale"
    valid = step(session, 46, (new.token, [1, 0]))
    assert stub.StepBatch(valid, timeout=TIMEOUT).rows[0].status == "ready"
    expect_error(stub.GetResult, key, grpc.StatusCode.OUT_OF_RANGE, "training.expired")
    expect_error(stub.StepBatch, lost, grpc.StatusCode.OUT_OF_RANGE, "training.expired")
    assert stub.CloseSession(pb.Close(session=session), timeout=TIMEOUT).released
    assert not stub.CloseSession(pb.Close(session=session), timeout=TIMEOUT).released
    expect_error(stub.GetResult, key, grpc.StatusCode.NOT_FOUND, "training.session")
    other = reset(observer.session, 1, observer.tokens)
    assert stub.ResetBatch(other, timeout=TIMEOUT).rows[0].status == "ready"
    assert stub.CloseSession(pb.Close(session=observer.session), timeout=TIMEOUT).released
    print("H6-C  conflict shape stale expired lost-session repeated-close isolated-session OK")
    return dict(request=recovered.request, rows=[received(r) for r in recovered.rows],
                reset=received(new), next=[r.token.decision for r in again.rows])


def check_open_limit(channel, stub, limit):
    request = pb.Open(space=SPACE, slots=["A", "B", "C", "D"], max_bytes=MAX_BYTES)
    assert request.ByteSize() == 192
    if limit == 277:
        expect_error(stub.OpenSession, request, grpc.StatusCode.INVALID_ARGUMENT, "training.messageLimit")
    else:
        # Check the original wire length before decoding drops default-valued fields.
        raw_open = channel.unary_unary("/everlight.training.v1.Environment/OpenSession",
                                       request_serializer=pb.Open.SerializeToString)
        wire = raw_open(request, timeout=TIMEOUT)
        assert len(wire) == limit
        opened = pb.Opened.FromString(wire)
        assert opened.max_bytes == limit and len(opened.tokens) == 4
        assert opened.limits.max_rows == 1
        key = pb.Query(session=opened.session, request=1)
        expect_error(stub.ResetBatch, reset(opened.session, 1, opened.tokens),
                     grpc.StatusCode.INVALID_ARGUMENT, "training.messageLimit")
        expect_error(stub.GetResult, key, grpc.StatusCode.NOT_FOUND, "training.missing")
        starts = []
        for i, token in enumerate(opened.tokens, 1):
            response = stub.ResetBatch(reset(opened.session, i, [token]), timeout=TIMEOUT)
            assert response.rows[0].token.generation == 1
            starts.append(response.rows[0].token)
        key.request = 5
        expect_error(stub.StepBatch, step(opened.session, 5, *[(t, [1, 0]) for t in starts]),
                     grpc.StatusCode.INVALID_ARGUMENT, "training.messageLimit")
        expect_error(stub.GetResult, key, grpc.StatusCode.NOT_FOUND, "training.missing")
        committed = stub.StepBatch(step(opened.session, 5, (starts[0], [1, 0])), timeout=TIMEOUT)
        assert committed.rows[0].token.decision == 1
        assert committed == stub.GetResult(key, timeout=TIMEOUT)
        assert stub.CloseSession(pb.Close(session=opened.session), timeout=TIMEOUT).released
    fresh = stub.OpenSession(pb.Open(space=SPACE, slots=["A"], max_bytes=MAX_BYTES), timeout=TIMEOUT)
    assert fresh.max_bytes == limit and len(fresh.tokens) == 1
    assert stub.CloseSession(pb.Close(session=fresh.session), timeout=TIMEOUT).released


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("port", type=int)
    parser.add_argument("--open-limit", type=int, choices=[277, 278])
    parser.add_argument("--trace", action="store_true")
    args = parser.parse_args()
    if not __debug__:
        raise RuntimeError("Do not disable Python assertions")
    options = [("grpc.enable_retries", 0),
               ("grpc.max_receive_message_length", MAX_BYTES),
               ("grpc.max_send_message_length", MAX_BYTES)]
    with grpc.insecure_channel(f"127.0.0.1:{args.port}", options=options) as channel:
        stub = services.EnvironmentStub(channel)
        if args.open_limit:
            return check_open_limit(channel, stub, args.open_limit)
        single = check_single(stub)
        batch = check_batch(stub)
        if args.trace:
            print(json.dumps(dict(single=single, batch=batch)))


if __name__ == "__main__":
    main()
