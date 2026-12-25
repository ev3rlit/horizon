import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { readCrags } from '../../../src/three/crags'
import {
  decodePage,
  validateArchive,
  type Archive,
} from '../../../src/three/virtual/archive'
import {
  absent,
  packArchive,
  packGeometry,
  readDirectory,
  type Directory,
  type Sphere,
} from '../../../src/three/virtual/packed'
import { buildScan } from './pack-scan'

const base = 'examples/studio/assets/virtual/',
  cache = process.env.SCAN_CACHE ?? 'artifacts/next/source/'
const check = process.argv.includes('--check')
const empty = (): Directory => ({ bytes: 0, variants: [], pages: [] })
async function output(name: string, dir: Directory, payloads: Uint8Array[]) {
  const path = base + name + '.avg',
    bin = packArchive(dir, payloads)
  if (check) assert.ok((await readFile(path)).equals(bin), 'Stale ' + path)
  else await writeFile(path, bin)
  const record = readDirectory(bin)
  console.log(
    name,
    dir.variants.reduce((a, b) => a + b.faces, 0),
    'source faces',
    dir.pages.length,
    'pages',
    record.roots.length,
    'roots',
    record.slotWords * 4,
    'max page bytes',
    bin.length,
    'bytes',
  )
}
async function crags() {
  const src = Uint8Array.from(await readFile('examples/studio/assets/alpine/crags.bin'))
  const scans = readCrags(src.buffer),
    old: Archive = JSON.parse(await readFile('examples/studio/assets/alpine/crags.vg.json', 'utf8'))
  const bin = await readFile('examples/studio/assets/alpine/crags.vg.bin')
  validateArchive(old, src)
  const dir = empty(),
    payloads: Uint8Array[] = []
  for (const [vi, m] of old.variants.entries()) {
    const g = scans.shapes[3 * scans.variants + vi],
      a = g.attributes
    const data = {
      position: a.position.array as Float32Array,
      normal: a.normal.array as Float32Array,
      uv: a.uv.array as Float32Array,
    }
    const first = dir.pages.length
    const steps = [{ page: m.root, parents: [], error: 0, sphere: [0, 0, 0, 1] as Sphere }, ...m.groups]
    const consumer = new Map<number, number>()
    steps.forEach((g, i) => g.parents.forEach((c) => consumer.set(c, first + i)))
    dir.variants.push({ first, length: steps.length, faces: g.index!.count / 3, domain: [0, 0, 0, 1] })
    for (const { page, error, sphere } of steps) {
      const p = old.pages[page],
        clusters = decodePage(p, bin.subarray(p.offset, p.offset + p.size), m.vertices)
      payloads.push(
        packGeometry(
          data,
          clusters.map((c) => c.indices),
        ),
      )
      dir.pages.push({
        offset: 0,
        size: 0,
        hash: 0,
        start: p.start,
        sphere,
        error,
        children: clusters.map((_, i) => consumer.get(p.start + i) ?? absent),
      })
    }
  }
  await output('crags', dir, payloads)
}

type SourceFile = { url: string; sha256: string }
async function readSource(id: string, kind: string, file: SourceFile) {
  const path = cache + '/' + id + '.' + kind
  const raw = await readFile(path).catch(async (e) => {
    if (e.code !== 'ENOENT') throw e
    const res = await fetch(file.url, {
      headers: { 'User-Agent': 'EverlightTerrainStudy/0.2 (https://github.com/ev3rlit/horizon)' },
    })
    assert.ok(res.ok, file.url)
    const bytes = Buffer.from(await res.arrayBuffer())
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256, file.url)
    await writeFile(path, bytes)
    return bytes
  })
  assert.equal(createHash('sha256').update(raw).digest('hex'), file.sha256, file.url)
  return raw
}

async function scans() {
  const sources: Record<string, Record<string, SourceFile>> = JSON.parse(
    await readFile(base + 'sources.json', 'utf8'),
  )
  await mkdir(cache, { recursive: true })
  for (const [id, files] of Object.entries(sources)) {
    const file = JSON.parse((await readSource(id, 'gltf', files.gltf)).toString())
    const raw = await readSource(id, 'bin', files.bin)
    const p = file.meshes[0].primitives[0],
      a = p.attributes
    function unpack(i: number, kind: 'SCALAR' | 'VEC2' | 'VEC3') {
      const accessor = file.accessors[i],
        view = file.bufferViews[accessor.bufferView]
      assert.ok(view.buffer === 0 && !view.byteStride && !accessor.sparse && accessor.type === kind)
      assert.equal(accessor.componentType, kind === 'SCALAR' ? 5125 : 5126)
      const offset = raw.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
      return kind === 'SCALAR'
        ? new Uint32Array(raw.buffer, offset, accessor.count)
        : new Float32Array(raw.buffer, offset, accessor.count * (kind === 'VEC2' ? 2 : 3))
    }
    const { min, max } = file.accessors[a.POSITION]
    const domain: Sphere = [0, 0, 0, 0]
    for (let i = 0; i < 3; i++) {
      domain[i] = (min[i] + max[i]) / 2
      domain[3] = Math.max(domain[3], max[i] - min[i])
    }
    const position = Float32Array.from(
      unpack(a.POSITION, 'VEC3'),
      (v, i) => (v - domain[i % 3]) / domain[3],
    )
    const normal = unpack(a.NORMAL, 'VEC3') as Float32Array
    const uv = Float32Array.from(unpack(a.TEXCOORD_0, 'VEC2'), (v, i) => (i % 2 ? 1 - v : v))
    const {dir, payloads} = await buildScan(id, { position, normal, uv }, unpack(p.indices, 'SCALAR') as Uint32Array, domain)
    await output(id, dir, payloads)
    for (const kind of ['color', 'normal', 'arm']) {
      const original = await readSource(id, kind, files[kind])
      if (!check) {
        const width = kind === 'arm' ? 1024 : kind === 'normal' ? 2048 : 4096
        execFileSync(
          'ffmpeg',
          [
            '-loglevel',
            'error',
            '-y',
            '-threads',
            '1',
            '-i',
            'pipe:0',
            '-vf',
            'scale=' + width + ':' + width,
            '-frames:v',
            '1',
            '-pix_fmt',
            'yuvj444p',
            '-q:v',
            '3',
            base + id + '-' + kind + '.jpg',
          ],
          { input: original },
        )
      }
    }
  }
}
await crags()
if (process.argv.includes('--scans')) await scans()
