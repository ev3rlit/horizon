// Local import only. No source archive, texture, mesh or transformed derivative is committed.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { Vector3 } from 'three'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { unzipSync } from 'three/addons/libs/fflate.module.js'
import { buildScan } from '../pack-scan.ts'
import { packArchive, readDirectory, checkPayload } from '../../../../src/three/virtual/packed.ts'

const sources = JSON.parse(await readFile(new URL('sources.json', import.meta.url), 'utf-8'))
const directory = process.env.MEGASCANS_DIR ?? join(homedir(), 'Downloads')
const out = 'examples/studio/assets/coast/generated/'
const temp = await mkdtemp(join(tmpdir(), 'brimvik-'))
const digest = (b) => createHash('sha256').update(b).digest('hex')
const run = (args) =>
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-threads', '1', ...args], {
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60000,
  })
await mkdir(out, { recursive: true })

async function decode(bytes, side) {
  const file = join(temp, 'source.jpg')
  await writeFile(file, bytes)
  const rgb = run([
    '-i',
    file,
    '-vf',
    'scale=' + side + ':' + side + ':flags=lanczos',
    '-frames:v',
    '1',
    '-pix_fmt',
    'rgb24',
    '-f',
    'rawvideo',
    'pipe:1',
  ])
  assert.equal(rgb.length, side * side * 3)
  return rgb
}
async function save(stem, rgb, side, size = side) {
  const file = join(temp, 'pixels.rgb')
  await writeFile(file, rgb)
  run([
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgb24',
    '-video_size',
    side + 'x' + side,
    '-i',
    file,
    '-vf',
    'scale=' + size + ':' + size + ':flags=lanczos',
    '-frames:v',
    '1',
    '-pix_fmt',
    'yuvj444p',
    '-q:v',
    '2',
    out + stem + '.jpg',
  ])
}

// A physical height gradient distinguishes DirectX and OpenGL tangent maps.
// Images are top-row first; increasing texture V goes towards the previous row.
function orient(normal, height, side) {
  let x = 0,
    y = 0
  const pitch = 3 * side
  for (let j = 1; j < side - 1; j++)
    for (let i = 1; i < side - 1; i++) {
      const k = j * pitch + 3 * i
      x += (normal[k] - 127.5) * (height[k - 3] - height[k + 3])
      y += (normal[k + 1] - 127.5) * (height[k + pitch] - height[k - pitch])
    }
  assert.ok(x * y && Number.isFinite(x * y))
  if (x * y < 0) for (let k = 1; k < normal.length; k += 3) normal[k] = 255 - normal[k]
  return x * y < 0
}
async function geometry(name, bytes) {
  const root = new FBXLoader().parse(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  )
  root.updateMatrixWorld(true)
  const pieces = []
  root.traverse((o) => {
    if (o.isMesh) pieces.push(o)
  })
  assert.equal(pieces.length, 1)
  const obj = pieces[0]
  const g = obj.geometry.applyMatrix4(obj.matrixWorld).scale(0.01, 0.01, 0.01)
  g.computeBoundingBox()
  const box = g.boundingBox,
    extent = box.getSize(new Vector3()).toArray(),
    origin = box.getCenter(new Vector3()).toArray(),
    size = Math.max(...extent)
  assert.ok(extent.every((v) => v > 0 && Number.isFinite(v)))
  g.translate(-origin[0], -origin[1], -origin[2]).scale(1 / size, 1 / size, 1 / size)
  const indexed = mergeVertices(g, 1e-7),
    a = indexed.attributes
  const data = { position: a.position.array, normal: a.normal.array, uv: a.uv.array }
  const faces = Uint32Array.from(indexed.index.array)
  assert.ok(
    data.uv.every((v) => v >= -1e-4 && v <= 1.0001),
    'Out of bounds UV in ' + name,
  )
  for (let i = 0; i < data.uv.length; i++) data.uv[i] = Math.min(1, Math.max(0, data.uv[i]))
  const { dir, payloads } = await buildScan(name, data, faces, [...origin, size])
  const avg = packArchive(dir, payloads),
    layout = readDirectory(avg)
  for (const p of dir.pages) checkPayload(p, avg.subarray(p.offset, p.offset + p.size))
  await writeFile(out + name + '.avg', avg)
  return {
    extent,
    triangles: faces.length / 3,
    pages: dir.pages.length,
    roots: layout.roots.length,
    bytes: avg.length,
    hash: digest(avg),
  }
}
async function cook(name, source) {
  const archive = await readFile(join(directory, source.archive))
  assert.equal(digest(archive), source.sha256, 'Unexpected archive version for ' + source.archive)
  const files = unzipSync(archive, {
    filter: (f) =>
      f.originalSize < 96 * 1024 ** 2 &&
      /^[\w.-]+(?:\.fbx|\.json|_(?:AO|Normal|Roughness|BaseColor|Displacement|Bump|Cavity)\.jpg)$/i.test(
        f.name,
      ),
  })
  const get = (key) => Object.entries(files).find(([k]) => k.endsWith(key))?.[1]
  const meta = JSON.parse(Buffer.from(get('.json')).toString())
  assert.equal(meta.id, source.id)
  const fbx = get('.fbx')
  const value = (k) => meta.meta.find((o) => o.key === k)?.value
  const bounds = fbx
    ? await geometry(name, fbx)
    : { extent: [...value('scanArea').split('x').map(parseFloat), parseFloat(value('height'))] }
  const side = ['shard', 'cinder'].includes(name) ? 1024 : 2048
  const map = async (key) => decode(get('_' + key + '.jpg'), side)
  const n = await map('Normal'),
    h = await map(get('_Displacement.jpg') ? 'Displacement' : 'Bump')
  const flip = orient(n, h, side)
  const arm = await map('AO'),
    rough = await map('Roughness'),
    cavity = await map('Cavity')
  for (let k = 0; k < arm.length; k += 3) {
    arm[k] = Math.round(arm[k] * (0.68 + (0.32 * cavity[k]) / 255))
    arm[k + 1] = rough[k]
    arm[k + 2] = h[k]
  }
  const color = await map('BaseColor')
  for (const [id, pixels] of [
    ['albedo', color],
    ['normal', n],
    ['arm', arm],
  ]) {
    await save(name + '-' + id, pixels, side, id === 'arm' ? 1024 : side)
    await save(name + '-' + id + '-low', pixels, side, 256)
  }
  return { id: source.id, ...bounds, flip, side }
}
try {
  const result = {}
  for (const [name, source] of Object.entries(sources)) {
    result[name] = await cook(name, source)
    console.log(name, result[name])
  }
  await writeFile(out + 'catalog.json', JSON.stringify(result, null, 2) + '\n')
} finally {
  await rm(temp, { recursive: true, force: true })
}
