import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PNG } from 'pngjs'
import { createMaterialGraph } from '@everlight/rendering/material'
import { functions, functionPalette } from '../../../../libraries/materials/recipes'
import { packTile, resolution, surfaces, type SurfaceId } from './surfaces'

function material(id: SurfaceId) {
  const { source, focus } = surfaces[id]
  const graph = createMaterialGraph({ source, functions, palette: functionPalette })
  const state = graph.read()
  assert.ok(state.valid, JSON.stringify(state.issues))
  assert.equal(state.out?.ref, 'wet')
  assert.ok(state.calls.some((c) => c.options.as === focus))
  return graph
}

function readMap(id: SurfaceId, kind: 'color' | 'wet' | 'physical') {
  const url = new URL('maps/' + id + '-' + kind + '.png', import.meta.url)
  const { width, height, data } = PNG.sync.read(readFileSync(url))
  assert.equal(width, height)
  assert.equal(width, resolution[id])
  for (let i = 0; i < width; i++) {
    assert.equal(
      data.readUInt32BE(i * 4),
      data.readUInt32BE(((height - 1) * width + i) * 4),
      id + ' ' + kind + ' Y edge ' + i,
    )
    assert.equal(
      data.readUInt32BE(i * width * 4),
      data.readUInt32BE(((i + 1) * width - 1) * 4),
      id + ' ' + kind + ' X edge ' + i,
    )
  }
  return { width, data }
}

for (const id of Object.keys(surfaces) as SurfaceId[]) {
  test(id + ' dry, wet and physical maps tile and agree with a live graph bake', () => {
    const graph = material(id)
    const { extent } = surfaces[id]
    const dry = readMap(id, 'color'),
      wet = readMap(id, 'wet'),
      physical = readMap(id, 'physical')
    assert.equal(dry.width, wet.width)
    assert.equal(dry.width, physical.width)
    assert.ok(!dry.data.equals(wet.data))
    const width = dry.width
    // Keep the full grid's sample footprint. Only the outer fringe gets a seam blend.
    const region = { x: Math.floor(width * 0.31), y: Math.floor(width * 0.61), width: 7, height: 5 }
    function compare(tile: Uint8Array, image: Buffer) {
      for (let y = 0; y < region.height; y++) {
        const pos = ((region.y + y) * width + region.x) * 4
        const stride = region.width * 4
        assert.deepEqual(
          Buffer.from(tile.subarray(y * stride, (y + 1) * stride)),
          image.subarray(pos, pos + stride),
        )
      }
    }
    for (const rain of [0, 1]) {
      const result = graph.inspect('wet', 'value', {
        width,
        height: width,
        extentM: [extent, extent],
        region,
        inputs: { 'weather.rain': rain },
      })
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      const packed = packTile(result.value, false)
      compare(packed.color, rain ? wet.data : dry.data)
      if (!rain) compare(packed.physical, physical.data)
    }
  })
}

test('editing brick width changes the baked wall and undo restores it exactly', () => {
  const graph = material('brick')
  const { extent } = surfaces.brick
  const sample = () => {
    const result = graph.inspect('wet', 'value', {
      width: 32,
      height: 32,
      extentM: [extent, extent],
      inputs: { 'weather.rain': 0 },
    })
    if (!result.ok) assert.fail(JSON.stringify(result.error))
    return packTile(result.value)
  }
  const original = sample()
  assert.ok(graph.apply({ op: 'set', as: 'blocks', input: 'widthM', value: 0.18 }).ok)
  const changed = sample()
  assert.notDeepEqual(original.color, changed.color)
  assert.notDeepEqual(original.physical, changed.physical)
  assert.ok(graph.undo().ok)
  assert.deepEqual(sample(), original)
})

test('AO darkens linear RGB before sRGB conversion. Data channels stay linear', () => {
  const packed = packTile({
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    planes: [
      new Float32Array([1, 0.5, 0, 1]),
      new Float32Array([0.5 ** 4, 0.75, 0.25, 0]),
      new Float32Array([3, -4, 25, 0.25]),
      new Float32Array([0, 0, 0, 1]),
    ],
  })
  assert.deepEqual([...packed.color], [137, 99, 0, 128])
  assert.deepEqual([...packed.physical], [52, 228, 191, 64])
})

test('the new surfaces expose editable pigments and undo restores the live result', () => {
  const ids: SurfaceId[] = ['soil', 'clay', 'bark', 'leaf', 'fruit', 'iron', 'glass', 'light']
  for (const id of ids) {
    const { extent, focus } = surfaces[id]
    const graph = material(id)
    const sample = () => {
      const result = graph.inspect('wet', 'value', {
        width: 12,
        height: 12,
        extentM: [extent, extent],
        inputs: { 'weather.rain': 0 },
      })
      if (!result.ok) assert.fail(JSON.stringify(result.error))
      return packTile(result.value)
    }
    const initial = sample()
    assert.ok(graph.apply({ op: 'set', as: focus, input: 'dark', value: [0.02, 0.04, 0.87] }).ok, id)
    const edited = sample()
    assert.notDeepEqual(initial.color, edited.color, id)
    assert.deepEqual(initial.physical, edited.physical, id)
    assert.ok(graph.undo().ok, id)
    assert.deepEqual(sample(), initial, id)
  }
})

test('leaf midrib follows the UV centreline and narrows towards the tip', () => {
  const { width, data } = readMap('leaf', 'physical')
  function height(u: number, v: number) {
    const x = Math.floor(width * u),
      y = Math.floor(width * (1 - v))
    return data[4 * (y * width + x) + 3]
  }
  assert.ok(height(0.5, 0.09) > height(0.5, 0.91))
  for (const v of [0.13, 0.36, 0.55, 0.86]) {
    assert.ok(height(0.5, v) > height(0.36, v))
    assert.ok(height(0.5, v) > height(0.64, v))
  }
})
