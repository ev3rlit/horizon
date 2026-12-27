import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { neighborhoods } from './regions'
import { createRecordingDevice } from '@everlight/rendering/device'
import { day } from './day'
import { decode, instrument, traceGround, coordinates, taps } from './gravel'
import { comparePoint } from './gravel-diff'

test('Day ground taps bind to both actual linked fragment programs and never modify the library', async () => {
  for (const language of ['wgsl', 'glsl'] as const) {
    const device = createRecordingDevice({ language, compute: language === 'wgsl' })
    const before = device.createPipeline
    const restore = traceGround(device, '300.second.x')
    const replay = await day(device, 'half', true)
    try {
      await replay.next(false)
      const { original, modified } = restore()
      assert.equal(device.createPipeline, before)
      assert.equal(modified, instrument(original, language, '300.second.x'))
      assert.ok(!original.includes('gravelBits'))
      for (const tap of taps) {
        const code = instrument(original, language, tap)
        assert.equal(code.match(/gravelValid = true;/g)?.length, 1)
        assert.ok(code.includes('gravelBits >> 24u'))
        const directory = process.env.EVERLIGHT_GRAVEL_SHADERS
        if (directory) {
          mkdirSync(directory, { recursive: true })
          writeFileSync(join(directory, tap + '.' + language), code)
        }
      }
      assert.throws(() => instrument(original.replace('0.85, 300u', '0.70, 300u'), language, '300.id.x'))
    } finally {
      replay.close()
      assert.deepEqual(device.live, [])
      device.dispose()
    }
  }
})
test('The diagnostic pack preserves negative values, IDs and single ULP differences', () => {
  for (const [name, value] of [
    ['300.edge', Math.fround(-1.000000119)],
    ['310.id.y', -987654321],
    ['300.seed', 4294967295],
  ] as const) {
    const v = new DataView(new ArrayBuffer(4))
    if (name === '300.edge') v.setFloat32(0, value, true)
    else v.setUint32(0, value, true)
    const raw = Array.from(new Uint8Array(v.buffer), (x, i) => (i === 3 ? -1 - x : x) / 256)
    assert.equal(decode(raw, name), value)
  }
  assert.equal(decode([0, 0, 0, 0], '300.edge'), null)
  assert.throws(() => decode([0, 0, 0, -9], '300.edge'))
  for (const width of [160, 320, 1280, 1920]) {
    const height = (width * 9) / 16
    assert.deepEqual(
      coordinates(width, height).map(([x, y]) => y * width + x),
      neighborhoods({ width, height }).flatMap((n) => n.pixels),
    )
  }
  assert.deepEqual(coordinates(160, 90)[4], [56, 74])
  assert.deepEqual(coordinates(1920, 1080)[13], [1581, 843])
})

test('An earlier point or second ID discrepancy precedes late moss, wetness and color errors', () => {
  const a: Record<string, number | null> = Object.fromEntries(
    taps.map((k) => [k, k.startsWith('310.') ? null : 0]),
  )
  Object.assign(a, {
    '300.width': 1,
    '300.nearest.w': 8,
    '300.next.w': 8,
    '300.edge': Math.fround(0.0987),
  })
  for (const c of ['r', 'g', 'b']) a['light.' + c] = a['rgb.' + c] = 1
  assert.equal(comparePoint(a, a).status, 'equal')
  const b = { ...a, '300.second.z': 1, moss: 0.1, wetness: 0.7, 'rgb.r': 0.2 }
  assert.equal(comparePoint(a, b).key, '300.second.z')
  assert.equal(comparePoint(a, { ...b, '300.place.x': 2 }).key, '300.place.x')
  assert.equal(comparePoint(a, { ...a, wetness: 0.1 }).key, 'wetness')
  assert.equal(comparePoint(a, {}).status, 'missing')
  assert.equal(comparePoint(a, { ...a, '300.id.z': null }).status, 'unavailable')
})
