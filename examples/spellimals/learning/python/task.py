"""Shared, byte-exact task definition exported by Spellimals."""
from hashlib import sha256
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(HERE / "generated"))
TASK = "spellimals-draft-v1"
SPACE_ID = "9c8f56595e97aedaae6b9704d87f57d918307d2291e0d0a2012516875171b1a5"
SLOTS = ("A", "B", "C", "D")


def allocation(start, episodes):
    if episodes % len(SLOTS):
        raise ValueError("must fill all four slots")
    return {slot: list(range(start + i, start + episodes, len(SLOTS)))
            for i, slot in enumerate(SLOTS)}


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, separators=(",", ":"), allow_nan=False) + "\n",
                    encoding="utf8")


class Task:
    def __init__(self, root):
        self.root = root
        space = root / "space.json"
        if digest(space) != SPACE_ID:
            raise ValueError("incompatible v1 space or field/action order")
        self.space = json.loads(space.read_bytes())
        self.width = len(self.space["fields"])
        self.actions = len(self.space["seats"][0]["actions"])
        spec = root / "spec.json"
        self.spec_id = digest(spec)
        self.spec = json.loads(spec.read_bytes())
        s = self.spec
        if (s["task"] != TASK or s["space_sha256"] != SPACE_ID or s["mask"] != "true=allowed"
                or s["transform"] != 1 or s["terminal"] != 1
                or s["weights"] != [0, 0, .1, .1, .1, 1]
                or len(s["game_sha256"]) != 64 or len(s["cards"]) != 101):
            raise ValueError("incompatible game, transform, mask or weights")
