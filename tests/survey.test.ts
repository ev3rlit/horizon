import { readFileSync } from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { parseWorld, surveyCamera, type World } from '../packages/engine/src'

const terrain = { positions: new Float32Array([-1, 1, -1, 1, 1, -1, -1, 1, 1, 1, 1, 1]) }
const source = readFileSync('examples/studio/worlds/01-boreal.json', 'utf8')
function flight(x: number, y: number, dx: number, dy: number) {
  const world = parseWorld(source)
  world.water = null
  world.camera = [
    { at: 0, eye: [x, y, 0], target: [x, y, -1], fov: 60 },
    { at: 1, eye: [dx, dy, 0], target: [dx, dy, -1], fov: 60 },
  ]
  return world
}
test('Path inspection counts both endpoints and measures against the higher surface', () => {
  const world = flight(-1, 4, 1, 1)
  const dry = surveyCamera(world, terrain)
  assert.equal(dry.frames, 25)
  assert.deepEqual(dry.minimum, { frame: 24, meters: 0, surface: 'terrain' })
  assert.deepEqual(dry.submerged, { firstFrame: 24, count: 1 })
  assert.equal(dry.outside, null)
  world.water = { level: 2.5, color: '#000000' }
  const wet = surveyCamera(world, terrain)
  assert.deepEqual(wet.minimum, { frame: 24, meters: -1.5, surface: 'water' })
  assert.deepEqual(wet.submerged, { firstFrame: 12, count: 13 })
})
test('No extrapolation when a path leaves the mesh and no interpolation through a missing direction', () => {
  const w: World = flight(0, 2, 2, 2)
  w.camera[1].target[2] = 1
  const report = surveyCamera(w, terrain)
  assert.deepEqual(report.noDirection, { firstFrame: 12, count: 1 })
  assert.deepEqual(report.outside, { firstFrame: 13, count: 12 })
  assert.equal(report.submerged, null)
  assert.equal(surveyCamera(flight(-12, 0, -10, 0), terrain).minimum, null)
})
