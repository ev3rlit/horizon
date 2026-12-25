// Bake *measurements*, not a green albedo. The two scales use identical
// orientation, UVs and periodic boundary conditions for height and gradient.
import { execFileSync } from 'node:child_process'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = 'examples/studio/assets/alpine/'
const manifest = JSON.parse(await readFile(root + 'heath.json', 'utf8'))
const work = await mkdtemp(join(tmpdir(), 'everlight-heath-'))
const clamp = (x) => Math.min(1, Math.max(0, x))
const byte = (x) => Math.round(255 * clamp(x))
const options = { maxBuffer: 70 * 1024 * 1024 }
const ffmpeg = (args, input) =>
  execFileSync('ffmpeg', ['-v', 'error', '-threads', '1', ...args], { ...options, input })
const raw = ['-f', 'rawvideo', '-pix_fmt', 'rgb24']
const saved = new Set()
async function get(file, entry) {
  const { url, sha256 } = manifest[file]
  const path = join(work, file)
  if (!saved.has(file)) {
    let buf
    if (process.env.HEATH_CACHE) buf = await readFile(join(process.env.HEATH_CACHE, file))
    else {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'EverlightTerrainStudy/0.1 (https://github.com/ev3rlit/horizon)' },
      })
      assert.ok(res.ok, url)
      buf = Buffer.from(await res.arrayBuffer())
    }
    assert.equal(createHash('sha256').update(buf).digest('hex'), sha256, file)
    if (!entry) return buf
    await writeFile(path, buf)
    saved.add(file)
  }
  return execFileSync('unzip', ['-p', path, entry], options)
}
async function decode(id, size, k) {
  const ext = { Diffuse: 'Color', AO: 'AmbientOcclusion', nor_gl: 'NormalGL' }[k] ?? k
  const input =
    id.startsWith('Moss') || id.startsWith('Ground')
      ? await get(id + '.zip', id + '_' + (id === 'Moss001' ? 1 : 2) + 'K-JPG_' + ext + '.jpg')
      : await get(id + '.' + k)
  const data = ffmpeg(['-i', 'pipe:0', '-vf', 'scale=' + size + ':' + size, ...raw, 'pipe:1'], input)
  assert.equal(data.length, size * size * 3)
  return data
}
function encode(data, name, side) {
  ffmpeg(
    [
      '-y',
      ...raw,
      '-s',
      side + 'x' + side,
      '-i',
      'pipe:0',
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
    data,
  )
}
async function samples(id, size) {
  const colour = await decode(id, size, 'Diffuse')
  const z = await decode(id, size, 'Displacement')
  const ao = await decode(id, size, 'AO')
  return { colour, z, ao }
}
const health = (p, i) => p[i + 1] - p[i] + 0.29 * (p[i + 1] - p[i + 2])
const luminance = (p, i) => (p[i] + p[i + 1] * 2 + p[i + 2]) * 0.25
// A wrapped, separable low-pass. Keep slabs and holes but remove the slope
// of the survey itself before interpreting the residue as a turf pillow.
function blur(field, n, r) {
  const tmp = new Float32Array(field.length)
  const out = new Float32Array(field.length)
  function scan(a, b, stride, line) {
    for (let i = 0; i < n; i++) {
      const base = i * line,
        step = (j) => base + ((j + n) % n) * stride
      let acc = 0
      for (let j = -r; j <= r; j++) acc += a[step(j)]
      for (let j = 0; j < n; j++) {
        b[base + j * stride] = acc / (2 * r + 1)
        acc += a[step(j + r + 1)] - a[step(j - r)]
      }
    }
  }
  scan(field, tmp, 1, n)
  scan(tmp, out, n, 1)
  return out
}
function elevation(s, n, r) {
  const field = Float32Array.from({ length: n * n }, (_, i) => s.z[3 * i] / 255)
  const low = blur(blur(field, n, r), n, r)
  return field.map((v, i) => v - low[i])
}
async function banks(n) {
  const heath = await samples('aerial_grass_rock', n)
  const stones = await samples('coast_land_rocks_01', n)
  const turf = await samples('Ground037', n)
  const a = elevation(heath, n, 108),
    b = elevation(stones, n, 75),
    c = elevation(turf, n, 128)
  const support = Buffer.alloc(n * n * 3),
    slope = Buffer.alloc(n * n * 3)
  const h = new Float32Array(n * n)
  for (let i = 0; i < h.length; i++) {
    const k = i * 3
    // Occupancy and solar response are separate. The author chooses the
    // colours at runtime. No colour photography is sampled in the shader.
    const vitality = (health(heath.colour, k) - 1) / 38
    const shelf = (health(stones.colour, k) + 8) / 30
    const roots = (health(turf.colour, k) - 11) / 95
    const live = clamp(0.55 + vitality * 0.89 + shelf * 0.34 + roots * 0.27)
    const fissure = (heath.ao[k] - 136) / 255 + (stones.ao[k] - 214) / 320
    const light = (luminance(turf.colour, k) - 134) / 255
    const veins = (luminance(stones.colour, k) - 66) / 255
    support[k] = byte(live)
    support[k + 1] = byte(0.49 + light * 0.91 + veins * 0.78 + fissure * 0.4)
    support[k + 2] = byte(0.5 + roots * 0.95 + fissure * 0.56 + vitality * 0.28)
    const ledge = clamp(0.5 + b[i] * 3.75)
    h[i] = clamp(0.36 + a[i] * 1.9 + c[i] * 1.5 + (ledge - 0.5) * 0.62 + live * 0.19 + fissure * 0.36)
  }
  const smooth = blur(blur(h, n, 4), n, 4)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const at = (x, y) => smooth[((x + n) % n) + n * ((y + n) % n)]
      const k = (y * n + x) * 3
      const dx = (at(x - 2, y) - at(x + 2, y)) * ((0.17 * n) / 32)
      const dz = (at(x, y - 2) - at(x, y + 2)) * ((0.17 * n) / 32)
      const q = 0.5 / Math.sqrt(1 + dx * dx + dz * dz)
      slope[k] = byte(0.5 + dx * q)
      slope[k + 1] = byte(0.5 - dz * q)
      slope[k + 2] = byte(smooth[k / 3] * 0.77 + h[k / 3] * 0.23)
    }
  encode(support, 'heath', n)
  encode(slope, 'hummocks', n)
}
async function moss(n) {
  const bed = await samples('Moss001', n)
  const normal = await decode('Moss001', n, 'nor_gl')
  const slope = Buffer.alloc(n * n * 3),
    tips = Buffer.alloc(n * n * 3)
  for (let k = 0; k < tips.length; k += 3) {
    const light = luminance(bed.colour, k) / 255
    const ao = bed.ao[k] / 255
    const vitality = clamp(0.48 + (health(bed.colour, k) - 10) / 92)
    slope[k] = normal[k]
    slope[k + 1] = normal[k + 1]
    slope[k + 2] = byte(light * (0.67 + 0.38 * ao))
    tips[k] = bed.z[k]
    tips[k + 1] = byte(vitality)
    tips[k + 2] = byte(0.51 + (bed.z[k] - 112) / 180 + (ao - 0.8) * 0.31 + (vitality - 0.5) * 0.49)
  }
  encode(slope, 'moss', n)
  encode(tips, 'shoots', n)
}
try {
  await banks(2048)
  await moss(1024)
} finally {
  await rm(work, { recursive: true, force: true })
}
