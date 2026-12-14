// Authoring only. GDAL reads the public 3DEP ground model. The desktop and
// the core package consume only the small, versioned survey inset.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { gzipSync } from 'node:zlib'
import { PNG } from 'pngjs'

const source = 'USGS_1M_11_x51y403_CA_FEMAR9Southeast_D24.tif'
const base =
  'https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/CA_FEMAR9Southeast_D24/TIFF/'
const digest = '1cee36f5abbe55b4751a3ff92027d1fff076b7d658a2435ef1a0a06adda3d0d2'
const root = 'artifacts/relief'
const file = (process.env.RELIEF_CACHE ?? root) + '/' + source
const projection = '+proj=aeqd +lat_0=36.375 +lon_0=-116.855 +datum=WGS84 +units=m +no_defs'
await mkdir(root, { recursive: true })
if (!process.env.RELIEF_CACHE) {
  const res = await fetch(base + source)
  if (!res.ok || !res.body) throw Error('USGS HTTP ' + res.status)
  await pipeline(res.body, createWriteStream(file))
}
const hash = createHash('sha256')
for await (const bytes of createReadStream(file)) hash.update(bytes)
assert.equal(hash.digest('hex'), digest)

async function crop(name, x, z, side, pitch) {
  const edge = pitch * side * 0.5
  const target = root + '/' + name
  execFileSync(
    'gdalwarp',
    [
      '-q',
      '-overwrite',
      '-r',
      'average',
      '-ot',
      'Float32',
      '-of',
      'ENVI',
      '-dstnodata',
      '-9999',
      '-t_srs',
      projection,
      '-te',
      x - edge,
      -z - edge,
      x + edge,
      -z + edge,
      '-ts',
      side,
      side,
      file,
      target + '.bin',
    ].map(String),
    { stdio: 'inherit' },
  )
  const buf = await readFile(target + '.bin')
  const big = /byte order\s*=\s*1/.test(await readFile(target + '.hdr', 'utf8'))
  assert.equal(buf.length, side * side * 4)
  const a = new Float32Array(side * side)
  for (let i = 0; i < a.length; i++) {
    const v = big ? buf.readFloatBE(4 * i) : buf.readFloatLE(4 * i)
    assert.ok(v > -256 && v < 1791.98, '3DEP 표고 누락 또는 범위 초과')
    a[i] = v
  }
  return a
}

// These 1 m measurements are independent of the runtime 4 m asset.
// Include a three-sample border for the two central differences and
// local 5 × 5 population standard deviations of slope (in degrees).
const strip = new PNG({ width: 3 * 512 + 16, height: 512 })
strip.data.fill(255)
function measure(h, column) {
  const n = 518,
    slopes = new Float64Array(h.length)
  const angle = [],
    roughness = []
  let lo = Infinity,
    hi = -Infinity
  for (let j = 1; j < n - 1; j++)
    for (let i = j * n + 1; i < (j + 1) * n - 1; i++) {
      slopes[i] = (Math.atan(0.5 * Math.hypot(h[i + 1] - h[i - 1], h[i + n] - h[i - n])) * 180) / Math.PI
    }
  for (let j = 3; j < n - 3; j++)
    for (let i = j * n + 3; i < (j + 1) * n - 3; i++) {
      lo = Math.min(lo, h[i])
      hi = Math.max(hi, h[i])
      angle.push(slopes[i])
      // Shared northwest light. Don't normalise the three panels separately.
      const dx = (h[i + 1] - h[i - 1]) * 0.5,
        dz = (h[i + n] - h[i - n]) * 0.5
      const diffuse = (0.6469 * dx + 0.5624 * dz + 0.515) / Math.hypot(dx, dz, 1)
      const level = Math.round((0.09 + 0.85 * Math.max(0, diffuse)) * 265)
      const k = ((j - 3) * strip.width + column * 520 + (i % n) - 3) * 4
      strip.data.fill(level, k, k + 3)
      let first = 0,
        second = 0
      for (let v = -2; v <= 2; v++)
        for (let u = -2; u <= 2; u++) {
          const a = slopes[i + u + v * n]
          first += a
          second += a * a
        }
      roughness.push(Math.sqrt(Math.max(0, second / 25 - (first / 25) ** 2)))
    }
  const q = (a, p) => {
    const i = (a.length - 1) * p,
      j = Math.floor(i)
    return +(a[j] + (a[j + 1] - a[j]) * (i - j)).toFixed(2)
  }
  angle.sort((a, b) => a - b)
  roughness.sort((a, b) => a - b)
  return {
    relief: +(hi - lo).toFixed(1),
    slope50: q(angle, 0.5),
    slope90: q(angle, 0.9),
    roughness50: q(roughness, 0.5),
  }
}
const patches = []
for (const x of [-900, 1120, 3056]) {
  const z = -2496
  patches.push({ x, z, ...measure(await crop('sample-' + x, x - 0.5, z - 0.5, 518, 1), patches.length) })
}
console.table(patches)
await writeFile(root + '/black-reference.png', PNG.sync.write(strip, { colorType: 0 }))
await writeFile(
  root + '/black-reference.json',
  JSON.stringify({ source, digest, projection, patches }, null, 2) + '\n',
)
if (!process.argv.includes('--measure-only')) {
  const inset = await crop('black-inset', 2096, 0, 2049, 4)
  // Signed datum is −256 m. With 1/32 m precision gentle fan surfaces
  // do not inherit the 12.5 cm steps of the regional DSM.
  const packed = Buffer.alloc(inset.length * 2)
  for (let i = 0; i < inset.length; i++) packed.writeUInt16LE(Math.round((inset[i] + 256) * 32), i * 2)
  const compressed = gzipSync(packed, { level: 9 })
  await mkdir('worlds/relief/detail', { recursive: true })
  await writeFile('worlds/relief/detail/black.r16.gz', compressed)
  console.log({ bytes: compressed.length, sha256: createHash('sha256').update(packed).digest('hex') })
}

// Local relief lost between the 1 m source and the 4 m model. Subtract a
// low-pass filter before taking the gradient, so a plane contributes zero.
// Used as an empirical surface detail sample, never to relocate a summit.
async function rockSample() {
  const side = 1024
  const n = side + 12
  const h = await crop('black-cut', 2951.5, -2188.5, n, 1)
  const residual = new Float32Array(h.length)
  for (let z = 4; z < n - 4; z++)
    for (let x = 4; x < n - 4; x++) {
      const k = z * n + x
      let sum = 0
      for (let j = -4; j <= 4; j++)
        for (let i = -4; i <= 4; i++) sum += h[k + j * n + i] * (5 - Math.abs(i)) * (5 - Math.abs(j))
      residual[k] = h[k] - sum / 625
    }
  const png = new PNG({ width: side, height: side })
  const encode = (v) => Math.round(128 + Math.tanh(v) * 127)
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      const k = (j + 6) * n + i + 6,
        o = 4 * (j * side + i)
      const w = Math.min(1, Math.min(i, j, side - 1 - i, side - 1 - j) / 22)
      const edge = w * w * (3 - 2 * w)
      png.data[o] = encode(edge * (residual[k - 1] - residual[k + 1]) * 1.55)
      png.data[o + 1] = encode(edge * (residual[k - n] - residual[k + n]) * 1.55)
      png.data[o + 2] = encode(edge * residual[k] * 1.15)
      png.data[o + 3] = 255
    }
  await writeFile('assets/desert/black-cut.png', PNG.sync.write(png, { colorType: 2 }))
}
if (!process.argv.includes('--measure-only')) await rockSample()

// Six extra windows, away from the patches used to adjust tessellation.
// One 1 m sample in every 32 m square, offset from all 4 m mesh-source
// sample centres. These observations share the source acquisition.
// The test file is never loaded by the game or the mesh generator.
if (process.argv.includes('--checks')) {
  const rows = ['window,x_m,z_m,source_height_m']
  let i = 0
  for (const z of [-1184, 1440])
    for (const x of [-800, 1600, 4200]) {
      const h = await crop('check-' + ++i, x - 0.5, z - 0.5, 512, 1)
      for (let j = 0; j < 16; j++)
        for (let k = 0; k < 16; k++) {
          const col = k * 32 + 1 + 2 * ((5 * j + 7 * k + i) % 16)
          const row = j * 32 + 1 + 2 * ((3 * j + 11 * k + i) % 16)
          rows.push([i, x - 256 + col, z - 256 + row, h[row * 512 + col].toFixed(3)].join(','))
        }
    }
  await writeFile('docs/references/black-check.csv', rows.join('\n') + '\n')
}
