"""Time actual Python gRPC StepBatch calls. Keep all game data on the RPC channel."""

import json
import resource
import sys
from pathlib import Path
from time import perf_counter_ns

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "training"))
from client import (ACTIONS, MAX_BYTES, TIMEOUT, grpc, open_game, pb,
                    reset, services, step, verify_point)


def run(endpoint, environments, batch, warmups, games):
    options = [("grpc.enable_retries", 0), ("grpc.max_receive_message_length", MAX_BYTES),
               ("grpc.max_send_message_length", MAX_BYTES)]
    with grpc.insecure_channel(endpoint, options=options) as channel:
        stub = services.EnvironmentStub(channel)
        slots = list("ABCD"[:environments])
        opened = open_game(stub, slots)
        session = opened.session
        tokens = list(opened.tokens)
        request = 0
        samples = []
        timing = {}

        def encode(message):
            start = perf_counter_ns()
            data = message.SerializeToString()
            timing.update(encodeNs=perf_counter_ns() - start, sent=len(data))
            return data

        def decode(data):
            start = perf_counter_ns()
            message = pb.Batch.FromString(data)
            timing.update(decodeNs=perf_counter_ns() - start, received=len(data))
            return message

        # Same unary method and codecs as the generated stub, instrumented at both ends.
        call = channel.unary_unary("/everlight.training.v1.Environment/StepBatch",
                                   request_serializer=encode, response_deserializer=decode)
        for begin in range(0, warmups + games, environments):
            request += 1
            initial = stub.ResetBatch(reset(session, request, tokens), timeout=TIMEOUT)
            assert len(initial.rows) == environments
            tokens = [row.token for row in initial.rows]
            for index, actions in enumerate(ACTIONS):
                for pos in range(0, environments, batch):
                    request += 1
                    pairs = [(t, actions) for t in tokens[pos:pos + batch]]
                    message = step(session, request, *pairs)
                    timing = {}
                    start = perf_counter_ns()
                    reply = call(message, timeout=TIMEOUT)
                    elapsed = perf_counter_ns() - start
                    assert reply.request == request and reply.status == "completed"
                    assert [r.token.slot for r in reply.rows] == slots[pos:pos + batch]
                    assert len(timing) == 4
                    if begin >= warmups:
                        samples.append(dict(request=request, elapsedNs=elapsed, **timing))
                    for offset, row in enumerate(reply.rows):
                        verify_point(row, index)
                        assert row.token.decision == index + 1
                        tokens[pos + offset] = row.token
        assert stub.CloseSession(pb.Close(session=session), timeout=TIMEOUT).released
        assert len(samples) * batch == games * 4
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        print(json.dumps(dict(samples=samples, pythonMiB=rss / (2**20 if sys.platform == "darwin" else 1024))))


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Do not disable assertions")
    run(sys.argv[1], *map(int, sys.argv[2:]))
