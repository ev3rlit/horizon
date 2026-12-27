"""Training session transport. By default a trusted controller owns both arena seats."""

import logging
import math
import time
from collections import Counter

import grpc
import training_pb2 as pb
from training_pb2_grpc import EnvironmentStub

SEATS = ("blue", "red")
FIELDS = (["hp", "energy"] +
          [f"e{i}.{field}" for i in range(4) for field in ("x", "y", "hp")] +
          ["hits", "valid0", "valid1", "valid2", "valid3"])
DIRECTIONS = dict(idle=(0, 0), e=(1, 0), ne=(1, 1), n=(0, 1), nw=(-1, 1),
                  w=(-1, 0), sw=(-1, -1), s=(0, -1), se=(1, -1))
SKILLS = ("wait", "attack", "dash")
ACTIONS = [f"{d}.{s}" for d in DIRECTIONS for s in SKILLS]
SPACE = pb.Space(protocol=1, task="arena-v1",
                 fields=[f"{s}.{f}" for s in SEATS for f in FIELDS],
                 seats=[pb.Seat(name=s, actions=ACTIONS) for s in SEATS])
MAX_BYTES = 4 * 1024 * 1024
TIMEOUT = 15


def view(point, seat):
    """Copy only a single seat's observation and allowed mask."""
    i = SEATS.index(seat)
    return (point.observation[i * len(FIELDS):(i + 1) * len(FIELDS)],
            point.mask[i * len(ACTIONS):(i + 1) * len(ACTIONS)])


def rule(obs, allowed):
    if allowed[1]:
        return 1
    if not obs[15]:
        return 0
    direction = tuple((x > 0) - (x < 0) for x in obs[2:4])
    return 3 * list(DIRECTIONS.values()).index(direction)


class Wire:
    """Count protobuf payload bytes and codec time inside the real gRPC calls."""

    def __init__(self, endpoint):
        host, _, port = endpoint.partition(":")
        if host != "127.0.0.1" or not port.isdigit() or not 0 < int(port) < 65536:
            raise ValueError("expected 127.0.0.1:PORT")
        self.stats = Counter()
        self.endpoint = endpoint
        self.channel = self._connect()

    def _connect(self):
        return grpc.insecure_channel(self.endpoint, options=[
            ("grpc.enable_retries", 0),
            ("grpc.max_receive_message_length", MAX_BYTES),
            ("grpc.max_send_message_length", MAX_BYTES),
        ])

    def reconnect(self):
        self.channel.close()
        self.channel = self._connect()
        self.stats["reconnects"] += 1

    def unary_unary(self, method, request_serializer, response_deserializer, **kwargs):
        name = method.rsplit("/", 1)[-1]

        def encode(message):
            start = time.perf_counter()
            body = request_serializer(message)
            self.stats["protobufMs"] += (time.perf_counter() - start) * 1000
            self.stats["sendBytes"] += len(body)
            self.stats[name + "SendBytes"] += len(body)
            self.stats[name] += 1
            return body

        def decode(body):
            start = time.perf_counter()
            message = response_deserializer(body)
            self.stats["protobufMs"] += (time.perf_counter() - start) * 1000
            self.stats["receiveBytes"] += len(body)
            self.stats[name + "ReceiveBytes"] += len(body)
            return message

        return self.channel.unary_unary(method, encode, decode, **kwargs)


def arena_point(point, token, previous):
    if token.decision == 0:
        return point.reason == "initial"
    return (point.reason in ("decision", "victory", "defeat", "draw", "limit")
            and 1 <= point.ticks <= 12 and point.at_us > previous.at_us)


class Session:
    """Batch by slot on one reusable channel. Never retry an uncertain mutation."""

    def __init__(self, endpoint, slots, *, space=SPACE, validate_point=arena_point):
        self.space = space
        self.mask_width = sum(len(seat.actions) for seat in space.seats)
        self.validate_point = validate_point
        self.slots = tuple(slots)
        self.wire = Wire(endpoint)
        self.stub = EnvironmentStub(self.wire)
        self.session = None
        self.pending = None
        try:
            self.reopen()
        except BaseException:
            self.close()
            raise

    def reopen(self):
        # ResetBatch accepts fresh or finished slots only. Gym may explicitly
        # abandon a live episode. Fence that entire session, reusing the channel.
        self.release()
        opened = self.stub.OpenSession(
            pb.Open(space=self.space, slots=self.slots, max_bytes=MAX_BYTES), timeout=TIMEOUT)
        self.session = opened.session
        if (opened.space != self.space or not self.session or not 0 < opened.max_bytes <= MAX_BYTES
                or not opened.limits.max_rows
                or list(opened.tokens) != [pb.Token(slot=s) for s in self.slots]):
            raise RuntimeError("incompatible training specification")
        self.max_rows = opened.limits.max_rows
        self.tokens = {t.slot: t for t in opened.tokens}
        self.points = {}
        self.request = 0

    def release(self):
        if self.pending:
            self.pending[1].cancel()
            self.pending = None
        if self.session:
            session, self.session = self.session, None
            reply = self.stub.CloseSession(pb.Close(session=session), timeout=TIMEOUT)
            if not reply.released:
                raise RuntimeError("session already lost")

    def close(self):
        try:
            self.release()
        finally:
            self.wire.channel.close()

    def __enter__(self):
        return self

    def __exit__(self, _kind, error, _traceback):
        try:
            self.close()
        except Exception as cleanup:
            if error is None:
                raise
            # A lost lease can fail both GetResult and CloseSession. Preserve
            # the original gRPC status for the caller.
            note = f"{self.space.task.split('-', 1)[0]} cleanup failed: {cleanup}"
            if hasattr(error, "add_note"):
                error.add_note(note)
            else:  # Python 3.10 still supports the standalone gRPC client.
                logging.getLogger(__name__).warning(note)

    def reset(self, seeds):
        rows = [pb.ResetRow(token=self.tokens[k], seed=v) for k, v in seeds.items()]
        self._start(pb.Reset, self.stub.ResetBatch, rows)
        return self.receive()

    def submit(self, actions):
        rows = [pb.StepRow(token=self.tokens[k], actions=v) for k, v in actions.items()]
        self._start(pb.Step, self.stub.StepBatch, rows)

    def step(self, actions):
        self.submit(actions)
        return self.receive()

    def _start(self, message, method, rows):
        if self.pending or not self.session or not 0 < len(rows) <= self.max_rows:
            raise ValueError("session not ready or batch outside negotiated bounds")
        self.request += 1
        req = message(session=self.session, request=self.request, rows=rows)
        start = time.perf_counter()
        self.pending = (req, method.future(req, timeout=TIMEOUT), start)

    def _recover(self, request):
        key = pb.Query(session=request.session, request=request.request)
        deadline = time.monotonic() + TIMEOUT
        # Replace only the transport. Reopening a session would invalidate
        # the request ledger, tokens and any committed terminal observation.
        self.wire.reconnect()
        self.stub = EnvironmentStub(self.wire)
        while (remaining := deadline - time.monotonic()) > 0:
            # Missing, expired or lost results propagate. Never retry a write.
            batch = self.stub.GetResult(key, timeout=remaining, wait_for_ready=True)
            if batch.session != key.session or batch.request != key.request:
                raise RuntimeError("unrelated recovery result")
            if batch.status != "pending":
                return batch
            time.sleep(min(.01, remaining))
        raise TimeoutError("unresolved training batch")

    def receive(self):
        if not self.pending:
            raise RuntimeError("no pending batch")
        req, future, start = self.pending
        try:
            batch = future.result()
        except grpc.RpcError as exc:
            if exc.code() not in (grpc.StatusCode.UNAVAILABLE, grpc.StatusCode.DEADLINE_EXCEEDED):
                raise
            batch = self._recover(req)
        self.wire.stats["rpcMs"] += (time.perf_counter() - start) * 1000
        if (batch.session != self.session or batch.request != req.request
                or batch.status != "completed" or len(batch.rows) != len(req.rows)):
            raise RuntimeError(f"invalid batch {req.request} {batch.code}")
        # Validate the exact slot set before publication. Return rows in request
        # order even when a worker group finishes out of order.
        ordered = [r.token.slot for r in req.rows]
        received = {r.token.slot: r for r in batch.rows}
        if len(received) != len(ordered) or set(ordered) != received.keys():
            raise RuntimeError(f"invalid slots for request {req.request}")
        if ordered != list(received):
            batch = pb.Batch(session=batch.session, request=batch.request, status=batch.status,
                             code=batch.code, rows=[received[slot] for slot in ordered])
        reset = isinstance(req, pb.Reset)
        for old, row in zip(req.rows, batch.rows, strict=True):
            t, p = old.token, row.point
            expected = pb.Token(slot=t.slot, generation=t.generation + reset,
                                episode=t.episode + reset, decision=0 if reset else t.decision + 1)
            if row.status not in ("ready", "terminal"):
                raise RuntimeError(f"{t.slot} request {req.request} {row.status} {row.code}")
            if (row.token != expected or len(p.observation) != len(self.space.fields)
                    or len(p.mask) != self.mask_width or not math.isfinite(p.reward)
                    or any(not -1 <= x <= 1 for x in p.observation)
                    or (p.reason == "initial") != reset
                    or (row.status == "ready") != (p.reason in ("initial", "decision"))
                    or (reset and (p.ticks or p.at_us or p.reward))
                    or not self.validate_point(p, expected, self.points.get(t.slot))):
                raise RuntimeError(f"invalid transition for {t.slot} request {req.request}")
        # Only publish a complete, validated batch to the learner. On failure
        # keep the session fenced until the caller closes or abandons it.
        self.pending = None
        for row in batch.rows:
            self.tokens[row.token.slot] = row.token
            self.points[row.token.slot] = row.point
        return batch
