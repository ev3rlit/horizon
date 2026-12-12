// Authoring tool only. The desktop app loads the versioned output offline.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const root = 'artifacts/relief'
// Single tiles or a mosaic of adjacent squares with the same sampling.
const tiles = {
  krossa: {
    latitude: 63.68,
    longitude: -19.5,
    files: [['N63_00_W020_00', '04131072a02a9806be663ee307f7eabccac5682799f0879d58647e7f07d6027a']],
  },
  stokksnes: {
    latitude: 64.252,
    longitude: -14.985,
    files: [
      ['N64_00_W016_00', '3058ba1a545440af7373aa235c71710d9d489609996ce8a932f79031a995536d'],
      ['N64_00_W015_00', 'bd3f5ee4158d8d36e007e7b7c3fdb9c12bea56c3486670f4cee6f144aeb86610'],
    ],
  },
  landmannalaugar: {
    latitude: 63.977,
    longitude: -19.088,
    files: [
      ['N63_00_W020_00', '04131072a02a9806be663ee307f7eabccac5682799f0879d58647e7f07d6027a'],
      ['N63_00_W019_00', '06ff8a518fff7a8eacd521371d02c18ffe5f0a378db6e0009d7db6d0cb2e0a5a'],
      ['N64_00_W020_00', '6e9405872f84e2e2babda31cefb3d43720069e3697a2f64744fcb4c6ab686c74'],
      ['N64_00_W019_00', '6adb743f3ea8442c0f8be48c635e498f15f5da286891dc8d54951111d6c6ee8c'],
    ],
  },
}
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const run = (cmd, ...values) => execFileSync(cmd, values.map(String), { stdio: 'inherit' })
const sourceFolder = process.env.RELIEF_CACHE ?? root
await mkdir(root, { recursive: true })
await mkdir('worlds/relief', { recursive: true })
for (const [id, { latitude, longitude, files }] of Object.entries(tiles)) {
  if (process.argv[2] && process.argv[2] !== id) {
    assert.ok(Object.hasOwn(tiles, process.argv[2]), '표고 자료 ID를 확인하세요.')
    continue
  }
  const paths = []
  for (const [key, expected] of files) {
    const source = 'Copernicus_DSM_COG_10_' + key + '_DEM'
    const url = 'https://copernicus-dem-30m.s3.amazonaws.com/' + source + '/' + source + '.tif'
    const path = sourceFolder + '/' + key + '.tif'
    if (!process.env.RELIEF_CACHE) {
      const response = await fetch(url)
      if (!response.ok) throw Error('Copernicus HTTP ' + response.status)
      const bytes = new Uint8Array(await response.arrayBuffer())
      assert.equal(hash(bytes), expected)
      await writeFile(path, bytes)
    }
    assert.equal(hash(await readFile(path)), expected)
    paths.push(path)
  }
  const input = paths.length === 1 ? paths[0] : root + '/' + id + '.vrt'
  if (paths.length > 1) run('gdalbuildvrt', '-q', '-overwrite', input, ...paths)
  const side = 1025
  const edge = 16000 * (1 + 1 / (side - 1))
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
    '+proj=aeqd +lat_0=' + latitude + ' +lon_0=' + longitude + ' +datum=WGS84 +units=m +no_defs',
    '-te',
    -edge,
    -edge,
    edge,
    edge,
    '-ts',
    side,
    side,
    input,
    root + '/' + id + '.tif',
  )
  run(
    'gdal_translate',
    '-q',
    '-of',
    'ENVI',
    '-ot',
    'Float32',
    root + '/' + id + '.tif',
    root + '/' + id + '.bin',
  )
  const grid = await readFile(root + '/' + id + '.bin')
  assert.equal(grid.byteLength, side * side * 4)
  const bigEndian = /byte order\s*=\s*1/.test(await readFile(root + '/' + id + '.hdr', 'utf8'))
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
    id,
    side,
    meters: 32000 / (side - 1),
    maxError,
    sha256: hash(packed),
    bytes: result.length,
  })
  await writeFile('worlds/relief/' + id + '.r16.gz', result)
}
