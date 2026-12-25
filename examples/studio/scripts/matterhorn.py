"""Bake the Matterhorn elevation grids, without any colour or normal map.

uv run --with rasterio==1.4.4 examples/studio/scripts/matterhorn.py
Sources and redistribution notice in examples/studio/worlds/relief/NOTICE.txt.
"""
import gzip
import json
import os
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen

import numpy as np
import rasterio
from rasterio.merge import merge
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling

CACHE = Path(os.getenv('RELIEF_CACHE', 'artifacts/relief'))
TILES = {
    'N45_00_E007_00': '638c155dd9a5f0b7ee818146def740093da33cee4606071b2bbf7ce3fa00ab95',
    'N45_00_E008_00': '02fac5d646f443f4f288a3d59b4cb995300e1c4fcbe4b5c1c6078a165a3d9ad4',
    'N46_00_E007_00': '426e3d1492d94e4f23d444843f852ff5be675da5c4c14e661b5642006864047d',
    'N46_00_E008_00': '47769664394ee1ff3b51f5c1b43a3441d7f7bce8d086d0ed2f3a892b895fae3e',
}


def acquire(key, digest, *, summit=False):
    if summit:
        name = 'swissalti3d_2024_' + key
        url = f'https://data.geo.admin.ch/ch.swisstopo.swissalti3d/{name}/{name}_2_2056_5728.tif'
        path = CACHE / 'swiss' / (key + '.tif')
    else:
        name = 'Copernicus_DSM_COG_10_' + key + '_DEM'
        path = CACHE / (key + '.tif')
        url = f'https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif'
    if not path.is_file():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urlopen(url, timeout=90) as response:
            data = response.read(1572864 if summit else 50000000)
        if sha256(data).hexdigest() != digest:
            raise ValueError('Wrong download checksum: ' + key)
        path.write_bytes(data)
    if sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError('Wrong cached checksum: ' + key)
    return path


CRS = '+proj=aeqd +lat_0=46 +lon_0=7.7 +datum=WGS84 +units=m +no_defs'


def summit_patch(heights, transform):
    records = json.loads(Path('examples/studio/assets/alpine/matterhorn.json').read_text())
    tiles = [acquire(*item, summit=True) for item in records.items()]
    summit, origin = merge(tiles)
    assert summit.shape == (1, 1000, 1000) and summit.min() > 2500 and summit.max() < 4500
    # Fade over 200 metres at the surveyed boundary, in the source CRS.
    # Reproject heights and mask together so the contact cannot drift.
    u = np.arange(1000, dtype=np.float32) + 0.5
    edge = np.minimum(u, 1000-u)
    t = np.clip((np.minimum(edge[:, None], edge) - 10) / 100, 0, 1)
    local = np.zeros((2, *heights.shape), dtype=np.float32)
    reproject(np.stack([summit[0], t*t*(3-2*t)]), local, src_transform=origin,
              src_crs='EPSG:2056', dst_transform=transform, dst_crs=CRS,
              resampling=Resampling.cubic, ERROR_THRESHOLD=0)
    heights += (local[0]-heights) * np.clip(local[1], 0, 1)


def bake(source, origin, radius, side, folder):
    # As in relief.mjs, the outer sample *centres* cover both endpoints.
    spacing = 2 * radius / (side - 1)
    edge = radius + spacing / 2
    heights = np.empty((side, side), dtype=np.float32)
    target = from_origin(-edge, edge, spacing, spacing)
    reproject(source, heights, src_transform=origin, src_crs='EPSG:4326',
              dst_crs=CRS, dst_transform=target,
              dst_nodata=np.nan, resampling=Resampling.cubic)
    if not folder:
        summit_patch(heights, target)
    if not (np.isfinite(heights).all() and heights.min() > 0 and heights.max() < 4700):
        raise ValueError('Missing or invalid alpine elevation')
    packed = np.rint((heights + 1024) * 8).astype('<u2').tobytes()
    path = Path('examples/studio/worlds/relief') / folder / 'matterhorn.r16.gz'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(gzip.compress(packed, compresslevel=9, mtime=0))
    print(path, side, spacing, heights.min(), heights.max(), sha256(packed).hexdigest())


if __name__ == '__main__':
    CACHE.mkdir(parents=True, exist_ok=True)
    mosaic, origin = merge([acquire(*item) for item in TILES.items()])
    bake(mosaic[0], origin, 16000, 2049, '')
    bake(mosaic[0], origin, 40000, 641, 'surround')
