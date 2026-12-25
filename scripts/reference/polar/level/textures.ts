// Offline texture build for the portable viewer and the CPU renderer. Cycles
// reads the 2K maps directly. Keep normal, roughness and height in data space.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

const root = 'artifacts/reference/polar-relay'
const out = 'examples/studio/assets/polar-relay/level'
const files = JSON.parse(
  readFileSync('examples/studio/assets/polar-relay/level-sources.json', 'utf8'),
).assets
files.exterior_aircon_unit = {
  files: Object.fromEntries(
    JSON.parse(readFileSync('examples/studio/assets/polar-relay/aircon-source.json', 'utf8')).files.map(
      (f: { path: string }) => [f.path, f],
    ),
  ),
}
type Surface = {
  asset: string
  name: string
  rgb: string
  normal: string
  arm?: string
  metal: number
  roughness?: string
  metalness?: string
  glass?: boolean
  emission?: string
  displacement?: string
}
const hardware: Surface[] = JSON.parse(
  readFileSync(join(root, 'harvest', 'harvest.json'), 'utf8'),
).materials
const names = [
  'snow_02',
  'snow_01',
  'snow_floor',
  'blue_metal_plate',
  'green_metal_rust',
  'metal_plate',
  'rusty_metal_sheet',
  'box_profile_metal_sheet',
  'metal_plate_02',
  'rubber_tiles',
]
const tiles: Surface[] = names.map((asset) => ({
  asset,
  name: asset,
  rgb: asset + '/Diffuse.jpg',
  normal: asset + '/nor_gl.jpg',
  arm: asset + '/arm.jpg',
  metal: 1,
  displacement: asset + '/Displacement.jpg',
}))

function reduce(name: string, size: number) {
  const file = join(root, 'sources', name)
  const [key, ...path] = name.split('/')
  assert.equal(
    files[key].files[path.join('/')].sha256,
    createHash('sha256').update(readFileSync(file)).digest('hex'),
  )
  const data = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-threads',
      '1',
      '-i',
      file,
      '-vf',
      'scale=' + size + ':' + size + ':flags=lanczos+accurate_rnd:out_range=full',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { maxBuffer: 4 * size * size },
  )
  assert.equal(data.byteLength, 3 * size * size)
  return data
}

function pack(items: Surface[], name: string, size: number) {
  const levels = new Map<string, number>()
  const slices: Buffer[] = []
  const layers = items.map((item) => {
    const id = [item.rgb, item.arm, item.normal, item.metal, item.emission].join(',')
    let layer = levels.get(id)
    if (layer === undefined) {
      const rgb = reduce(item.rgb, size)
      const arm = item.arm ? reduce(item.arm, size) : Buffer.alloc(3 * size * size, 255)
      if (item.roughness && item.metalness) {
        const rough = reduce(item.roughness, size),
          metal = reduce(item.metalness, size)
        for (let i = 0; i < arm.length; i += 3) {
          arm[i + 1] = rough[i]
          arm[i + 2] = metal[i]
        }
      }
      const n = reduce(item.normal, size)
      const extra = item.displacement ?? item.emission
      const aux = extra ? reduce(extra, size) : undefined
      // RGB565 plus signed tangent X/Y, perceptual roughness and metal.
      // A separate byte carries true height on tiles or lamp emission on props.
      const count = size * size
      const b = Buffer.alloc(7 * count)
      const sum = [0, 0, 0, 0]
      for (let i = 0; i < count; i++) {
        const j = 3 * i,
          k = 2 * count + 4 * i
        const ao = 0.4 + 0.6 * Math.sqrt(arm[j] / 255)
        const channel = (c: number, max: number) => {
          const v = rgb[j + c] * ao
          sum[c] += v
          return Math.round((max * v) / 255)
        }
        b.writeUInt16LE((channel(0, 31) << 11) | (channel(1, 63) << 5) | channel(2, 31), 2 * i)
        b[k] = n[j]
        b[k + 1] = n[j + 1]
        b[k + 2] = arm[j + 1]
        b[k + 3] = Math.round(arm[j + 2] * item.metal)
        b[6 * count + i] = aux ? aux[j] : 0
        sum[3] += b[6 * count + i]
      }
      layer = levels.size
      levels.set(id, layer)
      slices.push(b)
      console.log(
        name,
        layer,
        item.name,
        sum.map((v) => Math.round(v / count)),
      )
    }
    return { ...item, layer }
  })
  const bytes = Buffer.concat(slices)
  const compressed = gzipSync(bytes, { level: 9 })
  writeFileSync(join(out, name + '.bin.gz'), compressed)
  console.log(name, bytes.byteLength, compressed.byteLength)
  return { size, count: slices.length, layers }
}

const data = { fields: pack(tiles, 'fields', 512), finishes: pack(hardware, 'finishes', 256) }
writeFileSync(join(out, 'materials.json'), JSON.stringify(data, null, 2) + '\n')
