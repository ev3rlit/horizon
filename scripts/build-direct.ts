import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { strict as assert } from 'node:assert'
import { MeshoptClusterizer as mesh, MeshoptSimplifier as simplify } from 'meshoptimizer'
import { readCrags } from '../src/three/crags'
import {
  decodePage,
  validateArchive,
  maxPageClusters,
  maxVertices,
  maxTriangles,
  type Archive,
} from '../src/three/virtual/archive'
import {
  absent,
  packArchive,
  packGeometry,
  readDirectory,
  type Directory,
  type PackedPage,
  type SourceGeometry,
  type Sphere,
} from '../src/three/virtual/packed'
import { compactGroup, reduceGroup } from '../src/three/virtual/reduce'

const base = 'assets/virtual/',
  cache = process.env.SCAN_CACHE ?? 'artifacts/next/source/'
const check = process.argv.includes('--check')
await Promise.all([mesh.ready, simplify.ready])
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
  const src = Uint8Array.from(await readFile('assets/alpine/crags.bin'))
  const scans = readCrags(src.buffer),
    old: Archive = JSON.parse(await readFile('assets/alpine/crags.vg.json', 'utf8'))
  const bin = await readFile('assets/alpine/crags.vg.bin')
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

// A median split along the longest axis keeps page sizes bounded and
// preserves locality even where most of a scan lies on a steep cliff.
type Cluster = { indices: Uint32Array; center: Sphere; child: number }
function partition(items: Cluster[], emit: (group: Cluster[]) => void) {
  if (items.length <= maxPageClusters) return emit(items)
  let axis = 0,
    length = -1
  for (let i = 0; i < 3; i++) {
    let lo = Infinity,
      hi = -Infinity
    for (const c of items) {
      lo = Math.min(lo, c.center[i])
      hi = Math.max(hi, c.center[i])
    }
    if (hi - lo > length) {
      length = hi - lo
      axis = i
    }
  }
  items.sort((a, b) => a.center[axis] - b.center[axis])
  const half = Math.floor(items.length / 2)
  partition(items.slice(0, half), emit)
  partition(items.slice(half), emit)
}
function clusters(indices: Uint32Array, xyz: Float32Array, child: number, ids?: Uint32Array): Cluster[] {
  const set = mesh.buildMeshlets(indices, xyz, 3, maxVertices, maxTriangles)
  const bounds = mesh.computeMeshletBounds(set, xyz, 3)
  return Array.from({ length: set.meshletCount }, (_, i) => {
    const b = bounds[i],
      c = mesh.extractMeshlet(set, i)
    const list = Uint32Array.from(c.triangles, (j) => (ids ? ids[c.vertices[j]] : c.vertices[j]))
    return { indices: list, child, center: [b.centerX, b.centerY, b.centerZ, b.radius] }
  })
}
async function convert(id: string, data: SourceGeometry, faces: Uint32Array, domain: Sphere) {
  const dir = empty(),
    pages = dir.pages,
    payloads: Uint8Array[] = []
  const welded = simplify.generatePositionRemap(data.position, 3)
  let level = clusters(faces, data.position, absent)
  let final = false
  for (let rank = 0; rank < 32; rank++) {
    console.log(
      id,
      rank,
      level.length,
      'clusters',
      level.reduce((s, c) => s + c.indices.length / 3, 0),
      'faces',
    )
    final ||= level.length <= maxPageClusters
    const next: Cluster[] = []
    partition(level, (batch) => {
      const item: PackedPage = {
        size: 0,
        offset: 0,
        hash: 0,
        start: 0,
        error: 0,
        sphere: [0, 0, 0, 1],
        children: batch.map((c) => c.child),
      }
      const index = pages.push(item) - 1
      const lists = batch.map((c) => c.indices)
      payloads.push(packGeometry(data, lists))
      if (final) return
      const group = compactGroup(data.position, lists, welded)
      const { coarse, error } = reduceGroup(simplify, group, 0.4)
      const b = mesh.computeSphereBounds(group.xyz, 3)
      const r: Sphere = [b.centerX, b.centerY, b.centerZ, b.radius + 1e-6]
      let previous = 0
      for (const c of batch)
        if (c.child !== absent) {
          const f = pages[c.child]
          const s = f.sphere
          r[3] = Math.max(r[3], Math.hypot(r[0] - s[0], r[1] - s[1], r[2] - s[2]) + s[3])
          previous = Math.max(previous, f.error)
        }
      item.sphere = r
      item.error = previous + Math.max(error, 1 / 65535)
      next.push(...clusters(coarse, group.xyz, index, group.ids))
    })
    if (final) break
    final = next.length >= level.length * 0.98
    level = next
  }
  assert.ok(final)
  pages.reverse()
  let start = 0
  for (const p of pages) {
    p.start = start
    start += p.children.length
    p.children = p.children.map((i) => (i === absent ? i : pages.length - 1 - i))
  }
  dir.variants.push({ first: 0, length: pages.length, faces: faces.length / 3, domain })
  await output(id, dir, payloads.reverse())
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
    await convert(id, { position, normal, uv }, unpack(p.indices, 'SCALAR') as Uint32Array, domain)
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
