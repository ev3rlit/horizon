import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseWorld, type World } from '../src/engine/world'
import { sceneKey } from '../src/three/scene-key'

const source = parseWorld(readFileSync('worlds/01-boreal.json', 'utf8'))
test('Three stage identity allows runtime uniforms and camera edits', () => {
  const edited = structuredClone(source)
  edited.name = 'Iteration'
  edited.camera[0].fov++
  Object.assign(edited.environment, { azimuth: 45, elevation: 2, haze: 0, clouds: 0, wind: 0 })
  Object.assign(edited.render, { exposure: 1, bloom: 0, resolution: 0.45 })
  assert.equal(sceneKey(edited), sceneKey(source))
})
test('Scene changes that require new buffers, textures or materials invalidate the stage', () => {
  const edits: ((w: World) => void)[] = [
    (w) => w.seed++,
    (w) => w.terrain.relief++,
    (w) => (w.terrain.rock = '#080808'),
    (w) => (w.water = null),
    (w) => w.water!.level++,
    (w) => w.architecture.features.pop(),
    (w) => (w.architecture.trim = '#112233'),
    (w) => (w.environment.sun = '#009988'),
    (w) => (w.environment.horizon = '#fefefe'),
    (w) => (w.environment.zenith = '#123456'),
    (w) => w.render.terrainCells++,
  ]
  for (const edit of edits) {
    const changed = structuredClone(source)
    edit(changed)
    assert.notEqual(sceneKey(changed), sceneKey(source), edit.toString())
  }
})
import { materialKey } from '../src/three/scene-key'
test('Only graph configuration and material constants require a new shader stage', () => {
  const edited = structuredClone(source)
  edited.seed++
  edited.architecture.features.pop()
  edited.render.terrainCells = 192
  edited.terrain.frequency++
  assert.equal(materialKey(edited), materialKey(source))
  for (const key of ['shadows', 'contactShadows', 'atmosphere', 'reflections']) {
    edited.render.passes = { [key]: false }
    assert.notEqual(materialKey(edited), materialKey(source))
    assert.notEqual(sceneKey(edited), sceneKey(source))
  }
})
