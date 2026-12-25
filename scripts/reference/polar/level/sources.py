"""Fetch missing authoring sources, or verify the pinned local cache offline."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
from time import sleep
from urllib.request import Request, urlopen

ASSETS = Path(__file__).resolve().parents[4] / "examples/studio/assets/polar-relay"
MANIFEST = json.loads((ASSETS / "level-sources.json").read_bytes())
CACHE = Path("artifacts/reference/polar-relay/sources")


def verify(directory, fetch=False):
    total = count = 0
    for name, asset in MANIFEST["assets"].items():
        for path, item in asset["files"].items():
            relative = Path(name) / path
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError(relative)
            target = directory / relative
            if not target.exists() and fetch:
                url = item["url"]
                if not url.startswith("https://dl.polyhaven.org/file/ph-assets/"):
                    raise ValueError(url)
                request = Request(
                    url,
                    headers={"User-Agent": "EverlightEngine/0.2 (https://github.com/ev3rlit/horizon)"},
                )
                sleep(0.5)
                with urlopen(request, timeout=120) as response:
                    data = response.read(item["bytes"] + 1)
            else:
                data = target.read_bytes()
            if len(data) != item["bytes"] or sha256(data).hexdigest() != item["sha256"]:
                raise ValueError(f"Unexpected bytes for {target}")
            if not target.exists():
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("xb") as dest:
                    dest.write(data)
            count += 1
            total += len(data)
    return {"assets": len(MANIFEST["assets"]), "files": count, "bytes": total}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=CACHE)
    parser.add_argument("--fetch", action="store_true", help="Get missing files from Poly Haven")
    args = parser.parse_args()
    print("Verified", verify(args.directory, args.fetch))
