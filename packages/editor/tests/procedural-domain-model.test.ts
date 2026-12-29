import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bakeMaterial, surface } from '@everlight/rendering/material'
import { loadModelGltf } from '@everlight/rendering/host'
import { PNG } from 'pngjs'
import {
  assigned,
  decodeMaterialSky,
  exportModelPreview,
  materialModel,
  meshMask,
  renderMaterialModel,
  setModelShape,
} from '../src/material-model'
import type { Frame, MaterialDesk } from '../src/material-desk'

function frame(blue = false): Frame {
  const tile = bakeMaterial(surface.of({ color: blue ? [0, 0, 1] : [1, 0, 0], roughness: 0.4 }), {
    width: 8,
    height: 8,
    extentM: [1, 1],
  })
  const digest = blue ? 'blue' : 'red'
  return { tile, digest, ms: 0, finish: 'finish', report: { digest } }
}
test('Mesh camera picking, face assignment, UV brush and displacement share a single preview', () => {
  const model = materialModel({} as MaterialDesk)
  const red = frame(),
    blue = frame(true)
  const size = 64
  const first = renderMaterialModel(model, red, size)
  const hit = first.hit(32, 32)
  assert.ok(hit)
  const i = (size * 32 + 32) * 4
  assert.ok(first.pixels[i] > first.pixels[i + 2])
  assert.equal(first.hit(0, 0), undefined)
  model.slots.set(hit.part + '/' + hit.face, {
    path: 'stone',
    as: 'finish',
    file: {} as never,
    frame: blue,
  })
  assert.equal(assigned(model, hit.part, hit.face)?.frame, blue)
  const second = renderMaterialModel(model, red, size)
  assert.ok(second.pixels[i + 2] > second.pixels[i])
  model.strokes.set(hit.part, [{ center: hit.point, radiusM: 0.2, value: 1 }])
  assert.ok(meshMask(model, 'paint', red).some((v) => v > 0.9))
  setModelShape(model, 'plane')
  assert.equal(model.slots.size, 0)
  assert.equal(model.strokes.size, 0)
  assert.ok(renderMaterialModel(model, red, size, true).hit(0, 0))
})

test('GLB snapshot groups distinct assigned faces with static PBR maps and reopens in the renderer', async () => {
  const model = materialModel({} as MaterialDesk)
  const red = frame(),
    blue = frame(true)
  model.slots.set('0/8', { path: 'stone', as: 'finish', file: {} as never, frame: blue })
  const { bytes, report } = exportModelPreview(model, red)
  assert.equal(report.mapping.length, 2)
  const reopened = await loadModelGltf(bytes, {
    revision: 1,
    decode: async (data) => {
      const { width, height, data: pixels } = PNG.sync.read(Buffer.from(data))
      return { width, height, pixels: Uint8Array.from(pixels) }
    },
  })
  assert.ok(reopened.ok)
  assert.equal(reopened.value.world.instances.length, 2)
  assert.equal(reopened.value.world.textures.length, 6)
  model.mapping = 'triplanar'
  assert.throws(() => exportModelPreview(model, red), /UV/)
})

test('RGBE probes accept flat and RLE rows and reject invalid lengths', () => {
  const text = (s: string) => new TextEncoder().encode(s)
  const header = (w: number) => text('#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y 1 +X ' + w + '\n')
  const probe = decodeMaterialSky(Uint8Array.of(...header(1), 128, 64, 32, 129), 'studio')
  assert.ok(probe.rgb[0] > 1 && probe.rgb[1] > 0.5)
  const rle = Uint8Array.of(...header(8), 2, 2, 0, 8, 136, 128, 136, 64, 136, 32, 136, 129)
  assert.deepEqual(decodeMaterialSky(rle, 'sunset').rgb.slice(0, 3), probe.rgb)
  assert.throws(() => decodeMaterialSky(rle.slice(0, -2), 'bad'))
})

test('The 3D scene passes live environment and gameplay values to the scene host unchanged', async () => {
  const { createMaterialScene } = await import('../src/material-stage')
  const { world } = createMaterialScene()
  const first = world({ finish: 'stone', light: 'studio', inputs: { 'weather.rain': 0.2 } })
  const second = world({
    finish: 'stone',
    light: 'studio',
    inputs: { 'weather.rain': 0.9, 'gas.health': 0.7 },
  })
  assert.equal(first.environment['weather.rain'], 0.2)
  assert.equal(second.environment['weather.rain'], 0.9)
  assert.equal(second.environment['gas.health'], 0.7)
  assert.ok(second.revision > first.revision)
})

test('Modular facade keeps face ownership when switching shapes, and portable model files rebake graph assignments', async () => {
  const { createMaterialGraph } = await import('@everlight/rendering/material')
  const { functions, functionPalette } = await import('../../../examples/rendering/materials/recipes')
  const { saveMaterialPreview, openMaterialPreview } = await import('../src/material-model')
  const model = materialModel({} as MaterialDesk)
  setModelShape(model, 'building')
  assert.ok(model.meshes.some((m) => m.id === '외벽'))
  assert.ok(model.meshes.some((m) => m.id === '현관'))
  const preview = renderMaterialModel(model, frame(), 64)
  const picked = preview.hit(32, 32)
  assert.ok(picked)
  model.pick = picked
  const graph = createMaterialGraph({ functions, palette: functionPalette })
  const result = graph.apply([
    { op: 'add', as: 'paint', use: 'surface@1' },
    { op: 'output', as: 'paint' },
  ])
  assert.ok(result.ok && result.value.valid)
  const file = graph.save()
  model.slots.set(String(picked.part), {
    file,
    path: '벽/외장',
    frame: frame(),
    as: 'paint',
    inputs: { 'weather.rain': 0.4 },
  })
  model.strokes.set(picked.part, [{ center: picked.point, radiusM: 0.08, value: 1 }])
  setModelShape(model, 'box')
  assert.equal(model.slots.size, 0)
  setModelShape(model, 'building')
  assert.equal(model.slots.size, 1)
  const data = JSON.parse(JSON.stringify(saveMaterialPreview(model)))
  const fresh = materialModel({} as MaterialDesk)
  await openMaterialPreview(fresh, data)
  assert.equal(fresh.shape, 'building')
  assert.deepEqual(fresh.pick, picked)
  assert.deepEqual(fresh.strokes, model.strokes)
  const target = assigned(fresh, picked.part, picked.face)
  assert.ok(target)
  assert.equal(target.inputs?.['weather.rain'], 0.4)
  assert.deepEqual(target.file, file)
  assert.equal(target.frame.tile.width, 112)
  const before = fresh.slots
  await assert.rejects(openMaterialPreview(fresh, { ...data, pick: { ...picked, part: 999 } }))
  assert.equal(fresh.slots, before)
})

test('An imported channel, two-dimensional strokes and a guided warp survive graph save and rebake', async () => {
  const { createMaterialGraph } = await import('@everlight/rendering/material')
  const { functions, functionPalette } = await import('../../../examples/rendering/materials/recipes')
  const { materialTool } = await import('../../../examples/rendering/materials/tool')
  const graph = createMaterialGraph({ functions, palette: functionPalette })
  const count = 64 * 64
  const strokes = [
    {
      points: [
        [0.2, 0.5],
        [0.8, 0.5],
      ],
      value: 1,
      radius: 0.12,
      opacity: 1,
    },
  ]
  const filters = [
    { kind: 'vectorWarp', radius: 1, x: Array(count).fill(0.5), y: Array(count).fill(0.5) },
  ]
  const changes = graph.apply([
    {
      op: 'add',
      as: 'image',
      use: 'imageMask@1',
      options: { width: 64, height: 64, values: Array(count).fill(0), mapping: 'uv', strokes, filters },
    },
    { op: 'add', as: 'base', use: 'surface@1', options: { roughness: { ref: 'image' } } },
    { op: 'output', as: 'base' },
  ])
  assert.ok(
    changes.ok && changes.value.valid,
    JSON.stringify(changes.ok ? changes.value.issues : changes.error),
  )
  const file = JSON.parse(JSON.stringify(graph.save()))
  const restored = createMaterialGraph({ source: file, functions, palette: functionPalette })
  assert.equal(restored.read().digest, graph.read().digest)
  const baked = await materialTool({
    source: file,
    finish: file.finish,
    call: [],
    action: 'bake',
    resolution: 16,
  })
  assert.ok(baked.ok && baked.value.planes)
  const properties = baked.value.planes[1]
  assert.equal(properties[(8 * 16 + 8) * 4], 1)
  assert.equal(properties[0], 0)
})
