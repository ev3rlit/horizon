"""Fetch or verify the pinned Poly Haven model. No network during normal renders."""

import argparse
import hashlib
import json
from pathlib import Path
import urllib.request

ASSETS = Path(__file__).resolve().parents[3] / "examples/studio/assets/polar-relay"
SOURCE = json.loads((ASSETS / "aircon-source.json").read_bytes())
ORIGINAL = "exterior_aircon_unit_2k.blend"


def check(directory, fetch=False):
    for entry in SOURCE["files"]:
        name = Path(entry["path"])
        if name.is_absolute() or ".." in name.parts:
            raise ValueError(f"Unsafe source path: {name}")
        path = directory / name
        if fetch and not path.exists():
            if not entry["url"].startswith("https://dl.polyhaven.org/file/ph-assets/Models/"):
                raise ValueError("Expected a Poly Haven model URL")
            request = urllib.request.Request(
                entry["url"],
                headers={"User-Agent": "EverlightEngine/0.2 (https://github.com/ev3rlit/horizon)"},
            )
            with urllib.request.urlopen(request, timeout=90) as response:
                data = response.read(entry["bytes"] + 1)
        else:
            data = path.read_bytes()
        if len(data) != entry["bytes"] or hashlib.sha256(data).hexdigest() != entry["sha256"]:
            raise ValueError(f"Unexpected asset bytes: {name}")
        if fetch and not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as output:
                output.write(data)
    return (directory / ORIGINAL).resolve()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--fetch", action="store_true", help="Download missing originals from Poly Haven")
    args = parser.parse_args()
    print("Verified", len(SOURCE["files"]), "files for", check(args.directory, args.fetch))
