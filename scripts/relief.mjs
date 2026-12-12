// Authoring tool only. The desktop app loads the versioned output offline.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const root = 'artifacts/relief'
const source = 'Copernicus_DSM_COG_10_N63_00_W020_00_DEM'
const url = 'https://copernicus-dem-30m.s3.amazonaws.com/' + source + '/' + source + '.tif'
const input = process.argv[2] || root + '/source.tif'
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
await mkdir(root, { recursive: true })
if (!process.argv[2]) {
  const response = await fetch(url)
  if (!response.ok) throw Error('Copernicus HTTP ' + response.status)
  await writeFile(input, new Uint8Array(await response.arrayBuffer()))
}
assert.equal(
  hash(await readFile(input)),
  '04131072a02a9806be663ee307f7eabccac5682799f0879d58647e7f07d6027a',
)
const side = 1025
const edge = 16000 * (1 + 1 / (side - 1))
const run = (cmd, ...values) => execFileSync(cmd, values.map(String), { stdio: 'inherit' })
// Pixel centers, including the two endpoints, cover exactly 32 km.
run(
  'gdalwarp',
  '-q',
  '-overwrite',
  '-r',
  'cubic',
  '-ot',
  'Float32',
  '-t_srs',
  '+proj=aeqd +lat_0=63.68 +lon_0=-19.50 +datum=WGS84 +units=m +no_defs',
  '-te',
  -edge,
  -edge,
  edge,
  edge,
  '-ts',
  side,
  side,
  input,
  root + '/survey.tif',
)
run('gdal_translate', '-q', '-of', 'ENVI', '-ot', 'Float32', root + '/survey.tif', root + '/survey.bin')
const grid = await readFile(root + '/survey.bin')
assert.equal(grid.byteLength, side * side * 4)
const bigEndian = /byte order\s*=\s*1/.test(await readFile(root + '/survey.hdr', 'utf8'))
const packed = Buffer.alloc(side * side * 2)
let maxError = 0
for (let i = 0; i < side * side; i++) {
  const sample = bigEndian ? grid.readFloatBE(4 * i) : grid.readFloatLE(4 * i)
  const encoded = Math.round((sample + 1024) * 8)
  assert.ok(Number.isFinite(encoded) && encoded >= 0 && encoded <= 65535)
  packed.writeUInt16LE(encoded, 2 * i)
  maxError = Math.max(maxError, Math.abs(encoded / 8 - 1024 - sample))
}
const result = gzipSync(packed, { level: 9 })
console.log({
  url,
  side,
  meters: 32000 / (side - 1),
  maxError,
  sha256: hash(packed),
  bytes: result.length,
})
await mkdir('worlds/relief', { recursive: true })
await writeFile('worlds/relief/krossa.r16.gz', result)
