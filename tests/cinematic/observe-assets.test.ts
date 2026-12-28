import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  dependencies,
  affected,
  transformKey,
  gltfSources,
  type AssetRef,
  type Asset,
} from '../../packages/engine/src/observation/index.js'
import { cases, take, denied } from './host-fixture.js'

const testCase = cases['P3-D']
const opts = { base: 'file:///root/scene.json', duration: 2880, select: { language: testCase.language } }
const ref = (id: string, change: Partial<AssetRef> = {}): AssetRef => ({
  logicalId: id,
  output: 'surface',
  role: 'stage',
  ownerPath: ['scene', id],
  revision: 1,
  expectedType: 'material',
  kind: 'required',
  span: [0, 2880],
  ...change,
})
const file = (id: string, reads?: AssetRef[]): Asset => ({
  id,
  uri: id + '.bin',
  revision: 1,
  type: 'material',
  digest: 'hash' + id,
  reads,
})

test('P3-D · active language, missing data, cycles, revisions and unsupported edges fail before IO', () => {
  const roots = [
    ref('platform'),
    ref('jp', { kind: 'conditional', condition: { language: 'ja' } }),
    ref('ko', { kind: 'conditional', condition: { language: 'ko' } }),
  ]
  const input = [file('platform', [ref('surfaceA')]), file('ko')]
  denied(dependencies(roots, input, opts), 'cine.missing')
  const error = dependencies(roots, [...input, file('surfaceA', [ref('platform')])], opts)
  denied(error, 'cine.cycle')
  if (!error.ok) assert.deepEqual(error.error.context.chain, testCase.cycle)
  denied(dependencies(roots, [...input, { ...file('surfaceA'), revision: 2 }], opts), 'cine.conflict')
  const extra = { ...file('surfaceA'), unknown: true }
  denied(dependencies(roots, [...input, extra], opts), 'cine.unsupported')
  assert.deepEqual(
    affected(take(dependencies(roots, [...input, extra], { ...opts, exact: false })), 'surfaceA'),
    [[0, 2880]],
  )
  const optional = [ref('edit-only', { kind: 'edit' }), ref('spare', { kind: 'fallback' })]
  denied(dependencies(optional, [], { ...opts, includeEdit: true }), 'cine.missing')
  denied(dependencies(optional, [], { ...opts, fallbacks: ['spare'] }), 'cine.missing')
  const graph = take(dependencies([...roots, ...optional], [...input, file('surfaceA')], opts))
  assert.deepEqual(
    graph.edges.map((e) => e.resolvedUri),
    ['file:///root/platform.bin', 'file:///root/surfaceA.bin', 'file:///root/ko.bin'],
  )
  const origin = {
    digests: ['v1'],
    output: 'mesh',
    unit: 'm',
    compiler: 'mesh',
    version: 3,
    format: 'f32',
    compression: 'none',
    quality: 'fine',
  }
  const retake = { ...origin, lens: 46 }
  assert.equal(transformKey(origin), transformKey(retake))
  assert.notEqual(transformKey(origin), transformKey({ ...origin, version: 4 }))
})

test('P3-D · union repeated, reversed and shutter-expanded parent ranges. Missing reset widens to end.', () => {
  const library = [file('platform', [ref('surfaceA', { span: [10, 30] })]), file('surfaceA')]
  const cuts = [
    ref('platform', { time: { rate: -1, offset: 100 }, shutter: [1, 2] }),
    ref('platform', { time: { rate: 2, offset: 100 } }),
  ]
  assert.deepEqual(affected(take(dependencies(cuts, library, opts)), 'surfaceA'), [
    [69, 92],
    [120, 160],
  ])
  const graph = take(
    dependencies([ref('surfaceA', { span: testCase.directFrames, feedback: {} })], library, opts),
  )
  assert.deepEqual(affected(graph, 'surfaceA'), [[240, 2880]])
})

test('P3-D · a reset cannot retire feedback still written by a changed input', () => {
  const duration = 400
  const span = [240, 288] as const
  for (const reset of [100, 240, 260, 287, 288, 360, 400]) {
    const graph = take(
      dependencies([ref('surfaceA', { span, feedback: { reset } })], [file('surfaceA')], {
        ...opts,
        duration,
      }),
    )
    const ranges = affected(graph, 'surfaceA')
    // Reset history before sampling that frame. A later write starts a new accumulation.
    function replay(value: number) {
      let accumulated = 0
      return Array.from({ length: duration }, (_, frame) => {
        if (frame === reset) accumulated = 0
        if (frame >= span[0] && frame < span[1]) accumulated += value
        return accumulated
      })
    }
    const old = replay(3)
    const full = replay(5)
    const partial = old.map((value, i) =>
      ranges.some(([lo, hi]) => i >= lo && i < hi) ? full[i] : value,
    )
    assert.deepEqual(partial, full, 'reset at ' + reset)
    assert.deepEqual(ranges, [[240, reset < 288 ? duration : reset]])
  }
  // Feedback in a nested parent includes the shutter tail after retiming.
  const graph = take(
    dependencies(
      [ref('platform', { time: { rate: 2, offset: 0 }, shutter: [1, 2], feedback: { reset: 288 } })],
      [file('platform', [ref('surfaceA', { span: [120, 144] })]), file('surfaceA')],
      { ...opts, duration },
    ),
  )
  assert.deepEqual(affected(graph, 'surfaceA'), [[239, 400]])
})

test('P3-D · reuse unaffected bytes. A 120-frame independent material, shadow and reflection rerun equals full 2880-frame readback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cinematic-affected-'))
  try {
    const roots = ['visible', 'reflection', 'shadow'].map((pass) =>
      ref('surfaceA', { ownerPath: [pass], span: testCase.directFrames, feedback: { reset: 360 } }),
    )
    const plan = take(dependencies(roots, [file('surfaceA')], opts))
    const repeat = affected(plan, 'surfaceA')
    assert.deepEqual(repeat, [[240, 360]])
    // Independent byte reference. The surface contributes directly at 240..287 and its last value is held until reset.
    const full = (v: number) => {
      const out = Buffer.alloc(2880 * 3)
      let held = 0
      for (let i = 0; i < 2880; i++) {
        if (i >= 240 && i < 288) held = v
        if (i === 360) held = 0
        out[i * 3] = i >= 240 && i < 288 ? v : 0
        out[i * 3 + 1] = held
        out[i * 3 + 2] = held / 2
      }
      return out
    }
    const outPath = join(dir, 'planes.bin')
    writeFileSync(outPath, full(128))
    const previous = readFileSync(outPath)
    for (const [a, b] of repeat)
      for (let i = a; i < b; i++) previous.set([i < 288 ? 192 : 0, 192, 96], 3 * i)
    writeFileSync(outPath, previous)
    assert.deepEqual(readFileSync(outPath), full(192))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('P3-D · glTF selected scene closure reads only geometry, skin and material byte sources', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cinematic-gltf-'))
  try {
    const base = pathToFileURL(join(dir, 'stage.gltf')).href
    const gltf = {
      scenes: [{ nodes: [0] }, { nodes: [2] }],
      nodes: [{ mesh: 0, skin: 0, children: [1] }, {}, { mesh: 1 }],
      skins: [{ joints: [1], inverseBindMatrices: 1 }],
      meshes: [
        { primitives: [{ attributes: { POSITION: 0 }, material: 0 }] },
        { primitives: [{ attributes: { POSITION: 2 } }] },
      ],
      accessors: [{ bufferView: 0 }, { bufferView: 1 }, { bufferView: 2 }],
      bufferViews: [0, 1, 2].map((i) => ({ buffer: i, byteLength: 4, byteOffset: 1 })),
      buffers: ['positions', 'matrices', 'forbidden'].map((uri) => ({ uri, byteLength: 5 })),
      materials: [{ normalTexture: { index: 0 } }],
      textures: [{ source: 0 }],
      images: [{ uri: 'normal' }],
    }
    for (const name of ['positions', 'matrices', 'normal']) writeFileSync(join(dir, name), 'abcde')
    const sources = take(gltfSources(gltf, base))
    const data = sources.map(({ uri, offset, length }) =>
      readFileSync(new URL(uri))
        .subarray(offset, length === undefined ? undefined : offset + length)
        .toString(),
    )
    assert.deepEqual(data, ['abcde', 'bcde', 'bcde'])
    denied(gltfSources({ ...gltf, extensionsUsed: ['private'] }, base), 'cine.unsupported')
    denied(gltfSources({ ...gltf, nodes: [{ children: [0] }] }, base), 'cine.cycle')
    denied(gltfSources({ ...gltf, bufferViews: [{ buffer: 0, byteLength: 6 }] }, base), 'cine.range')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
