"""Rebuild a height field and metric normals. © swisstopo and © Kartverket.

Run after GDAL has projected the regional Copernicus grid. The 2 m source
is used only at authoring time. Nothing in the player fetches remote data.
"""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
import argparse
import gzip
import json
import os
import subprocess

import numpy as np
import rasterio
from rasterio.transform import from_bounds, from_origin
from rasterio.warp import reproject, Resampling

ROOT = Path('artifacts/relief')
ASSETS = Path('examples/studio/assets/alpine')
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('site', choices=['jungfrau', 'romsdalen'])
SITE = parser.parse_args().site
SWISS = SITE == 'jungfrau'
SOURCE = 'swiss' if SWISS else 'nhm'
CACHE = Path(os.getenv(SOURCE.upper() + '_CACHE', ROOT / SOURCE))
# East/south on the world grid, then the NW corner of the 14 km mosaic.
CENTER = (2800, 760) if SWISS else (590, 420)
NW = (2635000, 1164000) if SWISS else (429500, 6934500)
EPSG = 2056 if SWISS else 25832
SPAN = 500 if SWISS else 1750
PREFIX = ('https://data.geo.admin.ch/ch.swisstopo.swissalti3d/' if SWISS else
          'https://hoydedata.no/arcgis/rest/services/NHM_DTM_25832/ImageServer/exportImage?')
EXTENT = 13600
SIZE = 4096
SCALE = EXTENT / SIZE


def acquire(item):
    key, source = item
    path = CACHE / (key + '.tif')
    url = source['url']
    if not url.startswith(PREFIX):
        raise ValueError('Unexpected tile URL: ' + key)
    if not path.is_file():
        data = subprocess.check_output(['curl', '-fsSL', '--retry', '3', url])
        path.write_bytes(data)
    x, y = (int(i) for i in key.split('-'))
    if SWISS:
        x, y = x*1000, y*1000
    y += 2*SPAN
    with rasterio.open(path) as tile:
        assert tile.crs.to_epsg() == EPSG and tile.shape == (SPAN, SPAN)
        assert tile.transform == from_origin(x, y, 2, 2)
        pixels = tile.read(1, masked=True).filled(np.nan)
    # An ImageServer export can update its TIFF metadata without changing
    # the elevations. Pin the float samples, extent and CRS of each export.
    raw = path.read_bytes() if SWISS else pixels.astype('<f4').tobytes()
    if sha256(raw).hexdigest() != source['hash']:
        raise ValueError('Wrong source checksum: ' + key)
    return (NW[1]-y)//2, (x-NW[0])//2, pixels


def load_tiles():
    CACHE.mkdir(parents=True, exist_ok=True)
    records = json.loads((ASSETS / (SOURCE + '.json')).read_text())
    h = np.full((7000, 7000), np.nan, dtype='float32')
    with ThreadPoolExecutor(max_workers=4) as workers:
        for i, j, values in workers.map(acquire, records.items()):
            h[i:i+SPAN, j:j+SPAN] = values
    assert np.isfinite(h).all() and h.min() > -5 and h.max() < 4300
    return h


def survey(base):
    x, z = CENTER
    r = EXTENT / 2
    # Raster rows advance south. World +Z also points south.
    transform = from_bounds(x-r, -z-r, x+r, -z+r, SIZE, SIZE)
    heights = np.full((SIZE, SIZE), np.nan, dtype='float32')
    reproject(load_tiles(), heights, src_crs=f'EPSG:{EPSG}',
              src_transform=from_origin(*NW, 2, 2),
              dst_transform=transform, dst_crs=base.crs, dst_nodata=np.nan,
              resampling=Resampling.cubic, ERROR_THRESHOLD=0)
    assert np.isfinite(heights).all()
    return heights, transform


def mesh(base, h, transform):
    # Both end points belong to the mesh. Feather across 480 m inside the
    # local patch so the two vertical datums never create an artificial lip.
    n = 2049
    step = 32000 / (n - 1)
    target = from_origin(-16000-step/2, 16000+step/2, step, step)
    def sample(source, matrix):
        result = np.zeros((n, n), dtype='float32')
        reproject(source, result, src_crs=base.crs, dst_crs=base.crs,
                  src_transform=matrix, dst_transform=target,
                  resampling=Resampling.cubic)
        return result
    broad, fine = sample(base.read(1), base.transform), sample(h, transform)
    u = np.linspace(-16000, 16000, n, dtype='float32')
    dist = np.maximum(abs(u-CENTER[0]), abs(u[:, None]-CENTER[1]))
    t = np.clip((EXTENT/2 - 32 - dist) / 480, 0, 1)
    assert np.all(fine[t > 0] > (-10 if not SWISS else 0))
    y = broad + (fine-broad) * t*t * (3-2*t)
    assert y.min() > (-40 if not SWISS else 0) and y.max() < 4300
    packed = np.rint((y + 1024)*8).astype('<u2').tobytes()
    out = Path(f'examples/studio/worlds/relief/{SITE}.r16.gz')
    out.write_bytes(gzip.compress(packed, compresslevel=9, mtime=0))
    print(out, 'm', y.min(), y.max(), 'raw', sha256(packed).hexdigest())


def surface(h):
    # Upper hemisphere stereographic projection preserves grazing slopes.
    # Blue carries a signed concavity at three radii, independent of sunlight.
    dz, dx = np.gradient(h, SCALE)
    denom = 1 + np.sqrt(dx*dx + dz*dz + 1)
    data = np.empty((SIZE, SIZE, 3), dtype=np.uint8)
    data[:, :, 0] = np.rint(127.5 - 127*dx/denom)
    data[:, :, 1] = np.rint(127.5 - 127*dz/denom)
    curvature = np.zeros_like(h)
    for r, weight in [(1, 0.48), (5, 0.32), (22, 0.20)]:
        v, c = h[r:-r, r:-r], curvature[r:-r, r:-r]
        surrounding = (h[r*2:, r:-r] + h[:-2*r, r:-r] +
                       h[r:-r, r*2:] + h[r:-r, :-2*r]) * .25
        c += (surrounding - v) * (weight / (SCALE*r))
    data[:, :, 2] = np.rint(127.5 + 127*np.tanh(curvature*6.5))
    target = ASSETS / f'{SITE}.jpg'
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo',
                    '-pixel_format', 'rgb24', '-s', f'{SIZE}x{SIZE}', '-i', 'pipe:0',
                    '-frames:v', '1', '-pix_fmt', 'yuvj444p', '-q:v', '2',
                    '-threads', '1', str(target)], check=True, input=data.tobytes())
    print(target, 'm', SCALE, sha256(target.read_bytes()).hexdigest())


if __name__ == '__main__':
    with rasterio.open(ROOT / f'{SITE}.tif') as regional:
        heights, placement = survey(regional)
        mesh(regional, heights, placement)
        surface(heights)
