// Authoring tool only. The desktop app loads the versioned output offline.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'

const root = 'artifacts/relief'
const argv = process.argv.slice(2)
const wide = argv.includes('--surround')
const selected = argv.filter((value) => value !== '--surround')
assert.ok(selected.length <= 1, 'node scripts/relief.mjs [id] [--surround]')
// Single tiles or a mosaic of adjacent squares with the same sampling.
const tiles = {
  skye: {
    latitude: 57.625,
    longitude: -6.276,
    files: [
      ['N57_00_W007_00', '4466605da43668147d88624d0362c10fc08e0951f6c9ce1752fdd911ec8f0257'],
      ['N57_00_W006_00', '5ce5b051018fc0ad2c8db3e06a0e9814f691514e9154e75fb4e2a37684464b5e'],
    ],
  },
  rum: {
    latitude: 29.545,
    longitude: 35.45,
    files: [['N29_00_E035_00', '4841069acb5b240570a63d12eb69ebf39d779859be9e298711640df2b96b9c7a']],
  },
  black: {
    // The dry basin, alluvial fans and the Black Mountains share one origin.
    latitude: 36.375,
    longitude: -116.855,
    files: [
      ['N36_00_W117_00', '1973fbf869dcfdbcda8e22793a9e6938390eb990cbe7ab471309f34434b4e77f'],
      ['N36_00_W118_00', 'f5d944b922c0ffab0be9272aed36687ef520ed2b4a52b47432027672b32a7568'],
    ],
  },
  namib: {
    // Both footprints fit inside the single 1° tile. The Tsauchab
    // crosses the south of the patch, with aeolian ridges to its north.
    latitude: -24.62,
    longitude: 15.405,
    files: [['S25_00_E015_00', '26f801a166a8f2113208370a0f29d15b308bb842ef7b0822ca7b23ef56a87611']],
  },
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
const west = [
  ['N63_00_W021_00', '6f7cd59d1fab5ea5adb4c87b7309278171503b87cac6df3e15b28a438d9350e3'],
  ['N64_00_W021_00', '92ea618354dcf3e09340990a67f709d028de6765b15a6c641378edb49658a203'],
]
const done = new Set()
await mkdir(root, { recursive: true })
const folder = wide ? 'worlds/relief/surround' : 'worlds/relief'
await mkdir(folder, { recursive: true })
if (selected.length) assert.ok(Object.hasOwn(tiles, selected[0]), '표고 자료 ID를 확인하세요.')
for (const [site, { latitude, longitude, files }] of Object.entries(tiles)) {
  if (selected.length && selected[0] !== site) continue
  const id = site + (wide ? '-surround' : '')
  const sources =
    wide && (site === 'landmannalaugar' || site === 'krossa')
      ? [...west, ...tiles.landmannalaugar.files]
      : files
  const paths = []
  for (const [key, expected] of sources) {
    const source = 'Copernicus_DSM_COG_10_' + key + '_DEM'
    const url = 'https://copernicus-dem-30m.s3.amazonaws.com/' + source + '/' + source + '.tif'
    const path = sourceFolder + '/' + key + '.tif'
    if (!process.env.RELIEF_CACHE && !done.has(key)) {
      const response = await fetch(url)
      if (!response.ok) throw Error('Copernicus HTTP ' + response.status)
      const bytes = new Uint8Array(await response.arrayBuffer())
      assert.equal(hash(bytes), expected)
      await writeFile(path, bytes)
    }
    assert.equal(hash(await readFile(path)), expected)
    done.add(key)
    paths.push(path)
  }
  const input = paths.length === 1 ? paths[0] : root + '/' + id + '.vrt'
  if (paths.length > 1) run('gdalbuildvrt', '-q', '-overwrite', input, ...paths)
  const side = wide ? 641 : 1025
  const radius = wide ? 40000 : 16000
  const edge = radius * (1 + 1 / (side - 1))
  // Pixel centres include both endpoints. Same metric projection at both scales.
  run(
    'gdalwarp',
    '-q',
    '-overwrite',
    '-r',
    'cubic',
    '-ot',
    'Float32',
    ...(wide ? ['-dstnodata', '-9999'] : []),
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
  let maxError = 0,
    ocean = 0
  for (let i = 0; i < side * side; i++) {
    let sample = bigEndian ? grid.readFloatBE(4 * i) : grid.readFloatLE(4 * i)
    if (sample === -9999) {
      // No Copernicus tiles over open ocean south of 64° N here. Reject
      // holes on land or inside the editable patch instead of filling them.
      const z = ((Math.floor(i / side) / (side - 1)) * 2 - 1) * radius
      assert.ok(wide && site === 'stokksnes' && z > 27000, '표고 타일 누락 ' + id + ' ' + i)
      sample = 0
      ocean++
    }
    const encoded = Math.round((sample + 1024) * 8)
    assert.ok(Number.isFinite(encoded) && encoded >= 0 && encoded <= 65535)
    packed.writeUInt16LE(encoded, 2 * i)
    maxError = Math.max(maxError, Math.abs(encoded / 8 - 1024 - sample))
  }
  const result = gzipSync(packed, { level: 9 })
  console.log({
    id,
    side,
    meters: (2 * radius) / (side - 1),
    ocean,
    maxError,
    sha256: hash(packed),
    bytes: result.length,
  })
  await writeFile(folder + '/' + site + '.r16.gz', result)
}
