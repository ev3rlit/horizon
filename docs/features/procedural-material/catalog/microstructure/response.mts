// Sample the local linear contributions of an already submitted graph.
// A pigment blend is bilinear in tint and layer share. The four physical
// height contributions add in metres *before* the normal is normalized.
// No scene, material or shader variant is constructed here.
import assert from 'node:assert/strict'
import { mkdirSync, existsSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createMaterialGraph } from '@everlight/rendering/material'
import {
  materialSampler,
  type SampleInstruction,
} from '../../../../../packages/rendering/src/features/material/sample'
import { catalogHost } from '../../../../../examples/rendering/materials/catalog/index'
import { hash, read, readReference } from '../improvement/reference.mjs'
import { rows } from '../audit.mjs'
import { original, scope, geometry, index, summary, spectra, readGraph } from './prior.mjs'
import { describe, bands } from './measures.mts'
import { event } from './ledger.mjs'

const [prior, work, part = '0', count = '1', ...subset] = process.argv.slice(2)
const repeat = subset[0] === '--repeat'
if (repeat) subset.shift()
const observation = repeat ? 'repeat' : 'response'
const dir = join(work, observation)
mkdirSync(dir, { recursive: true })
const sources = index(rows, 'asset_id')
const projection = (c: readonly number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
const positions = [
  [0.23, 0.18],
  [0.81, 0.29],
  [0.31, 0.73],
  [0.72, 0.82],
]
// The second iteration observes the already registered N6 graph over
// the entire coarse plane. Each quadrant has a separate mip chain.
const quadrants = [
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
]
const lanes = 17,
  large = 64,
  small = repeat ? 64 : 32
const size = positions.length * (large * large + small * small)
const affected = scope(join(prior, 'native/after-graphs'))
assert.ok(subset.every((id) => affected.has(id)))
let done = 0
for (const [i, id] of [...affected.keys()].entries()) {
  if (i % +count !== +part || (subset.length && !subset.includes(id))) continue
  const old = original.get(id)
  if (old.metric === 'opening') continue
  if (repeat && (old.samples[1].emss == null || summary.get(id).measurement.emss == null)) continue
  const stage = repeat ? 'n6' : existsSync(join(work, 't7/paired', id + '.json')) ? 't7' : 'p6'
  const file = join(work, stage, 'paired', id)
  const { key, serial, digest, params } = read(file + '.json')
  const data = join(dir, id)
  if (existsSync(data + '.json')) {
    const saved = read(data + '.json')
    assert.deepEqual(
      [saved.key, saved.serial, saved.samples, saved.sha],
      [key, serial, size, hash(readFileSync(data + '.bin'))],
      id,
    )
    continue
  }
  event(work, { stage: observation, id, serial, status: 'start' })
  try {
    const state = createMaterialGraph({ ...catalogHost, source: readGraph(file + '.graph', key) }).read()
    assert.ok(state.plan && state.valid && state.digest === digest, id)
    const { steps, origins, surface } = state.plan
    const slot = (name: string) => {
      const result = origins.find((p) => p.call.length === 2 && p.call[1] === name)?.ports.value
      assert.ok(typeof result === 'number', id + ' ' + name)
      return result
    }
    const plan: SampleInstruction[] = steps.map(() => ({}))
    type Matter = ReturnType<ReturnType<typeof materialSampler>>
    const taps = new Map<number, NonNullable<SampleInstruction['store']>>()
    function trace<T>(k: number) {
      // A disabled displacement may share its input register verbatim.
      // Each observer must see the same sample until the last read.
      const stack = taps.get(k) ?? []
      taps.set(k, stack)
      plan[k].store = stack
      return (): T => stack[0] as T
    }
    const base = trace<Matter>(steps[slot('granulated')].args[0])
    const color = trace<readonly number[]>(slot('grainsColor'))
    const granulated = trace<Matter>(slot('granulated'))
    const presence = params.fade && trace<{ v: number }>(slot('presence'))
    const broad = params.foundation && trace<Matter>(slot('foundation'))
    const ink = params.region?.pigment
    const mix = ink && trace<{ v: number }>(steps[steps[slot('faceFinish')].args[1]].args[2])
    const getPores = params.region ? trace<Matter>(slot('pores')) : undefined
    const { extentM, width, height, basisHash, sourceHash } = old
    const sample = materialSampler(surface, {}, extentM, plan)
    const records = new Float32Array(lanes * size)
    const gain = params.reliefGain
    const shift = params.datumM
    const center = projection(params.pigment[1])
    const h = (m: Matter) => m.depth * (m.relief - 0.5)
    const axis = (m: Matter, k: number) => (k === 2 ? h(m) : m.slope.g[k])
    let row = 0,
      maxError = 0
    function visit(x: number, y: number, dx: number, dy: number, w: number, n: number) {
      const value = sample((x + 0.5 - w * 0.5) * dx, (n * 0.5 - y - 0.5) * dy, Math.max(dx, dy))
      const raw = base(),
        grain = projection(color()),
        glaze = granulated()
      const p = presence ? presence().v : 1,
        a = mix ? mix().v : 0
      const left = projection(raw.color),
        painted = projection(glaze.color)
      const target = projection(value.color) - (1 - a) * painted
      const foundation = broad ? broad() : null
      const pores = getPores ? getPores() : value
      records[row] = left
      records[row + 1] = p * (center - left)
      records[row + 2] = p * (grain - center)
      records[row + 3] = a
      records[row + 4] = target
      maxError = Math.max(maxError, Math.abs(painted - left - params.lumaDetail * p * (grain - left)))
      for (let k = 0; k < 3; k++) {
        const b = gain * axis(raw, k),
          datum = k === 2 ? shift : 0
        const f = foundation ? axis(foundation, k) - b - datum : 0
        const fine = axis(pores, k) - b - f - datum
        const top = axis(value, k) - axis(pores, k)
        const start = row + 5 + k * 4
        records[start] = b
        records[start + 1] = f
        records[start + 2] = fine
        records[start + 3] = top
        const r = records[start] + records[start + 1] + records[start + 2] + records[start + 3] + datum
        maxError = Math.max(
          maxError,
          Math.abs(r - axis(value, k)) / Math.max(1, Math.abs(axis(value, k))),
        )
        if (!params.normalDepthM) assert.ok(Math.abs(fine) < 1e-8, id + ' fine term')
      }
      for (const stack of taps.values()) stack.length = 0
      row += lanes
    }
    for (const [w, n, k, windows] of [
      [width, height, large, positions],
      [128, 128, small, repeat ? quadrants : positions],
    ] as const) {
      const dx = extentM[0] / w,
        dy = extentM[1] / n
      for (const [u, v] of windows) {
        const origin = (l: number, t: number) =>
          Math.max(0, Math.min(l - k, 4 * Math.round((l * t - k / 2) / 4)))
        const x0 = origin(w, u),
          y0 = origin(n, v)
        for (let y = y0; y < y0 + k; y++) for (let x = x0; x < x0 + k; x++) visit(x, y, dx, dy, w, n)
      }
    }
    assert.equal(row, records.length)
    assert.ok(maxError < 0.00001, id + ' decomposition ' + maxError)
    assert.ok(records.every(Number.isFinite))
    const { set } = readReference(prior, sources.get(id))
    const ref = summary.get(id).reference
    const high = read(join(work, 'input', id + '.json'))
    const info = {
      id,
      stage,
      serial,
      key,
      digest,
      sourceHash,
      basisHash,
      positions,
      ...(repeat && { quadrants }),
      lanes,
      large,
      small,
      samples: size,
      maxError,
      sha: hash(records),
      target: [
        { ...high, angle: geometry.get(id).profile.angles.slice(0, 3), bands: spectra.get(id).source },
        { ...describe(set), angle: ref.angleDeg, bands: bands(set, !!ref.angleDeg) },
      ],
    }
    writeFileSync(data + '.bin', records)
    writeFileSync(data + '.json', JSON.stringify(info) + '\n')
    event(work, { stage: observation, id, serial, status: 'checked' })
    if (++done % 12 === 0 || subset.length) console.log(part, done, id, stage, maxError)
  } catch (error) {
    event(work, { stage: observation, id, serial, status: 'failed', error: String(error).slice(0, 280) })
    throw error
  }
}
console.log('done', part, done)
