import { library } from 'everlight-engine/composition'
import {
  expandSource,
  extent,
  feature,
  lifetime,
  pass,
  render,
  texture,
  write,
} from '@everlight/rendering'
import type { Device, Pixels } from '@everlight/rendering/device'
import { evaluateField, fields, sourceField } from '@everlight/rendering/features'
import { createRenderer, type RenderWorld } from '@everlight/rendering/host'
import { advance, battle, skyFrames, take } from '../battle'
import { valley } from '../valley'

const empty: RenderWorld = {
  id: 'meter',
  revision: 1,
  meshes: [],
  instances: [],
  surfaces: [],
  lights: [],
  textures: [],
  environment: {},
}
const libraryOfFields = library({ 'field@1': sourceField })

function constant(value: number) {
  const field = fields.constant(value)
  const source = take(
    expandSource(
      JSON.stringify({
        kind: 'rendering.source',
        version: 1,
        id: 'fieldSource',
        program: {
          version: 1,
          compose: [
            libraryOfFields.use('field@1', {
              id: 'mud',
              field,
              operatorVersion: 1,
              contract: { range: [0, 1], slot: true },
            }),
            libraryOfFields.use('field@1', {
              id: 'wet',
              field: fields.slot('mud'),
              operatorVersion: 1,
              contract: { range: [0, 1], slot: true },
            }),
          ],
        },
      }),
      libraryOfFields,
    ),
  )
  const cpu = evaluateField(fields.slot('wet'), { slots: { wet: fields.slot('mud'), mud: field } })(
    2,
    0,
    -3,
  )
  if (cpu !== value) throw Error('Unexpected CPU value ' + cpu)
  const document = render.define(
    'uniformGround',
    source.document,
    feature(
      'probe',
      { category: 'test', description: 'Check the source through its public slot.' },
      texture('sampled', {
        format: 'rgba32float',
        size: extent.fixed(4, 4),
        lifetime: lifetime.frame(),
      }),
      pass.image('probe.read', {
        effect: true,
        writes: [write('sampled', { as: 'result' })],
        program: {
          uses: ['wet'],
          code: 'fn kernel(id: vec3u) -> Out { return Out(vec4f(wet(vec3f(2.,0.,-3.)),0.,0.,1.)); }',
        },
      }),
    ),
  )
  return { cpu, document }
}

function measure(
  pixels: Pixels,
  width: number,
  channelCount: number,
  expected: (x: number, y: number, channel: number) => number,
) {
  if (
    pixels.width !== width ||
    pixels.height !== width ||
    pixels.channels < channelCount ||
    pixels.data.length !== width * width * pixels.channels
  )
    throw Error('Unexpected readback size')
  let error = 0
  for (let i = 0; i < width * width; i++)
    for (let c = 0; c < channelCount; c++) {
      const diff = Math.abs(
        pixels.data[pixels.channels * i + c] - expected(i % width, Math.floor(i / width), c),
      )
      if (!Number.isFinite(diff)) throw Error('Non-finite readback')
      error = Math.max(error, diff)
    }
  return {
    count: width * width * channelCount,
    error,
    first: pixels.data[0],
    raw: { width, height: pixels.height, channels: pixels.channels, values: Array.from(pixels.data) },
  }
}

export async function field(device: Device, capture: boolean) {
  const renderer = createRenderer({ device })
  try {
    const results = []
    const first = constant(0.2)
    const view = await renderer.view({
      id: 'test',
      document: first.document,
      world: empty,
      size: [4, 4],
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 },
    })
    for (const [i, { cpu, document }] of [first, constant(0.8)].entries()) {
      if (i) await view.update({ document })
      view.render({ time: i / 60, delta: i / 60 })
      await device.idle()
      const pixels = capture ? measure(await view.capture('sampled'), 4, 1, () => cpu) : null
      results.push({ cpu, pixels })
      if (pixels && pixels.error > 1e-6) throw Error(JSON.stringify(results))
    }
    return results
  } finally {
    renderer.dispose()
  }
}

export async function joint(device: Device, capture: boolean) {
  const w = battle('east')
  const scene = await valley(w, device, 2)
  try {
    let previous = 0
    const frames = []
    for (const [seq, through] of skyFrames.entries()) {
      advance(w, seq, previous, through)
      const result = take(
        await scene.display.render({
          world: scene.base,
          seq,
          committedThrough: through,
          time: through / 1e6,
          delta: (through - previous) / 1e6,
          views: scene.list,
          cycleBudget: seq ? 1 : 0,
        }),
      )
      await device.idle()
      const decision = result.group.cycles.find((c) => c.id === 'sky.make')!
      const completed = decision.completed! + 1
      if (
        completed !== [1, 1, 1, 1, 5, 5][seq] ||
        decision.part !== [0, 1, 2, 3, 0, 1][seq] ||
        result.inputTick !== w.read().tick ||
        result.execution.notices.length !== 1 ||
        scene.failures.length
      )
        throw Error('Joint replay mismatch at ' + seq)
      const outputs = []
      // Both views use the same pinned field. The second complete sky started at 125 ms.
      if (capture)
        for (const view of scene.list) {
          const wet = (x: number, y: number) => [0.2, 0.4, 0.6, 0.8][(y % 2) * 2 + (x % 2)]
          const soil = measure(await view.capture('humidity'), 2, 1, wet)
          const sky = [0.22, 0.5, 0.9 + (seq >= 4 ? 0.0025 : 0), 1]
          const color = measure(
            await view.capture('display.color'),
            16,
            4,
            (x, y, c) => sky[c] * (1 - 0.5 * wet(x, y)),
          )
          outputs.push({ soil, color })
          if (soil.error > 1e-6 || color.error * 255 > 1)
            throw Error(JSON.stringify({ seq, soil, color }))
        }
      frames.push({ seq, through, tick: result.inputTick, part: decision.part, completed, outputs })
      previous = through
    }
    const evaluations = scene.op.inspect()!.evaluations
    if (evaluations !== 61) throw Error('Operation count ' + evaluations)
    return { frames, evaluations }
  } finally {
    scene.close()
    w.dispose()
  }
}
