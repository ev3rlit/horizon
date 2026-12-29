// Diagnostic 1K observations on the four predeclared cases. Store pixels only
// under artifacts, never under the catalog or in a material declaration.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'
import { compareMaterial, type MaterialSampleSet } from '@everlight/rendering/material'
import { read, hash, lines } from './reference.mjs'
import { tileValues, describe } from './observations.mts'
import { unpack, lossless } from './native-source.mjs'
import { captures } from './light.mjs'
import { fixed } from './structure.mjs'
const [root, ...keys] = process.argv.slice(2)
const subjects = ['bark_willow_02', 'concrete_debris', 'moon_track_02', 'aerial_rocks_02']
const folder = join(root, 'inspection', 'detail')
mkdirSync(folder, { recursive: true })
const rows = new Map(lines('source.jsonl').map((r) => [r.id, r]))
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const display = (x: number) =>
  Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)))
const lut = Float32Array.from({ length: 256 }, (_, i) => linear(i / 255))
for (const id of keys.length ? keys : subjects) {
  assert.ok(subjects.includes(id))
  const input = rows.get(id)
  const { extentM, binding } = input
  const frame = lossless(root, id)
  const { width, height } = frame,
    n = width * height
  const pin = read(join(root, 'native/basis', id + '.json'))
  assert.equal(frame.sha256, pin.lossless)
  assert.deepEqual([binding.metal, binding.mask], [0, null])
  const surface = unpack(root, input, input.colorKey),
    r = unpack(root, input, 'Rough')
  assert.equal(surface.length, n * 3)
  const rowsR = r.length / (width * 3)
  assert.ok(rowsR === height || rowsR === height + 1)
  const bytes = readFileSync(join(root, 'reference', id, 'height.png'))
  assert.equal(hash(bytes), input.pins.heightPng[0])
  const h = PNG.sync.read(bytes, { skipRescale: true })
  assert.equal(h.width, width)
  assert.ok(h.height === height || h.height === height + 1)
  const { zero, scaleM, encoding } = binding.height,
    peak = 2 ** h.depth - 1
  const normal = new Float32Array(3 * n),
    heightM = new Float32Array(n),
    roughness = new Float32Array(n)
  const level = (x: number) => (encoding === 'sRGB' ? linear(x / peak) : x / peak)
  const depth = (k: number) =>
    scaleM *
    (0.2126 * level(h.data[k]) + 0.7152 * level(h.data[k + 1]) + 0.0722 * level(h.data[k + 2]) - zero)
  const rough = (j: number) => (r[j] + r[j + 1] + r[j + 2]) / 765
  for (let i = 0; i < n; i++) {
    const k = 4 * i,
      j = 3 * i
    const x = 2 * frame.data[k] - frame.peak,
      y = 2 * frame.data[k + 1] - frame.peak,
      z = 2 * frame.data[k + 2] - frame.peak
    const length = Math.sqrt(x * x + y * y + z * z)
    normal[j] = x / length
    normal[j + 1] = y / length
    normal[j + 2] = z / length
    // For H+1 source rows the registered destination footprint overlaps
    // exactly two rows, with proportions (H-y)/(H+1) and (y+1)/(H+1).
    const t = (Math.floor(i / width) + 1) / (height + 1)
    heightM[i] = h.height === height ? depth(k) : depth(k) * (1 - t) + t * depth(k + 4 * width)
    roughness[i] = rowsR === height ? rough(j) : rough(j) * (1 - t) + t * rough(j + 3 * width)
  }
  const ref = {
    width,
    height,
    extentM,
    color: Float32Array.from(surface, (x) => lut[x]),
    normal,
    heightM,
    roughness,
    metallic: new Float32Array(n),
    resolutionM: (scaleM * (encoding === 'sRGB' ? 2.4 / 1.055 : 1)) / peak,
  }
  const reference = { ...ref, captures: captures(ref) }
  const lit = (name: string, pixels: Float32Array) => {
    const data = Buffer.alloc(n * 4, 255)
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) data[4 * i + c] = display(pixels[3 * i + c])
    const bytes = PNG.sync.write(Object.assign(new PNG({ width, height }), { data }), {
      deflateLevel: 3,
      filterType: 1,
    })
    writeFileSync(join(folder, id + '-' + name + '.png'), bytes)
    return hash(bytes)
  }
  const observation = (
    set: MaterialSampleSet & { captures: ReturnType<typeof captures> },
    side: string,
  ) => {
    const { captures: images } = set
    assert.ok(images)
    return {
      statistics: describe(set),
      maps: Object.fromEntries(
        (['diffuse', 'directional', 'hdri'] as const).map((name) => [
          name,
          lit(side + '-' + name, images[name]),
        ]),
      ),
    }
  }
  const samples = []
  const original = observation(reference, 'original')
  for (const side of ['before', 'after']) {
    const prefix = join(root, 'native', side, id)
    const meta = read(prefix + '.json')
    assert.deepEqual([width, height, extentM], [meta.width, meta.height, meta.extentM])
    const raw = readFileSync(prefix + '.bin')
    assert.equal(hash(raw), meta.sha256)
    const tile = {
      x: 0,
      y: 0,
      width,
      height,
      planes: Array.from(
        { length: 4 },
        (_, i) => new Float32Array(raw.buffer, raw.byteOffset + 16 * i * n, 4 * n),
      ),
    }
    const { set, alpha } = tileValues(tile, extentM)
    const form = { ...set, captures: captures(set, 'plane', alpha) }
    const score = compareMaterial(
      pin.profile.negativeZ ? { ...reference, normal: undefined, captures: undefined } : reference,
      form,
    )
    assert.notEqual(score.status, 'invalid', JSON.stringify(score))
    samples.push({
      side,
      key: meta.key,
      raw: meta.sha256,
      ...observation(form, side),
      grade: {
        status: score.status,
        emss: fixed(score.emss),
        scores: score.scores.map(fixed),
        reasons: score.reasons,
      },
    })
    console.log(id, side, score.emss, score.status)
  }
  const record = {
    id,
    width,
    height,
    extentM,
    channelRows: { color: height, normal: height, height: h.height, roughness: rowsR },
    negativeZ: pin.profile.negativeZ,
    original,
    samples,
  }
  writeFileSync(join(folder, id + '.json'), JSON.stringify(record) + '\n')
}
if (subjects.every((id) => existsSync(join(folder, id + '.json')))) {
  const packets = subjects.map((id) => read(join(folder, id + '.json')))
  writeFileSync(new URL('native-cards.json', import.meta.url), JSON.stringify(packets, null, 2) + '\n')
}
