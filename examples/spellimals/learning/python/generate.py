"""Generate application gRPC bindings from the checked-out definitions."""
from pathlib import Path

from grpc_tools import protoc

HERE = Path(__file__).resolve().parent
HOSTING = HERE.parents[3] / "packages" / "hosting-grpc"
EDITOR = HOSTING.parent / "editor" / "scripts" / "rl"
OUT = HERE / "generated"

if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    raise SystemExit(protoc.main([
        "protoc", f"-I{HERE}", f"-I{HOSTING}", f"-I{EDITOR}", f"--python_out={OUT}",
        f"--grpc_python_out={OUT}", "training.proto", "policy.proto", "monitor.proto",
    ]))
