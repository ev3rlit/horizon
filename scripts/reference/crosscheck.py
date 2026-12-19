"""Optional independent audit of the stored images with FFmpeg and NumPy."""
import json
import math
from pathlib import Path
import subprocess

import numpy as np

ROOT = Path("artifacts/reference/validation")
Y = np.array([0.2126, 0.7152, 0.0722])


def decode(path):
    raw = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(path), "-frames:v", "1",
        "-pix_fmt", "gbrpf32le", "-f", "rawvideo", "-",
    ])
    image = np.frombuffer(raw, "<f4").reshape(3, 180, 320)[[2, 0, 1]].transpose(1, 2, 0)
    np.testing.assert_equal(np.isfinite(image).all(), True)
    return image.astype(np.float64)


def floor_oracle():
    # Projected solid angle via a spherical polygon's boundary integral, without
    # point sampling on the light. Average 8 x 8 subpixels within each floor pixel.
    y, x = np.mgrid[135:163:0.125, 140:190:0.125] + 0.0625
    f = 90 / math.tan(math.radians(23.5))
    eye = np.array([1, 1.48, 4.2])
    gaze = np.array([-0.54, 1.04, -1.5]) - eye
    gaze /= np.linalg.norm(gaze)
    right = np.cross(gaze, [0, 1, 0])
    right /= np.linalg.norm(right)
    up = np.cross(right, gaze)
    rays = f*gaze + (x-160)[..., None]*right + (90-y)[..., None]*up
    points = eye - (eye[1]/rays[..., 1])[..., None]*rays
    corners = np.array([[-2, 2.26, .65], [-2, 2.26, -.95],
                        [-1.52, 2.62, -.95], [-1.52, 2.62, .65]])
    edges = corners - points[..., None, :]
    ends = np.roll(edges, -1, axis=-2)
    normal = np.cross(edges, ends)
    length = np.linalg.norm(normal, axis=-1)
    angles = np.arctan2(length, (edges*ends).sum(axis=-1))
    projected = 0.5*np.abs((angles*normal[..., 1]/length).sum(axis=-1))
    return float(projected.mean()*0.8*([14, 10, 6.5] @ Y)/np.pi)


def audit():
    report = json.loads((ROOT / "report.json").read_text())
    dirs = [ROOT / "everlight" / str(row["seed"]) for row in report["everlight"]]
    cycles = np.stack([decode(ROOT / "cycles" / row["file"]) for row in report["cycles"]["runs"]])
    target = cycles.mean(axis=0)
    for row in report["convergence"]:
        name = "radiance.pfm" if row["spp"] == 1024 else f"spp-{row['spp']}.pfm"
        images = np.stack([decode(d / name) for d in dirs])
        errors = np.sqrt(np.mean((images-target)**2, axis=(1, 2, 3)))
        np.testing.assert_allclose(errors, row["rmse"], rtol=1e-10)
        np.testing.assert_allclose(errors.mean(), row["mean"], rtol=1e-10)
    for patch in report["patches"]:
        x, y, w, h = patch["rect"]
        for key, samples in [("everlight", images), ("cycles", cycles)]:
            values = (samples[:, y:y+h, x:x+w] @ Y).mean(axis=(1, 2))
            half = 2.3646242515927844*values.std(ddof=1)/math.sqrt(8)
            np.testing.assert_allclose(values, patch[key]["samples"], rtol=1e-10)
            np.testing.assert_allclose(half, patch[key]["half95"], rtol=1e-8)
    direct = np.stack([decode(d / "direct.pfm") for d in dirs])
    np.testing.assert_equal(direct[:, 127:139, 42:66], 0)
    measured = float((direct[:, 135:163, 140:190] @ Y).mean())
    expected = floor_oracle()
    np.testing.assert_allclose(measured, report["quadrature"]["measured"], rtol=1e-10)
    np.testing.assert_allclose(expected, report["quadrature"]["expected"], rtol=0.0001)
    np.testing.assert_allclose(measured, expected, rtol=0.01)
    print(f"FFmpeg + NumPy verified all seed errors and intervals. Floor {measured:.9f}, "
          f"projected solid angle integral {expected:.9f}.")


if __name__ == "__main__":
    audit()
