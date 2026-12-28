import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Result } from 'everlight-engine/result'
import { openDrive, type DriveInput } from '../src/runtime.js'
import { generateTerrain, type Landscape } from '../src/terrain.js'
import { createTrip } from '../../../examples/procedural-world/red-mesa/trip.js'
import { openRecipe } from '../src/authoring.js'

const read = (file: string) =>
  readFileSync(new URL('../../../examples/' + file, import.meta.url), 'utf8')
function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}

// Exercise the first bend with and without a new set of commands. Neither the
// road projection nor the driver is consulted during open-loop playback.
function approach(land: Landscape, commands?: DriveInput[]) {
  const w = value(openDrive(land))
  const driver = commands ? undefined : createTrip(land, { visitYard: false })
  if (commands) for (const c of commands) value(w.submit(c))
  const trace = createHash('sha256')
  let edge: { step: number; wheel: string; surface: string; x: number; z: number } | undefined
  const visits = new Set<string>()
  w.subscribe(({ state: s }) => {
    const i = s.contacts.findIndex((c) => c.surface !== 'asphalt')
    if (!edge && i >= 0) {
      const c = s.contacts[i]
      edge = { step: s.step, wheel: ['FL', 'FR', 'RL', 'RR'][i], surface: c.surface, x: c.x, z: c.z }
    }
    for (const c of s.contacts) visits.add(c.surface)
    trace.update(JSON.stringify(s))
  })
  for (let i = 0; i < 7200 && !edge; i += 8) {
    if (driver) value(w.control(driver.control(w.state())))
    value(w.tick(8))
    if (w.state().mode === 'collision') break
  }
  const { step, rearXZ } = w.state()
  const reached = land.locateMain(...rearXZ)?.s
  const result = {
    edge,
    step,
    trace: trace.digest('hex'),
    reached,
    contacts: [...visits],
    commands: w.recording(),
  }
  w.dispose()
  return result
}

test('the same approach input runs off the new bend, and undo restores every tick', (t) => {
  const original = read('procedural-world/red-mesa/red-mesa.world.json')
  const doc = value(openRecipe(original, read('procedural-modeling/pickup/talus.model.json')))
  const a = generateTerrain(doc.recipe)
  const { commands, ...before } = approach(a)
  const prior = JSON.parse(JSON.stringify(commands)) as DriveInput[]
  assert.equal(before.edge, undefined)
  assert.ok(before.reached! > a.junctionS + 60)
  const anchors = doc.recipe.nodes.find((n) => n.id === 'main')!.args.anchors
  const index = anchors.findIndex((k: { id: string }) => k.id === 'bend-01')
  const change = value(doc.stage('main', ['anchors', index, 'offsetM'], 12))
  const moved = generateTerrain(change.source.recipe, a)
  assert.equal(moved.land, a.land)
  const { commands: unused, ...oldControls } = approach(moved, prior)
  assert.ok(oldControls.edge)
  assert.equal(oldControls.edge.surface, 'gravel')
  assert.ok(oldControls.edge.step > 1440)
  assert.deepEqual(unused, prior)
  const { commands: corrected, ...newControls } = approach(moved)
  assert.equal(newControls.edge, undefined)
  assert.ok(newControls.reached! > moved.junctionS + 60)
  assert.notDeepEqual(corrected, commands)
  value(doc.publish(change, { stationary: true, supported: true }))
  const undo = value(doc.stageUndo())
  const restored = generateTerrain(undo.source.recipe, moved)
  value(doc.publish(undo, { stationary: true, supported: true }))
  const { commands: ignored, ...after } = approach(restored, prior)
  assert.deepEqual(after, before)
  assert.deepEqual(ignored, prior)
  const report = {
    driver: 'test-controls',
    precision: 'detail',
    editM: 12,
    before,
    oldControls,
    newControls,
    after,
  }
  const out = process.env.PW_DRIVE_TAPES
  if (out) {
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'bend.json'), JSON.stringify(report) + '\n')
  }
  t.diagnostic(JSON.stringify(report))
  doc.dispose()
})
