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
