import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseWorld } from '../src/engine/world'
import { rebaseDraft } from '../src/studio/drafts'

const source = readFileSync('worlds/01-boreal.json', 'utf8')
test('File changes and inspector edits are combined without mutating the draft', () => {
  const document = parseWorld(source)
  document.environment.elevation = 23
  document.render.exposure = 2
  document.camera[1].fov = 60
  const incoming = parseWorld(source)
  incoming.seed = 85
  incoming.environment.wind = 0
  incoming.render.resolution = 1.25
  const { world, conflicts } = rebaseDraft({ source, document }, JSON.stringify(incoming))
  assert.deepEqual(conflicts, [])
  assert.equal(world.seed, 85)
  assert.equal(world.environment.wind, 0)
  assert.equal(world.render.resolution, 1.25)
  assert.equal(world.render.exposure, 2)
  assert.equal(world.environment.elevation, 23)
  assert.equal(world.camera[1].fov, 60)
  world.camera[1].eye[0] = 200
  assert.notEqual(document.camera[1].eye[0], 200)
  assert.notEqual(document.environment.wind, 0)
})

test('Simultaneous edits keep the local track intact and name conflicting fields', () => {
  const document = parseWorld(source)
  const disk = parseWorld(source)
  document.camera[1].at = 8
  document.environment.haze = 1.2
  document.render.exposure = 2
  disk.camera.splice(1, 1)
  disk.environment.haze = 0
  disk.render.exposure = 2
  const text = JSON.stringify(disk)
  const { world, conflicts } = rebaseDraft({ source, document }, text)
  assert.deepEqual(conflicts, ['environment.haze', 'camera'])
  assert.deepEqual(world.camera, document.camera)
  assert.equal(world.environment.haze, 1.2)
  disk.render.exposure = 1.5
  const again = rebaseDraft({ source: text, document: world }, JSON.stringify(disk))
  assert.equal(again.world.render.exposure, 1.5)
  assert.deepEqual(again.conflicts, [])
  assert.deepEqual(again.world.camera, document.camera)
})

test('Clean tracks follow disk and invalid files never mutate a valid draft', () => {
  const document = parseWorld(source)
  const disk = parseWorld(source)
  disk.camera.splice(1, 1)
  const draft = { source, document }
  assert.throws(() => rebaseDraft(draft, '{'))
  assert.throws(() => rebaseDraft(draft, JSON.stringify({ ...disk, seed: -1 })), /seed/)
  assert.deepEqual(document, parseWorld(source))
  assert.deepEqual(rebaseDraft(draft, JSON.stringify(disk)).world.camera, disk.camera)
})
