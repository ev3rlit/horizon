"""Bounded private observation and control streams. No environment RPC lives here."""
from collections import deque
from contextlib import closing
import hmac
import json
import os
from queue import Empty, Full, Queue
import re
import secrets
from threading import Condition, Event, Thread
from time import monotonic, perf_counter_ns

import grpc

from task import SPACE_ID, TASK, write_json
import monitor_pb2 as pb
from monitor_pb2_grpc import TrainingMonitorStub

IDENTITY = ("runId", "attemptId", "trainerId", "hostId")
LIMIT = 65536


class Interrupted(Exception):
    """Leave learn() without entering the normal post-training save path."""


def read_config(fd, task):
    with os.fdopen(fd, "rb") as file:
        raw = file.read(8193)
    if len(raw) > 8192:
        raise ValueError("monitor configuration too large")
    data = json.loads(raw)
    if (not re.fullmatch(r"127\.0\.0\.1:[0-9]{1,5}", data["address"])
            or not 0 < int(data["address"].split(":")[1]) <= 65535
            or not re.fullmatch("[0-9a-f]{64}", data["credential"])
            or not all(isinstance(data[key], str) and 0 < len(data[key]) <= 128 for key in IDENTITY)
            or data["task"] != TASK or data["spaceSha"] != SPACE_ID or data["specSha"] != task.spec_id):
        raise ValueError("invalid monitor registration")
    return data


def append(folder, name, row):
    with (folder / name).open("a", encoding="utf8") as file:
        file.write(json.dumps(row, separators=(",", ":"), allow_nan=False) + "\n")


def atomic(folder, name, value):
    temp = folder / (name + ".tmp")
    write_json(temp, value)
    temp.replace(folder / name)


class Journal:
    """Single writer and independent sender. File offsets are published after flush."""

    def __init__(self, folder, scope):
        self.path = folder / "trainer.ndjson"
        self.scope = scope
        self.cv = Condition()
        self.queue = deque()
        self.pending = self.seq = self.size = self.ack = 0
        self.max_bytes = self.max_events = self.sent_bytes = 0
        self.closing = self.done = False
        self.index = {}
        self.gaps = []
        self.writer = Thread(target=self._write, daemon=True)
        self.writer.start()

    def emit(self, kind, **fields):
        self.seq += 1
        event = dict(seq=self.seq, monotonicNs=str(perf_counter_ns()), kind=kind,
                     rolloutId=0, **self.scope, **fields)
        try:
            raw = json.dumps(event, allow_nan=False, separators=(",", ":")).encode()
        except (ValueError, TypeError):
            return
        if len(raw) + 16 > LIMIT:
            return
        with self.cv:
            if self.closing or len(self.queue) >= 128 or self.pending + len(raw) > 2 * 1024 * 1024:
                return
            self.queue.append((self.seq, raw))
            self.pending += len(raw)
            self.max_bytes = max(self.pending, self.max_bytes)
            self.max_events = max(len(self.queue), self.max_events)
            self.cv.notify_all()

    def _write(self):
        previous = 0
        try:
            with self.path.open("xb", buffering=0) as file:
                while True:
                    with self.cv:
                        self.cv.wait_for(lambda: self.queue or self.closing)
                        if not self.queue:
                            break
                        seq, raw = self.queue.popleft()
                        self.pending -= len(raw)
                    if len(self.index) >= 8192 or self.size + len(raw) + 1 > 32 * 1024 * 1024:
                        break
                    if file.write(raw + b"\n") != len(raw) + 1:
                        break
                    with self.cv:
                        if seq > previous + 1:
                            self.gaps.append([previous + 1, seq - 1])
                        self.index[seq] = (self.size, len(raw))
                        previous = seq
                        self.size += len(raw) + 1
                        self.cv.notify_all()
        except OSError:
            pass  # Optional evidence failures cannot cancel an environment request.
        finally:
            with self.cv:
                self.cv.wait_for(lambda: self.closing)
                if previous < self.seq:
                    self.gaps.append([previous + 1, self.seq])
                self.done = True
                self.cv.notify_all()

    def finish(self):
        with self.cv:
            self.closing = True
            self.cv.notify_all()
        self.writer.join(timeout=2)

    def messages(self, connection):
        sent = {}
        while not connection.stop.is_set():
            with self.cv:
                if connection.rewind:
                    connection.cursor = connection.rewind
                    connection.rewind = 0
                    sent.clear()
                seq = connection.cursor
                if not seq:
                    self.cv.wait(.1)
                    continue
                sent = {key: n for key, n in sent.items() if key > self.ack}
                if self.done and seq > self.seq and not sent:
                    yield_end = pb.Observation(end=pb.End(last_produced=self.seq, retained=len(self.index)))
                    location = None
                    gap = None
                else:
                    yield_end = None
                    location = self.index.get(seq)
                    gap = next((last for first, last in self.gaps if first <= seq <= last), None)
                    if (not location and not gap) or len(sent) >= 16:
                        self.cv.wait(.1)
                        continue
            if yield_end:
                yield yield_end
                return
            if gap:
                seq_end = gap
                message = pb.Observation(gap=pb.Gap(first=seq, last=gap, cause="not retained"))
            else:
                seq_end = seq
                with self.path.open("rb") as file:
                    file.seek(location[0])
                    raw = file.read(location[1])
                if len(raw) != location[1]:
                    return
                message = pb.Observation(event=pb.Event(seq=seq, json=raw))
            size = message.ByteSize()
            if sum(sent.values()) + size > 512 * 1024:
                with self.cv:
                    self.cv.wait(.05)
                continue
            sent[seq_end] = size
            self.sent_bytes += size
            connection.cursor = seq_end + 1
            yield message


class Connection:
    def __init__(self, config, stream):
        self.stream = stream
        self.secret = bytes.fromhex(config["credential"])
        self.nonce = secrets.token_hex(16)
        self.hello = pb.Hello(run_id=config["runId"], attempt_id=config["attemptId"],
                              trainer_id=config["trainerId"], host_id=config["hostId"],
                              task=config["task"], space_sha=config["spaceSha"], spec_sha=config["specSha"],
                              major=1, features=[stream], nonce=self.nonce, proof=self.proof("client"))
        self.stop = Event()
        self.cursor = self.rewind = 0
        self.last_server = monotonic()
        size = 8192 if stream == "Control" else LIMIT
        self.channel = grpc.insecure_channel(config["address"], options=[
            ("grpc.enable_retries", 0), ("grpc.use_local_subchannel_pool", 1),
            ("grpc.max_send_message_length", size), ("grpc.max_receive_message_length", size)])
        self.rpc = getattr(TrainingMonitorStub(self.channel), stream)

    def proof(self, side):
        return hmac.digest(self.secret, f"{side}/{self.stream}/{self.nonce}".encode(), "sha256")

    def responses(self, requests):
        result = self.rpc(requests)
        welcome = next(result).welcome
        if (welcome.major != 1 or welcome.minor != 0 or welcome.feature != self.stream
                or not hmac.compare_digest(welcome.proof, self.proof("server"))):
            raise ValueError("monitor handshake rejected")
        return welcome, result

    def close(self):
        self.stop.set()
        self.channel.close()


class Controls:
    """Apply at most one mutation inside the training thread, only at a safe point."""

    def __init__(self, scope):
        self.scope = scope
        self.cv = Condition()
        self.phase = "running"
        self.revision = 0
        self.row = -1
        self.update = 0
        self.place = "starting"
        self.ledger = {}
        self.pending = None
        self.outbox = None
        self.lost = None
        self.applied = []

    def state(self):
        return pb.State(phase=self.phase, revision=self.revision, safe_point=self.place,
                        last_buffered_row=self.row, last_successful_update=self.update)

    def send(self, message):
        if self.outbox is not None:
            try:
                self.outbox.put_nowait(message)
            except Full:
                self.disconnect()

    def disconnect(self):
        with self.cv:
            self.outbox = None
            if self.lost is None:
                self.lost = monotonic()
            self.cv.notify_all()

    def respond(self, cmd, status, remember=True):
        response = pb.Response(receipt=pb.Receipt(command_id=cmd.command_id, status=status,
                                                  state=self.state()))
        if remember:
            self.ledger[cmd.command_id] = cmd, response
        self.send(response)

    def receive(self, req):
        with self.cv:
            if req.HasField("ping"):
                self.send(pb.Response(pong=True))
                return
            if req.HasField("query"):
                if req.query in self.ledger:
                    self.send(self.ledger[req.query][1])
                else:
                    self.respond(pb.Command(command_id=req.query), "unknown", False)
                return
            cmd = req.command
            if (not cmd.command_id or len(cmd.command_id) > 128
                    or cmd.run_id != self.scope["runId"] or cmd.attempt_id != self.scope["attemptId"]
                    or cmd.trainer_id != self.scope["trainerId"]):
                self.respond(cmd, "failed", False)
                return
            previous = self.ledger.get(cmd.command_id)
            if previous:
                if previous[0] == cmd:
                    self.send(previous[1])
                else:
                    self.respond(cmd, "failed", False)
                return
            if self.phase in ("finished", "failed", "stopping"):
                self.respond(cmd, "expired")
                return
            allowed = ("pause", "stop") if self.phase == "running" else ("resume", "stop")
            if cmd.expected_revision != self.revision or self.pending or cmd.op not in allowed:
                self.respond(cmd, "failed")
                return
            self.pending = cmd
            self.respond(cmd, "accepted")
            self.cv.notify_all()

    def complete(self, phase):
        with self.cv:
            self.phase = phase
            self.place = "end"
            if self.pending:
                self.respond(self.pending, "expired" if phase == "finished" else "failed")
                self.pending = None
            self.send(pb.Response(state=self.state()))
            self.cv.notify_all()

    def boundary(self, place):
        with self.cv:
            self.place = place
            while True:
                if self.pending:
                    op = self.pending.op
                    self.phase = {"pause": "paused", "resume": "running", "stop": "stopping"}[op]
                    self.revision += 1
                    self.applied.append(dict(op=op, revision=self.revision, place=place, row=self.row))
                    self.respond(self.pending, "applied")
                    self.pending = None
                    self.send(pb.Response(state=self.state()))
                if self.phase == "stopping":
                    raise Interrupted("owner stopped training")
                if self.phase != "paused":
                    return
                if self.lost is not None and monotonic() - self.lost >= 30:
                    self.phase = "stopping"
                    raise Interrupted("controller unavailable while paused")
                self.cv.wait(.25)

class Monitor:
    def __init__(self, root, config):
        self.root = root
        self.folder = root / "editor"
        self.folder.mkdir(exist_ok=True)
        self.config = config
        self.scope = {key: config[key] for key in IDENTITY}
        self.controls = Controls(self.scope)
        self.journal = None if config.get("timingOnly") else Journal(self.folder, self.scope)
        self.stop = Event()
        self.threads = []
        self.timing = dict(rows=[], preparationNs=0, resetNs=0, updateNs=0, collectionNs=0,
                           buffered=0, saveNs=0)
        self.session = None
        if self.journal:
            for name in ("Observe", "Control"):
                thread = Thread(target=self._connect, args=(name,), daemon=True)
                self.threads.append(thread)
                thread.start()

    def _connect(self, name):
        while not self.stop.is_set():
            try:
                with closing(Connection(self.config, name)) as conn:
                    if name == "Observe":
                        self._observe(conn)
                    else:
                        self._control(conn)
            except (ValueError, grpc.RpcError, StopIteration):
                pass
            finally:
                if name == "Control":
                    self.controls.disconnect()
            if name == "Observe" and self.journal.done and self.journal.ack == self.journal.seq:
                return
            self.stop.wait(.2)

    def _observe(self, conn):
        journal = self.journal

        def outgoing():
            yield pb.Observation(hello=conn.hello)
            yield from journal.messages(conn)

        welcome, responses = conn.responses(outgoing())
        with journal.cv:
            journal.ack = welcome.ack_through
            conn.cursor = journal.ack + 1
            journal.cv.notify_all()
        for response in responses:
            with journal.cv:
                if response.HasField("ack"):
                    journal.ack = max(journal.ack, response.ack)
                elif response.HasField("replay"):
                    conn.rewind = response.replay.first
                journal.cv.notify_all()
            if self.stop.is_set():
                break

    def _control(self, conn):
        box = Queue(maxsize=16)
        ctl = self.controls

        def outgoing():
            yield pb.Response(hello=conn.hello)
            while not conn.stop.is_set():
                if monotonic() - conn.last_server > 3:
                    self.controls.disconnect()
                    return
                if self.stop.is_set() and box.empty():
                    return
                try:
                    yield box.get(timeout=.1)
                except Empty:
                    continue

        _, responses = conn.responses(outgoing())
        with ctl.cv:
            ctl.outbox = box
            ctl.lost = None
            ctl.send(pb.Response(state=ctl.state()))
            ctl.cv.notify_all()
        for message in responses:
            conn.last_server = monotonic()
            if ctl.outbox is not box:
                break
            ctl.receive(message)

    def emit(self, kind, **fields):
        if self.journal:
            self.journal.emit(kind, policyRevision=self.controls.update,
                              normRevision=self.timing["buffered"] // 4 + 1, **fields)

    def opened(self, session):
        self.session = session
        append(self.folder, "hosts.ndjson", dict(self.scope, kind="opened", session=session))

    def closed(self, counters):
        append(self.folder, "hosts.ndjson", dict(self.scope, kind="closed", session=self.session,
                                               **counters))

    def finish(self):
        journal = self.journal
        if journal:
            journal.finish()
            self.threads[0].join(timeout=1)
        self.stop.set()
        for thread in self.threads:
            thread.join(timeout=.5)
        atomic(self.folder, "timing.json", self.timing)
        end = dict(self.scope, phase=self.controls.phase, applied=self.controls.applied,
                   buffered=self.timing["buffered"], updates=self.controls.update)
        if journal:
            end.update(lastProduced=journal.seq, ackThrough=journal.ack, gaps=journal.gaps,
                       retained=len(journal.index), maxBytes=journal.max_bytes, maxEvents=journal.max_events,
                       sentBytes=journal.sent_bytes, writerClosed=journal.done)
        atomic(self.folder, "trainer-end.json", end)
