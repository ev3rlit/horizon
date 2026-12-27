"""Reload policies offline, or expose one read-only policy on loopback."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path

import grpc
import torch

from bundle import FrozenPolicy
from task import TASK, Task
import policy_pb2 as pb
import policy_pb2_grpc as rpc


class Recommender(rpc.RecommenderServicer):
    def __init__(self, policy):
        self.policy = policy

    def Recommend(self, request, context):
        if not request.request_id:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "missing request id")
        if (request.task != TASK or request.spec_sha256 != self.policy.task.spec_id
                or request.bundle_id != self.policy.identity):
            context.abort(grpc.StatusCode.FAILED_PRECONDITION, "policy version mismatch")
        try:
            action, = self.policy.act([dict(observation=request.observation, mask=request.mask)])
        except ValueError:
            context.abort(grpc.StatusCode.INVALID_ARGUMENT, "invalid public observation or mask")
        return pb.Recommendation(request_id=request.request_id, task=TASK,
                                 spec_sha256=request.spec_sha256,
                                 bundle_id=request.bundle_id, action=action)


def serve(policy, port):
    if not 0 <= port <= 65535:
        raise ValueError("invalid port")
    server = grpc.server(ThreadPoolExecutor(max_workers=1),
                         options=[("grpc.max_receive_message_length", 65536)])
    rpc.add_RecommenderServicer_to_server(Recommender(policy), server)
    bound = server.add_insecure_port(f"127.0.0.1:{port}")
    server.start()
    return server, f"127.0.0.1:{bound}"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spec", type=Path, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--bundle", type=Path)
    mode.add_argument("--verify", type=Path, help="training run with before/after subdirectories")
    parser.add_argument("--port", type=int, default=0)
    args = parser.parse_args()
    torch.set_num_threads(1)
    task = Task(args.spec)
    if args.verify:
        print(json.dumps({s: FrozenPolicy(args.verify / s, task).verify()
                          for s in ("before", "after")}))
    else:
        policy = FrozenPolicy(args.bundle, task)
        policy.verify()
        server, endpoint = serve(policy, args.port)
        print(json.dumps(dict(endpoint=endpoint, task=TASK, bundleId=policy.identity,
                              specSha256=task.spec_id)), flush=True)
        try:
            server.wait_for_termination()
        except KeyboardInterrupt:
            server.stop(0).wait()
