// Rebuild the scan meshes and their two packed atlases. Offline only.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { MeshoptSimplifier as simplify } from 'three/addons/libs/meshopt_simplifier.module.js'
const root = 'examples/studio/assets/alpine/'
const sources = JSON.parse(await readFile(root + 'crags.json', 'utf8'))
const hash = (data) => createHash('sha256').update(data).digest('hex')
async function source(id, extension) {
  const { url, sha256 } = sources[id][extension]
  const cache = process.env.CRAG_CACHE
  let raw
  if (cache) raw = await readFile(cache + '/' + id + '.' + extension)
  else {
    const request = await fetch(url, {
      headers: { 'User-Agent': 'EverlightTerrainStudy/0.1 (https://github.com/ev3rlit/horizon)' },
    })
    assert.ok(request.ok, url)
    raw = Buffer.from(await request.arrayBuffer())
  }
  assert.equal(hash(raw), sha256, url)
  return raw
}
await simplify.ready
const meshes = []
const size = 2048,
  columns = 2
const side = size * columns,
  pixels = side * side
const relief = Buffer.alloc(pixels * 3),
  patina = Buffer.alloc(pixels * 3)
const ffmpeg = (args, input) =>
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-threads', '1', ...args], {
    input,
    maxBuffer: 64 * 1024 * 1024,
  })
const raw = ['-f', 'rawvideo', '-pix_fmt', 'rgb24']
async function unpack(id, key) {
  const map = ffmpeg(
    ['-i', 'pipe:0', '-vf', 'scale=' + size + ':' + size, ...raw, 'pipe:1'],
    await source(id, key),
  )
  assert.equal(map.length, size * size * 3)
  return map
}
const byte = (x) => Math.min(255, Math.max(0, Math.round(x)))
async function tile(id, x, y) {
  const base = await unpack(id, 'Diffuse'),
    normal = await unpack(id, 'nor_gl')
  const ao = await unpack(id, 'AO'),
    rough = await unpack(id, 'Rough')
  // Remove variation in exposure between scans. The author still controls
  // the substrate colour and the amount of moss in the runtime.
  let sum = 0,
    count = 0
  for (let i = 0; i < base.length; i += 3)
    if (base[i + 1] > 18) {
      sum += (base[i] + 2 * base[i + 1] + base[i + 2]) / 4
      count++
    }
  const mean = sum / count
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const i = (row * size + col) * 3,
        p = ((y * size + row) * side + x * size + col) * 3
      const r = base[i],
        g = base[i + 1],
        b = base[i + 2]
      const l = ((r + 2 * g + b) * 0.25) / mean
      relief[p] = normal[i]
      relief[p + 1] = normal[i + 1]
      relief[p + 2] = byte(122 * l * (0.4 + (0.6 * ao[i]) / 255))
      patina[p] = byte(127 + (r - b - 17) * 3.5)
      patina[p + 1] = byte(104 + (g - r + 0.27 * (g - b)) * 8.4)
      patina[p + 2] = rough[i]
    }
}
function serialize(image, name, width) {
  ffmpeg(
    [
      '-y',
      ...raw,
      '-s',
      side + 'x' + side,
      '-i',
      'pipe:0',
      '-vf',
      'scale=' + width + ':' + width,
      '-frames:v',
      '1',
      '-pix_fmt',
      'yuvj444p',
      '-q:v',
      '2',
      '-threads',
      '1',
      root + name + '.jpg',
    ],
    image,
  )
}
let plate = 0
for (const id of Object.keys(sources)) {
  const file = JSON.parse(await source(id, 'gltf')),
    bin = await source(id, 'bin')
  const x = plate % columns,
    y = Math.floor(plate / columns)
  await tile(id, x, y)
  plate++
  for (const { primitives } of file.meshes) {
    assert.equal(primitives.length, 1)
    const { attributes, indices } = primitives[0]
    function data(i, dimension) {
      const a = file.accessors[i],
        b = file.bufferViews[a.bufferView]
      const View = { 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType]
      assert.ok(View && !b.byteStride && b.buffer === 0 && !a.sparse)
      return new View(
        bin.buffer,
        bin.byteOffset + (b.byteOffset ?? 0) + (a.byteOffset ?? 0),
        a.count * dimension,
      )
    }
    const pos = file.accessors[attributes.POSITION]
    const verts = Float32Array.from(data(attributes.POSITION, 3), (v, j) => {
      const i = j % 3
      return (v - pos.min[i]) / (pos.max[i] - pos.min[i]) - 0.5
    })
    // Keep seams separate. glTF uses the upper-left texture origin.
    const texcoords = Float32Array.from(data(attributes.TEXCOORD_0, 2), (v, i) =>
      i % 2 === 0 ? (x + v) / columns : 1 - (y + v) / columns,
    )
    const faces = Uint32Array.from(data(indices, 1))
    meshes.push({ verts, faces, texcoords })
  }
}
serialize(relief, 'crag-relief', side)
serialize(patina, 'crag-patina', size)
const output = []
function words(values) {
  const buffer = Buffer.alloc(values.length * 2)
  values.forEach((v, i) => buffer.writeUInt16LE(v, 2 * i))
  return buffer
}
// Fixed tiers by authored size, independent of camera movement.
const tiers = [96, 470, 2010, 4300]
output.push(words([meshes.length, tiers.length]))
for (const target of tiers)
  for (const { verts, faces, texcoords } of meshes) {
    const countLimit = Math.min(faces.length, target * 3)
    let [indices] = simplify.simplifyWithAttributes(
      faces,
      verts,
      3,
      texcoords,
      2,
      [0.39, 0.39],
      null,
      countLimit,
      0.19,
      ['Prune'],
    )
    if (indices.length > target * 3.5)
      [indices] = simplify.simplifyWithAttributes(
        faces,
        verts,
        3,
        texcoords,
        2,
        [0.12, 0.12],
        null,
        countLimit,
        0.3,
        ['Prune', 'Permissive'],
      )
    const [order, count] = simplify.compactMesh(indices)
    assert.ok(
      count > 3 && count < 65536 && indices.length > 0 && indices.length < 65536,
      JSON.stringify({ count, target, indices: indices.length }),
    )
    const positions = new Uint16Array(count * 3),
      uv = new Uint16Array(count * 2)
    order.forEach((i, j) => {
      if (i >= count) return
      for (let a = 0; a < 2; a++) uv[2 * i + a] = Math.round(texcoords[2 * j + a] * 65535)
      for (let a = 0; a < 3; a++) positions[3 * i + a] = Math.round((verts[3 * j + a] + 0.5) * 65535)
    })
    output.push(words([count, indices.length]), words(positions), words(uv), words(indices))
  }
const data = Buffer.concat(output)
await writeFile(root + 'crags.bin', data)
console.log({ meshes: meshes.length, tiers, bytes: data.length, sha256: hash(data) })
