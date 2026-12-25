"""Prepare independent Poly Haven glTF models for the local residency test."""
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import re
from PIL import Image

root = Path('artifacts/pbr')
root.mkdir(exist_ok=True, parents=True)
agent = 'EverlightEngine/0.2 (local material streaming benchmark)'


def fetch(path, url, md5=None):
    if not url.startswith(('https://api.polyhaven.com/', 'https://dl.polyhaven.org/')):
        raise ValueError(url)
    if not path.exists():
        subprocess.run(['curl', '-fsSL', '--max-time', '40', '--retry', '1', '-A', agent,
                        url, '-o', str(path) + '.part'], check=True)
        Path(str(path) + '.part').replace(path)
    if md5 and hashlib.md5(path.read_bytes()).hexdigest() != md5:
        raise ValueError('Bad download: ' + url)
    return path


def prepare(name):
    assert re.fullmatch(r'[A-Za-z0-9_-]+', name)
    folder = root / name
    folder.mkdir(exist_ok=True)
    try:
        files = json.loads(fetch(folder / 'metadata.json', 'https://api.polyhaven.com/files/' + name).read_text())
        pack = files['gltf']['1k']['gltf']
        deps = pack['include']
        if len(deps) != 4 or sum(d['size'] for d in deps.values()) > 9000000:
            return
        def get(path, descriptor):
            return fetch(folder / path, descriptor['url'], descriptor['md5'])
        gltf = json.loads(get('source.gltf', pack).read_text())
        if len(gltf['materials']) != 1 or len(gltf['images']) != 3 or len(gltf['buffers']) != 1:
            return
        mat = gltf['materials'][0]
        pbr = mat['pbrMetallicRoughness']
        if mat.get('alphaMode', 'OPAQUE') != 'OPAQUE':
            return
        slots = [pbr['baseColorTexture'], mat['normalTexture'], pbr['metallicRoughnessTexture']]
        indices = [gltf['textures'][s['index']]['source'] for s in slots]
        if len(set(indices)) != 3:
            return
        hashes = []
        for slot, i in zip(('color', 'normal', 'arm'), indices):
            image = gltf['images'][i]
            src = deps[image['uri']]
            path = get(slot + '.jpg', src)
            hashes.append(src['md5'])
            with Image.open(path) as im:
                for side in (128, 512):
                    dest = folder / f'{slot}-{side}.jpg'
                    if not dest.exists():
                        im.convert('RGB').resize((side, side), Image.Resampling.LANCZOS).save(dest, quality=94)
            image['uri'] = slot + '-512.jpg'
        buf = gltf['buffers'][0]
        data = deps[buf['uri']]
        get('mesh.bin', data)
        buf['uri'] = 'mesh.bin'
        (folder / 'model.gltf').write_text(json.dumps(gltf))
        return dict(id=name, mesh=data['md5'], maps=hashes, source='https://polyhaven.com/a/' + name)
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError) as err:
        print('skipped', name, str(err)[:90], flush=True)


models = json.loads(fetch(root / 'catalog.json', 'https://api.polyhaven.com/assets?t=models').read_text())
locked = Path('docs/measurements/pbr-assets.json')
names = ([m['id'] for m in json.loads(locked.read_text())] if locked.exists()
         else sorted(models, key=lambda n: models[n].get('polycount') or 10000000))
rows = []
with ThreadPoolExecutor(5) as executor:
    for i in range(0, len(names), 10):
        for row in executor.map(prepare, names[i:i+10]):
            if row and all(x['mesh'] != row['mesh'] and x['maps'][0] != row['maps'][0] for x in rows):
                rows.append(row)
            if len(rows) >= 216:
                break
        print(i, len(rows), flush=True)
        (root / 'index.json').write_text(json.dumps(rows, indent=2) + '\n')
        if len(rows) >= 216:
            break
if locked.exists():
    assert rows == json.loads(locked.read_text())
