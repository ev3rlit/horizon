// P7. Node side only. The browser returns paired, linear RGB arrays for exactly
// the same padded sensor coordinates. Never score a scaled screenshot.
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { digest, load64, mean, metrics, names, read, reference, seeds, stats } from './metrics.mjs'

const published = new URL(
  '../../../../docs/features/rendering/offline-path-tracing/evidence/03-native/stratified/',
  import.meta.url,
)
const local = new URL('../../../../artifacts/pt-native/stratified/', import.meta.url)
const base = existsSync(new URL('sealed.json', published)) ? published : local
const file = (path) => new URL(path, base)
export function oracle(name) {
  assert(
    existsSync(file('sealed.json')),
    'Complete the native independent estimates with oracle/native.mjs first',
  )
  const seal = JSON.parse(readFileSync(file('sealed.json')))
  assert.deepEqual(seal.reference, reference)
  assert.equal(seal.implementation, digest(readFileSync(file('sources.sha256'))))

  const sealed = seal.results[name]
  const input = JSON.parse(readFileSync(file(name + '.input.json')))
  assert.equal(input.sha256, sealed.input)
  if (name !== 'room') assert.deepEqual(input.frame.size, read('shots').views[names.indexOf(name)].size)
  const avg = load64(file(name + '.mean.f64'))
  assert.equal(digest(avg), sealed.mean)
  const [a, b] = reference.seeds.map((seed, i) => {
    const samples = load64(file(name + '.' + seed + '.f64'))
    assert.equal(digest(samples), sealed.halves[i])
    return samples
  })
  assert.deepEqual(
    avg,
    a.map((v, i) => (v + b[i]) * 0.5),
  )
  for (const [zone, row] of Object.entries(metrics(name, a, avg, b))) {
    assert(
      sealed.zones[zone].stable &&
        row.nrmse <= reference.maxSplitNRMSE &&
        Math.abs(row.bias) <= reference.maxSplitBias,
      name + '.' + zone + ' reference split',
    )
  }
  return avg
}

const samples = new Map()
const counts = new Map()
function sample(name) {
  if (!samples.has(name)) {
    const data = oracle(name)
    assert.equal(data.length, counts.get(name))
    samples.set(name, data)
  }
  return samples.get(name)
}
const areas = []
const pad = 2 * (1 + 2 + 4)
for (const [index, { size, roi }] of read('shots').views.entries()) {
  const name = names[index]
  let offset = 0
  for (const [zone, [x, y, w, h]] of Object.entries(roi)) {
    const u = Math.max(0, x - pad),
      v = Math.max(0, y - pad)
    const tile = {
      x: u,
      y: v,
      width: Math.min(size[0], x + w + pad) - u,
      height: Math.min(size[1], y + h + pad) - v,
    }
    areas.push({ name, zone, size, tile, roi: [x, y, w, h], offset, seeds })
    offset += w * h * 9
  }
  counts.set(name, offset)
}

export function regions() {
  for (const name of counts.keys()) sample(name)
  return structuredClone(areas)
}

function region(name, zone) {
  const item = areas.find((r) => r.name === name && r.zone === zone)
  assert(item, 'Unknown ROI ' + name + '.' + zone)
  return item
}

function crop(area, rgb) {
  const {
    roi: [x, y, w, h],
    tile,
  } = area
  assert.equal(rgb.length, tile.width * tile.height * 3, 'Expected a padded linear RGB tile')
  assert(rgb.every(Number.isFinite), 'Nonfinite linear channel')
  const data = new Float64Array(w * h * 3)
  for (let j = 0; j < h; j++) {
    const row = 3 * ((j + y - tile.y) * tile.width + x - tile.x)
    data.set(rgb.slice(row, row + 3 * w), 3 * w * j)
  }
  return data
}

function score(area, rgb) {
  const { name, zone, offset } = area
  const sensor = crop(area, rgb)
  // The established scorer sums E+D+I. Insert the already summed RGB in
  // a scratch region and leave all other regions untouched.
  const ref = sample(name),
    row = ref.slice()
  row.fill(0, offset, offset + sensor.length * 3)
  for (let i = 0; i < sensor.length; i += 3) row.set(sensor.subarray(i, i + 3), offset + 3 * i)
  return { ...metrics(name, row, ref)[zone], hash: digest(sensor) }
}

/** Score a single paired, full-support tile. Keep the API/device label outside the returned row. */
export function measure({ name, zone, seed, spp, raw, restored }) {
  assert(seeds.includes(seed) && [16, 256].includes(spp), 'Unregistered seed or SPP')
  const a = region(name, zone)
  return { name, zone, seed, spp, raw: score(a, raw), restored: score(a, restored) }
}

/** Group one device's results. A partial set never produces a pass. */
export function summarize(measures) {
  const rows = [],
    missing = [],
    seen = new Set()
  for (const row of measures) {
    region(row.name, row.zone)
    assert(seeds.includes(row.seed) && [16, 256].includes(row.spp))
    const key = [row.name, row.zone, row.seed, row.spp].join('.')
    assert(!seen.has(key), 'Duplicate measurement ' + key)
    seen.add(key)
  }
  for (const { name, zone } of areas)
    for (const spp of [16, 256]) {
      const subset = measures.filter((m) => m.name === name && m.zone === zone && m.spp === spp)
      const absent = seeds.filter((seed) => !subset.some((m) => m.seed === seed))
      if (absent.length) missing.push({ name, zone, spp, seeds: absent })
      if (!subset.length) continue
      const median = (key) => stats(subset.map((m) => m[key].nrmse)).median
      const raw = median('raw'),
        restored = median('restored')
      const bias = mean(subset.map((m) => m.restored.bias))
      const limit = spp === 256 ? raw + 0.01 : zone === 'bridge' || zone === 'left' ? 0.8 * raw : null
      const pass = absent.length === 0 && Math.abs(bias) <= 0.03 && (limit === null || restored <= limit)
      rows.push({ name, zone, spp, count: subset.length, raw, restored, bias, limit, pass })
    }
  return { pass: missing.length === 0 && rows.every((row) => row.pass), rows, missing }
}

/** Online Welford reduction of the fixed N camera. Keeps one pair of tiles in memory. */
export function flicker(name, zone) {
  const a = region(name, zone)
  let frame = 0
  const count = a.roi[2] * a.roi[3]
  const accumulator = () => ({ avg: new Float64Array(count), m2: new Float64Array(count) })
  const spatial = accumulator(),
    temporal = accumulator()
  function add(state, rgb) {
    const values = crop(a, rgb)
    if (frame < 8) return
    for (let i = 0; i < count; i++) {
      const y = 0.2126 * values[3 * i] + 0.7152 * values[3 * i + 1] + 0.0722 * values[3 * i + 2]
      const d = y - state.avg[i]
      state.avg[i] += d / (frame - 7)
      state.m2[i] += d * (y - state.avg[i])
    }
  }
  return {
    push(index, onlySpatial, withHistory) {
      assert.equal(index, frame)
      assert(frame < 64)
      add(spatial, onlySpatial)
      add(temporal, withHistory)
      frame++
    },
    result() {
      assert.equal(frame, 64)
      const rms = (state) => Math.sqrt(mean(state.m2) / 55)
      const base = rms(spatial),
        restored = rms(temporal)
      const drift = (mean(temporal.avg) - mean(spatial.avg)) / Math.max(0.01, mean(spatial.avg))
      const target = zone === 'bridge' || zone === 'left'
      return {
        name,
        zone,
        frames: frame,
        base,
        restored,
        drift,
        pass: !target || (base > 0 && restored > 0 && restored <= 0.7 * base && Math.abs(drift) <= 0.03),
      }
    },
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  // Sensitivity checks on the sealed inputs, not device evidence.
  const passed = []
  for (const a of areas) {
    const {
      name,
      zone,
      offset,
      tile,
      roi: [x, y, w, h],
    } = a
    const rgb = new Float64Array(tile.width * tile.height * 3).fill(1e6)
    const ref = sample(name)
    for (let j = 0; j < w * h; j++)
      for (let c = 0; c < 3; c++) {
        const k = offset + 9 * j + c
        rgb[3 * ((y + Math.floor(j / w) - tile.y) * tile.width + x + (j % w) - tile.x) + c] =
          ref[k] + ref[k + 3] + ref[k + 6]
      }
    const test = measure({ name, zone, seed: seeds[0], spp: 16, raw: rgb, restored: rgb })
    assert.equal(test.raw.nrmse, 0)
    assert.equal(test.restored.bias, 0)
    const shifted = score(
      a,
      rgb.map((v) => v * 1.1),
    )
    assert(shifted.bias > 0.03)
    for (const seed of seeds) for (const spp of [16, 256]) passed.push({ ...test, seed, spp })
  }
  assert(summarize(passed).pass)
  assert(!summarize(passed.slice(1)).pass)
  assert.throws(() => summarize([...passed, passed[0]]))
  console.log(
    'Verified both reference halves, padding, bias and sample coverage for',
    areas.length,
    'regions',
  )
}
