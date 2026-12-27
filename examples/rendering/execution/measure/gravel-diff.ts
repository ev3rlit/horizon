// Compare like-for-like day probes in evaluation order. Keep the raw numeric
// inputs beside the first disagreement so a smaller material test can replay it.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { coordinates, fields, instrument, taps, type readGround } from './gravel'
import { referenceCells } from './gravel-reference'
import { frames, scenes, type Scene } from './day'
import { tape } from '../battle'

type Row = Awaited<ReturnType<typeof readGround>>
type File = {
  kind: string
  api: 'webgpu' | 'webgl2'
  browser: string
  adapter: { adapter: unknown; viewport: unknown }
  data: {
    name: Scene
    config: unknown
    tape: unknown
    tap: string
    source: { original: string; modified: string }
    sequence: Row[]
  }
}
type Values = Record<string, number | null>
const control = ['light.r', 'light.g', 'light.b', 'rgb.r', 'rgb.g', 'rgb.b']
const order = [...taps, ...control]

function flatten(result: ReturnType<typeof referenceCells>, prefix: string) {
  const output: Values = {}
  for (const [name, value] of Object.entries(result)) {
    if (typeof value === 'number') output[prefix + name] = value
    else value.forEach((v, i) => (output[prefix + name + '.' + 'xyzw'[i]] = v))
  }
  return output
}

export function comparePoint(a: Values, b: Values) {
  const observed: Values = {}
  const cpu: Values[] = [{}, {}]
  for (const key of order) {
    if (!(key in a && key in b)) return { status: 'missing', key }
    const left = a[key],
      right = b[key]
    if (left === null && right === null && key.startsWith('310.')) {
      if (fields.every((f) => a['310.' + f] === null && b['310.' + f] === null)) continue
    }
    if (left === null || right === null) return { status: 'unavailable', key, left, right }
    if (key.endsWith('.shown')) {
      const seed = key.startsWith('300.') ? 300 : 310,
        prefix = seed + '.'
      for (const [i, values] of [a, b].entries()) {
        const read = (name: string) => values[prefix + name]!
        const vec = (name: string) => ['x', 'y', 'z'].map((axis) => read(name + '.' + axis))
        Object.assign(
          cpu[i],
          flatten(
            referenceCells(
              {
                place: vec('place'),
                cell: vec('cell'),
                size: vec('size'),
                width: read('width'),
                seed: read('seed'),
                turn: [0, 1, 2].map((c) => vec('turn[' + c + ']')),
              },
              seed,
            ),
            prefix,
          ),
        )
      }
    }
    const expected = cpu.map((c) => c[key])
    if (left !== right || (key in cpu[0] && (left !== expected[0] || right !== expected[1])))
      return {
        status: 'difference',
        key,
        left,
        right,
        expected: key in cpu[0] ? expected : undefined,
        inputs: observed,
      }
    observed[key] = left
  }
  return { status: 'equal' }
}

export function gravelDiff(paths: string[]) {
  const samples = new Map<string, Values[]>()
  const sources = new Map<string, string>()
  const adapters = new Map<string, unknown>()
  let common: unknown
  let pixels: number[][] = []
  for (const path of paths) {
    const { kind, api, browser, adapter, data } = JSON.parse(readFileSync(path, 'utf8')) as File
    assert.equal(kind, 'gravel')
    assert(['webgpu', 'webgl2'].includes(api))
    const { name, config, tap, source, sequence } = data
    assert.deepEqual(config, scenes[name])
    assert.deepEqual(data.tape, tape)
    const { width, height } = scenes[name]
    assert.deepEqual(adapter.viewport, { width, height, dpr: 1 })
    if (adapters.has(api)) assert.deepEqual(adapters.get(api), adapter.adapter)
    adapters.set(api, adapter.adapter)
    assert.equal(sequence.length, frames)
    const identity = { browser, name, history: sequence.map(({ samples, ...meta }) => meta) }
    if (common) assert.deepEqual(identity, common)
    common = identity
    if (sources.has(api)) assert.equal(sources.get(api), source.original)
    sources.set(api, source.original)
    assert.equal(
      source.modified,
      tap === 'control'
        ? source.original
        : instrument(source.original, api === 'webgpu' ? 'wgsl' : 'glsl', tap),
    )
    const xy = coordinates(width, height)
    pixels = xy
    const rows = samples.get(api) ?? Array.from({ length: frames * xy.length }, (): Values => ({}))
    samples.set(api, rows)
    sequence.forEach((row, i) => {
      assert.equal(row.seq, i)
      assert.equal(row.through, Math.round((i * 1e6) / 60))
      assert.equal(row.tick, 2 * i)
      assert.equal(row.revision, 2 * i + 1)
      assert.deepEqual(row.renderSize, [width, height])
      assert.deepEqual(row.outputSize, [width, height])
      assert.deepEqual(
        row.samples.map((s) => [s.x, s.y]),
        xy,
      )
      row.samples.forEach(({ values }, n) => {
        const target = rows[i * xy.length + n]
        const keys = tap === 'control' ? control : [tap]
        assert.equal(values.length, keys.length)
        keys.forEach((k, j) => {
          assert(!(k in target), 'Duplicate ' + api + ' ' + k)
          assert(values[j] === null || Number.isFinite(values[j]))
          target[k] = values[j]
        })
      })
    })
  }
  const left = samples.get('webgpu'),
    right = samples.get('webgl2')
  assert(left && right, 'Both API captures are required')
  const results = left.map((row, i) => ({
    frame: Math.floor(i / pixels.length),
    xy: pixels[i % pixels.length],
    ...comparePoint(row, right[i]),
  }))
  return {
    kind: 'gravel-diff',
    common,
    adapters: Object.fromEntries(adapters),
    order,
    files: paths,
    results,
  }
}
