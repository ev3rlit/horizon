import { MaterialDesk, config } from '../src/material-desk'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  bakeMaterial,
  createMaterialGraph,
  color,
  field,
  surface,
  readMaterialX,
  compareMaterial,
  exportMaterialMap,
  type MaterialMap,
} from '@everlight/rendering/material'
import {
  prepareMap,
  decodeReference,
  nativeMaterialX,
  identifyReference,
  referenceSamples,
} from '../src/MaterialExchange'
import { materialChannels, type MaterialChannel } from '../src/material-session'

const height = field.remap(field.coordinate('y'), [-0.5, 0.5])
const tile = bakeMaterial(
  surface.of({
    color: [0.125, 0.25, 0.5],
    roughness: 0.5,
    metallic: 0.25,
    occlusion: 0.9,
    relief: height,
    depth: 0.004,
  }),
  { width: 8, height: 8, extentM: [1, 1] },
)
test('Seven maps preserve their physical quantities, Y handedness and file transfer', () => {
  const channels = Object.keys(materialChannels) as MaterialChannel[]
  assert.equal(channels.length, 7)
  for (const format of ['exr', 'ktx2', 'png'] as MaterialMap['format'][]) {
    for (const channel of channels) {
      const map = prepareMap(tile, channel, format)
      assert.equal(map.rgba.length, 8 * 8 * 4)
      assert.equal(map.encoding, channel === 'color' ? (format === 'exr' ? 'linear' : 'srgb') : 'data')
      assert.ok(exportMaterialMap(map).length > 64)
    }
  }
  const gl = prepareMap(tile, 'normal', 'png'),
    dx = prepareMap(tile, 'normal', 'png', -1)
  assert.ok(gl.rgba[1] < 0.5 && dx.rgba[1] > 0.5)
  assert.ok(
    Math.abs(
      prepareMap(tile, 'relief', 'exr').rgba[0] - prepareMap(tile, 'relief', 'png').rgba[0] * 0.004,
    ) < 1e-6,
  )
  assert.equal(prepareMap(tile, 'roughness', 'png').rgba[0], 0.5)
})
test('Reference imports distinguish sRGB colour, data maps, physical height, GL normal and incomplete scores', () => {
  for (const [name, key] of Object.entries({
    diff: 'color',
    nor_gl: 'normal',
    rough: 'roughness',
    metal: 'metallic',
    disp: 'heightM',
  }))
    assert.equal(identifyReference('brick_' + name + '_4k.png'), key)
  assert.equal(identifyReference('brick_ao.png'), undefined)
  const color = new Uint8ClampedArray([128, 128, 128, 255]),
    normal = new Uint8ClampedArray([127, 32, 255, 255])
  const maps = { color, roughness: color, heightM: color, normal }
  const set = referenceSamples(maps, 1, 1, [0.7, 0.5], -1, 0.01, -0.005)
  assert.ok(set.color[0] > 0.21 && set.color[0] < 0.22)
  assert.ok(set.roughness[0] > 0.5)
  assert.ok(set.normal![1] > 0)
  assert.ok(Math.abs(set.heightM![0]) < 0.0001)
  const report = compareMaterial(set, set)
  assert.equal(report.status, 'incomplete')
  assert.equal(report.emss, null)
  assert.throws(() => referenceSamples(maps, 1, 1, [1, 1], 1))
  assert.throws(() => referenceSamples({ color }, 1, 1, [1, 1], 1))
})
test('MaterialX supports the native constant/multiply/mix profile and refuses lossy height or noise export', () => {
  const rgb = color.mix([0, 0, 0], [1, 1, 1], 0.45)
  const material = surface.of({
    color: rgb,
    roughness: field.multiply(0.5, 0.9),
    metallic: 0.5,
    occlusion: 1,
  })
  const result = readMaterialX(nativeMaterialX(material))
  assert.equal(result.nodes.filter((n) => n.op === 'mix').length, 1)
  assert.equal(result.nodes.filter((n) => n.op === 'multiply').length, 1)
  assert.throws(() => nativeMaterialX(surface.of({ relief: height, depth: 0.001 })), /MaterialX/)
  assert.throws(
    () => nativeMaterialX(surface.of({ roughness: field.noise({ size: 0.1 }) })),
    /MaterialX/,
  )
})

test('From the blank template, desk.add chains Brick, Crack, Moss and Wet, preserving the named surface ports', () => {
  // The graph is synchronous. The editor tests leave actual worker and device creation to the browser.
  class Desk extends MaterialDesk {
    override schedule() {}
  }
  const desk = new Desk({ notes: {} } as ConstructorParameters<typeof MaterialDesk>[0])
  assert.ok(desk.entry('rock@1') && desk.entry('wood@1'))
  const initial = desk.state.out
  assert.ok(desk.add('brick@1'))
  assert.deepEqual(
    desk.state.out,
    initial,
    'adding a disconnected root preserves the open document output',
  )
  assert.ok(desk.load(createMaterialGraph(config).save()))
  for (const use of ['brick@1', 'crack@1', 'moss@1', 'wet@1']) {
    const prior = desk.state.out
    assert.ok(desk.add(use))
    assert.equal(desk.state.valid, true, JSON.stringify(desk.state.issues))
    assert.equal(desk.state.out?.ref, desk.call?.options.as)
    assert.equal(desk.call?.use, use)
    if (prior) assert.deepEqual(desk.call?.options.from, prior)
  }
  assert.deepEqual(desk.state.plan?.steps.at(-1)?.reads, ['weather.rain'])
  assert.ok(desk.state.plan)
  const dry = bakeMaterial(desk.state.plan.surface, {
    width: 16,
    height: 16,
    extentM: [0.24, 0.24],
    inputs: { 'weather.rain': 0 },
  })
  const wet = bakeMaterial(desk.state.plan.surface, {
    width: 16,
    height: 16,
    extentM: [0.24, 0.24],
    inputs: { 'weather.rain': 1 },
  })
  assert.notDeepEqual(dry.planes[1], wet.planes[1])
  desk.close()
})

// A one-channel, uncompressed scan-line EXR with a Y channel. Keep all non-channel attributes
// from the engine's regular RGBA writer and construct a fresh offset table and row payload.
function luminanceEXR(width: number, values: number[]) {
  const height = values.length / width
  const rgba = exportMaterialMap({
    format: 'exr',
    encoding: 'linear',
    width,
    height,
    rgba: new Float32Array(values.length * 4),
  })
  const lengthOffset = 8 + 'channels\0chlist\0'.length
  const data = lengthOffset + 4
  const header = rgba.length - height * (16 + 16 * width) - 54
  const bytes = new Uint8Array(header + height * (16 + 4 * width))
  const view = new DataView(bytes.buffer)
  bytes.set(rgba.subarray(0, data + 18))
  bytes[data] = 'Y'.charCodeAt(0)
  view.setUint32(lengthOffset, 19, true)
  bytes.set(rgba.subarray(data + 72, header + 54), data + 18)
  for (let y = 0; y < height; y++) {
    const row = header + 8 * height + y * (8 + 4 * width)
    view.setBigUint64(header + 8 * y, BigInt(row), true)
    view.setUint32(row, y, true)
    view.setUint32(row + 4, width * 4, true)
    for (let x = 0; x < width; x++) view.setFloat32(row + 8 + 4 * x, values[y * width + x], true)
  }
  return bytes
}

test('Linear RGB and Y EXR round-trip the top row, sub-byte roughness, signed height and precise normal', async () => {
  const rgba = (name: string, red: number[]) =>
    new File(
      [
        Uint8Array.from(
          exportMaterialMap({
            format: 'exr',
            encoding: 'linear',
            width: 2,
            height: 2,
            rgba: red.flatMap((r) => [r, 0.5, 1, 1]),
          }),
        ),
      ],
      name,
    )
  const y = (name: string, values: number[]) => new File([luminanceEXR(2, values)], name)
  const files = {
    color: rgba('clay_diff_2k.exr', [0.5, 0.3, 0.22, 0.16]),
    roughness: y('clay_rough_2k.exr', [0.3001, 0.30021, 0.30036, 0.3005]),
    heightM: y('clay_disp_2k.exr', [-0.00061, -0.00051, 0.002, 0.003]),
    normal: rgba('clay_nor_gl_2k.exr', [0.50015, 0.5003, 0.5004, 0.5005]),
  }
  const { maps, width, height } = await decodeReference(files, 256)
  const sample = referenceSamples(maps, width, height, [0.28, 0.28], 1, 1)
  assert.equal(sample.color[0], 0.5)
  assert.ok(Math.abs(sample.roughness[1] - 0.30021) < 1e-7)
  assert.ok(Math.abs(sample.heightM![0] + 0.00061) < 1e-7)
  assert.ok(Math.abs(sample.normal![0] - 0.0003) < 1e-7)
  const small = await decodeReference(files, 1)
  assert.ok(Math.abs(small.maps.heightM![0] - 0.00097) < 1e-7)
})
