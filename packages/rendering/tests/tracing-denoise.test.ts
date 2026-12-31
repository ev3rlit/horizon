import assert from 'node:assert/strict'
import { test } from 'node:test'
import { codeOf } from './host-kit'
import { render } from '../src/render'
import { createRecordingDevice } from '../src/device/recording'
import { linkProgram } from '../src/shader'
import { restore, restoreGpu, reconstruction, type History } from '../src/tracing/denoise'
import type { RawFilm } from '../src/tracing/types'

function frame(width = 9, height = 5, spp = 1): RawFilm {
  const n = width * height
  const plane = (v = 0) => new Float32Array(n).fill(v)
  const rgb = (v = 0) => new Float32Array(n * 3).fill(v)
  const normal = rgb()
  for (let i = 0; i < n; i++) normal[3 * i + 2] = 1
  return {
    width,
    height,
    spp,
    key: 'fixed',
    emission: rgb(),
    direct: rgb(),
    indirect: rgb(),
    normal,
    albedo: rgb(0.3),
    roughness: plane(0.55),
    varianceDirect: plane(),
    varianceIndirect: plane(),
    depth: plane(4),
    material: new Int32Array(n),
    instance: new Int32Array(n),
    motion: new Float32Array(n * 2),
  }
}
function pixel(rgb: Float32Array, i: number, y: number) {
  rgb.fill(y, i * 3, i * 3 + 3)
}
function noise(seed: number) {
  let k = seed
  return () => {
    k = (Math.imul(k, 1664525) + 1013904223) >>> 0
    return k / 4294967296
  }
}

test('three spatial levels are ordinary composable image passes on both backends', () => {
  const doc = reconstruction(3)
  assert.deepEqual(render.parse(render.serialize(doc)), doc)
  for (const compute of [false, true]) {
    const device = createRecordingDevice({ compute })
    const plan = render.compile(doc, device.capabilities)
    const levels = plan.passes.filter((p) => p.pass.type === 'image')
    assert.equal(levels.length, 3)
    for (const [i, level] of levels.entries()) {
      const code = linkProgram(level, 0, plan, device.language)
      assert.equal(code.bindings.filter((b) => b.kind === 'texture').length, 5)
      assert.equal(code.bindings.find((b) => b.kind === 'uniforms')?.values.spacing.value, 1 << i)
      assert(code.wgsl?.source.code.includes('kernel') || code.glsl?.fragment.code.includes('kernel'))
      if (i)
        assert.deepEqual(
          level.pass.reads?.slice(0, 2).map((read) => read.resource),
          levels[i - 1].pass.writes?.map((write) => write.resource),
        )
    }
  }
})

test('M synthetic control: eight paired 16 SPP crops preserve E, protect raw and reduce noise independently', () => {
  const errors = []
  for (const seed of [1306, 1879, 2371, 3583, 4549, 6151, 7489, 9973]) {
    const next = noise(seed),
      f = frame(37, 34, 16)
    for (let i = 0; i < f.depth.length; i++) {
      pixel(f.direct, i, 1 + next() - 0.5)
      pixel(f.indirect, i, 0.5 + next() * 0.5 - 0.25)
      if (i % 37 === 18) pixel(f.emission, i, 10)
    }
    f.varianceDirect.fill(1 / 12)
    f.varianceIndirect.fill(1 / 48)
    const before = structuredClone(f)
    const raw = restore(f),
      out = restore(f, { iterations: 3 })
    let rawMSE = 0,
      restoredMSE = 0,
      bias = 0
    for (let y = 14; y < 20; y++)
      for (let x = 14; x < 23; x++) {
        const c = 3 * (37 * y + x),
          target = 1.5 + f.emission[c]
        rawMSE += (raw.radiance[c] - target) ** 2
        restoredMSE += (out.radiance[c] - target) ** 2
        bias += out.radiance[c] - target
        assert.equal(out.radiance[c], Math.fround(f.emission[c] + out.direct[c] + out.indirect[c]))
      }
    errors.push({ ratio: Math.sqrt(restoredMSE / rawMSE), bias: bias / 54 / 1.5 })
    assert.deepEqual(f, before)
    assert.equal(out.history, undefined)
    out.direct.fill(1000)
    raw.indirect.fill(-1)
    assert.deepEqual(f, before)
  }
  const ratios = errors.map((row) => row.ratio).sort((a, b) => a - b)
  assert((ratios[3] + ratios[4]) * 0.5 <= 0.8)
  assert(Math.abs(errors.reduce((sum, row) => sum + row.bias, 0) / 8) <= 0.03)
})

test('N synthetic flat surface: 64 distinct 1 SPP frames, eight discarded, temporal flicker RMS decreases without a brightness shift', () => {
  let history: History | undefined
  const pair = [[], []] as Float32Array[][]
  const next = noise(1306)
  for (let index = 0; index < 64; index++) {
    const f = frame(15, 11)
    for (let i = 0; i < f.depth.length; i++) pixel(f.direct, i, 0.5 + next())
    const plain = restore(f, { iterations: 3 })
    const filtered = restore(f, { iterations: 3, frames: 8, history })
    history = filtered.history
    assert(history && history.length.every((h) => h === Math.min(index + 1, 8)))
    if (index >= 8) {
      pair[0].push(plain.radiance)
      pair[1].push(filtered.radiance)
    }
  }
  const moments = pair.map((seq) => {
    let fluctuation = 0,
      sum = 0
    for (let i = 0; i < seq[0].length; i++) {
      const avg = seq.reduce((s, r) => s + r[i], 0) / seq.length
      fluctuation += seq.reduce((s, r) => s + (r[i] - avg) ** 2, 0) / (seq.length - 1)
      sum += avg
    }
    return { rms: Math.sqrt(fluctuation / seq[0].length), mean: sum / seq[0].length }
  })
  assert(moments[1].rms > 0 && moments[1].rms <= 0.7 * moments[0].rms, JSON.stringify(moments))
  assert(Math.abs(moments[0].mean - moments[1].mean) <= 0.03 * moments[0].mean)
})

test('N moving two-pixel line: off, on, occlusion, disocclusion and cut reject all stale contribution', () => {
  let history: History | undefined
  for (let index = 0; index < 32; index++) {
    const f = frame(42, 3)
    const x = index + 3,
      blocked = index === 14 || index === 15
    const lit = !blocked && (index < 8 || index >= 12)
    for (let y = 0; y < f.height; y++)
      for (let u = x; u <= x + 1; u++) {
        const i = y * f.width + u
        if (blocked) {
          f.instance[i] = 1
          f.depth[i] = 2
        }
        if (lit) pixel(f.emission, i, 1)
      }
    if (index === 24) history = undefined
    const out = restore(f, { iterations: 3, frames: 8, history })
    history = out.history!
    if (index === 24) assert(history.length.every((h) => h === 1))
    if (index === 8 || index === 16) assert.equal(history.length[x], 1)
    let total = 0,
      center = 0
    for (let u = 0; u < f.width; u++) {
      const value = out.radiance[3 * u]
      if (!lit || u < x || u > x + 1) assert(value <= 0.01)
      total += value
      center += value * u
    }
    if (lit) assert(total > 0 && Math.abs(center / total - x - 0.5) <= 0.5)
    else assert.equal(total, 0)
  }
})

test('N direct-light step and different adjacent instances never bleed across a one-pixel edge', () => {
  for (const edge of ['surface', 'light', 'single']) {
    const f = frame(30, 7, edge === 'single' ? 1 : 16)
    for (let i = 0; i < f.depth.length; i++) {
      const right = i % 30 >= 15
      pixel(f.direct, i, Number(right))
      if (edge === 'surface') {
        f.instance[i] = Number(right)
        f.varianceDirect[i] = 100
      }
    }
    assert.deepEqual(restore(f, { iterations: 3 }).direct, f.direct)
  }
})

test('fractional reprojection renormalizes accepted taps, checks expected depth and rejects reactive samples', () => {
  const f = frame(4, 1)
  f.direct.set([1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4])
  f.instance[1] = 7
  const history = restore(f, { frames: 8 }).history!
  const prev = structuredClone(history)
  f.instance.fill(0)
  f.depth.fill(5)
  f.motion!.set([0.5, 0, 1.5, 0, 0, 0, 0, 0])
  const expectedDepth = Float32Array.of(4, 4, 4, 5)
  const next = restore(f, { history, frames: 8, expectedDepth, reactive: Uint8Array.of(0, 0, 1, 0) })
  assert.deepEqual([...next.history!.length], [2, 2, 1, 1])
  assert.equal(next.direct[0], 1)
  assert.equal(next.direct[3], 2.75)
  assert.deepEqual(history, prev)
  next.direct.fill(0)
  assert.equal(next.history!.direct[3], 2.75)
})

test('no prior support, offscreen, reversed normals, changed material and independent view yield a fresh sample', () => {
  const f = frame(5, 1)
  const history = restore(f, { frames: 8 }).history!
  f.motion![0] = NaN
  f.motion![2] = -2
  f.normal[8] = -1
  f.material[3] = 8
  f.instance[4] = -1
  f.direct.fill(3)
  const out = restore(f, { history, frames: 8 })
  assert.deepEqual(out.direct, f.direct)
  assert(out.history?.length.every((h) => h === 1))
  assert(restore(frame(3), { frames: 8, history }).history?.length.every((h) => h === 1))
  assert(restore(frame(5, 1), { frames: 7, history }).history?.length.every((h) => h === 1))
  assert(restore(frame(5, 1), { frames: 8 }).history?.length.every((h) => h === 1))
})

test('guide and role errors are diagnosed before touching a GPU', async () => {
  const f = frame()
  const device = {} as GPUDevice
  await assert.rejects(
    restoreGpu({ ...f, motion: undefined }, { frames: 8 }, device),
    codeOf('render.trace.guide'),
  )
  await assert.rejects(
    restoreGpu({ ...f, normal: new Float32Array(1) }, { iterations: 3 }, device),
    codeOf('render.trace.guide'),
  )
  for (const options of [
    { iterations: 6 },
    { iterations: 0 },
    { frames: 0 },
    { frames: 33 },
    { frames: 1.2 },
  ]) {
    assert.throws(() => restore(f, options), codeOf('render.trace.policy'))
  }
})

test('stationary frames average independent spatial estimates without filtering an old image twice', () => {
  const f = frame(10, 1)
  f.direct.fill(2)
  const a = restore(f, { frames: 8, iterations: 3, stationary: true })
  a.direct.fill(90)
  f.direct.fill(8)
  const b = restore(f, {
    frames: 8,
    iterations: 3,
    stationary: true,
    history: a.history,
    reactive: Uint8Array.of(1, 0, 0, 0, 0, 0, 0, 0, 0, 0),
  })
  assert.equal(b.direct[0], 8)
  assert.equal(b.direct[3], 5)
  assert.equal(b.history?.resolved?.age[1], 2)
  assert.equal(restore(f, { frames: 8, iterations: 3, history: b.history }).history?.resolved, undefined)
  assert.deepEqual(f.direct, new Float32Array(30).fill(8))
})
