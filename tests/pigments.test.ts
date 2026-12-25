import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  parseWorld,
  geometryKeys,
  pigments,
  setPigment,
  evaluate,
  type Pigment,
} from '../src/engine/index'
import { sceneKey, materialKey } from '../src/three/scene-key'
import {
  hex,
  imagePoint,
  samplePatch,
  linearRGB,
  transferPigment,
  luminance,
} from '../examples/studio/app/swatch'
import { pigmentNodes } from '../src/three/pigments'
import { Color } from 'three/webgpu'

test('Source coordinates exclude the letterbox in both orientations and clamp to real texels', () => {
  const wide = { width: 500, height: 250 }
  assert.deepEqual(imagePoint(960, 640, wide, 250, 125), { x: 480, y: 320 })
  assert.deepEqual(imagePoint(960, 640, wide, 62.5, 0), { x: 0, y: 0 })
  assert.deepEqual(imagePoint(960, 640, wide, 437.49, 249.99), { x: 959, y: 639 })
  assert.equal(imagePoint(960, 640, wide, 62, 0), undefined)
  assert.equal(imagePoint(960, 640, wide, 437.5, 249), undefined)
  const vertical = { width: 480, height: 500 }
  assert.equal(imagePoint(960, 640, vertical, 0, 89), undefined)
  assert.equal(imagePoint(960, 640, vertical, 200, 410), undefined)
  assert.deepEqual(imagePoint(960, 640, vertical, 0, 90), { x: 0, y: 0 })
  assert.equal(imagePoint(0, 0, vertical, 0, 90), undefined)
})

test('Photo sampling decodes sRGB before averaging, preserves the endpoints and round trips each code', () => {
  assert.equal(hex(samplePatch(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]))), '#bcbcbc')
  assert.throws(() => samplePatch(new Uint8ClampedArray(0)))
  assert.throws(() => linearRGB('FFCC88'))
  for (let i = 0; i < 256; i++) {
    const rgb = '#' + i.toString(16).padStart(2, '0').repeat(3)
    assert.equal(hex(linearRGB(rgb)), rgb)
    assert.equal(transferPigment('#090f62', linearRGB(rgb), 1, false), rgb)
    assert.equal(transferPigment(rgb, linearRGB('#beee2d'), 0, true), rgb)
  }
  assert.equal(transferPigment('#10bbdd', [0, 0, 0], 1, true), '#10bbdd')
  assert.equal(transferPigment('#000000', [1, 1, 1], 1, true), '#000000')
  assert.equal(transferPigment('#ffffff', [0, 0, 1], 1, true), '#ffffff')
})

test('Chromaticity transfer bounds out-of-gamut colours at constant Y, to within half an sRGB code', () => {
  const patches = ['#ff0000', '#00ff00', '#0000ff', '#007297', '#010001', '#c7a393', '#858585']
  for (const color of patches)
    for (let i = 0; i <= 255; i++) {
      const base =
        '#' + [i, 255 - i, Math.imul(i, 41) % 256].map((c) => c.toString(16).padStart(2, '0')).join('')
      for (const amount of [0.25, 0.75, 1]) {
        const output = transferPigment(base, linearRGB(color), amount, true)
        const delta = Math.abs(luminance(linearRGB(output)) - luminance(linearRGB(base)))
        assert.ok(delta <= 0.00446, base + ' ' + color + ' ' + output + ' ' + delta)
      }
    }
  const blue = linearRGB(transferPigment('#d7d7d7', [0, 0, 1], 1, true))
  assert.equal(blue[2], 1)
  assert.equal(blue[0], blue[1])
  assert.ok(blue[0] > 0.5)
})

test('All seven pigments update the existing linear uniforms without changing geometry or material structure', () => {
  const seen = new Set()
  for (const name of [
    '00-rime',
    '01-boreal',
    '02-solace',
    '03-krossa',
    '04-stokksnes',
    '05-landmannalaugar',
  ]) {
    const original = parseWorld(readFileSync('examples/studio/worlds/' + name + '.json', 'utf8'))
    const editable = pigments(original)
    const nodes = pigmentNodes()
    nodes.update(editable)
    for (const key of Object.keys(editable) as Pigment[]) {
      const w = structuredClone(original)
      if (!editable[key]) {
        assert.throws(() => setPigment(w, key, '#112233'), RangeError)
        assert.deepEqual(w, original)
        continue
      }
      seen.add(key)
      const color = '#2891de'
      setPigment(w, key, color)
      assert.notDeepEqual(w, original)
      assert.equal(sceneKey(w), sceneKey(original))
      assert.equal(materialKey(w), materialKey(original))
      assert.deepEqual(geometryKeys(w), geometryKeys(original))
      const frame = evaluate(w, 3)
      const pose = evaluate(original, 3)
      assert.deepEqual(frame.pose, pose.pose)
      assert.deepEqual(frame.sun, pose.sun)
      assert.equal(frame.pigments[key], color)
      const node = nodes[key]
      nodes.update(frame.pigments)
      assert.equal(node, nodes[key])
      assert.ok(node.value.equals(new Color(color)))
      nodes.update(editable)
      assert.ok(node.value.equals(new Color(editable[key]!)))
    }
  }
  assert.equal(seen.size, 7)
})
