"""Audit the saved linear light passes without the engine's film or PNG code."""

import argparse
from array import array
from hashlib import sha256
import json
import math
from pathlib import Path
import sys


def load(root, name, stats):
    p = root / (name + ".pfm")
    assert sha256(p.read_bytes()).hexdigest() == stats["files"][p.name], p
    data = array("f")
    with p.open("rb") as f:
        assert f.readline().strip() == b"PF"
        w, h = map(int, f.readline().split())
        assert (w, h) == (stats["width"], stats["height"])
        assert float(f.readline()) == -1
        data.fromfile(f, w * h * 3)
        assert not f.read()
    if sys.byteorder == "big":
        data.byteswap()
    return data


def audit(folder):
    report = json.loads((folder / "report.json").read_bytes())["winter"]
    root = folder / "winter-path"
    raw = (root / "stats.json").read_bytes()
    stats = json.loads(raw)
    light = report["light"]
    assert stats["scene"] == report["scene"] == sha256((folder / "level.json").read_bytes()).hexdigest()
    assert sha256(raw).hexdigest() == light["stats"] and light["spp"] == stats["spp"]
    assert stats["source"] == light["source"] and stats["mode"] == "path"
    w, h = stats["width"], stats["height"]
    assert stats["rays"]["camera"] == w * h * stats["spp"]
    assert stats["nonFinite"] == 0
    names = ("radiance", "direct", "indirect", "emission")
    layers = {k: load(root, k, stats) for k in names}
    peak = 0
    for total, direct, indirect, visible in zip(*layers.values(), strict=True):
        assert total >= 0 and direct >= 0 and indirect >= 0 and visible >= 0
        error = abs(total - (direct + indirect + visible)) / max(total, 1)
        assert math.isfinite(error) and error <= 2e-7
        peak = max(peak, error)
    assert abs(peak - light["peak"]) < 1e-14
    ratios = {}
    for region, ref in light["regions"].items():
        x0, y0, x1, y1 = ref["rect"]
        assert 0 <= x0 < x1 <= w and 0 <= y0 < y1 <= h
        # PFM starts at the bottom left, the UI measures from the top left.
        rows = range(h - y1, h - y0)
        energy = {
            k: math.fsum(
                0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
                for row in rows
                for i in range(3 * (row * w + x0), 3 * (row * w + x1), 3)
            )
            for k, data in layers.items()
        }
        ratios[region] = {k: energy[k] / energy["radiance"] for k in names[1:]}
        for name, value in ratios[region].items():
            assert abs(value - ref[name]) < 1e-10, (region, name)
    return dict(stats=light["stats"], pixels=w * h, maxScaledError=peak, fractions=ratios)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder", type=Path, default=Path("artifacts/reference/polar-relay"))
    folder = parser.parse_args().folder
    result = audit(folder)
    (folder / "light-check.json").write_text(json.dumps(result, indent=2) + "\n")
    print(result["pixels"], "pixels checked, peak scaled error", result["maxScaledError"])
    for section, values in result["fractions"].items():
        print(section, f"{values['indirect']:.2%}", "indirect")
