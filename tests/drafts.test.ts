import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseWorld } from '../src/engine/world'
import { rebaseDraft } from '../examples/studio/app/drafts'

const source = readFileSync('examples/studio/worlds/01-boreal.json', 'utf8')
test('Changing a file while adjusting the current preserves both edits, and deletion reports a conflict', () => {
  const source = readFileSync('examples/studio/worlds/03-krossa.json', 'utf8')
  const document = parseWorld(source),
    file = parseWorld(source)
  document.water!.current!.heading = 58
  file.water!.current!.speed = 2.35
  const result = rebaseDraft({ source, document }, JSON.stringify(file))
  assert.deepEqual(result.conflicts, [])
  assert.deepEqual(result.world.water!.current, { heading: 58, speed: 2.35 })
  file.water = null
  const missing = rebaseDraft({ source, document }, JSON.stringify(file))
  assert.deepEqual(missing.conflicts, ['water'])
  assert.deepEqual(missing.world.water, document.water)
})
test('Live outcrop, survey and dune edits merge independently down to individual fields', () => {
  const source = readFileSync('examples/studio/worlds/05-landmannalaugar.json', 'utf8')
  const document = parseWorld(source)
  const disk = parseWorld(source)
  document.terrain.strata!.dip = -4
  document.terrain.elevation!.focus = [-33, 75]
  disk.terrain.strata!.period = 90
  disk.terrain.elevation!.incision = 23
  const saved = rebaseDraft({ source, document }, JSON.stringify(disk))
  assert.deepEqual(saved.conflicts, [])
  assert.equal(saved.world.terrain.strata!.dip, -4)
  assert.equal(saved.world.terrain.strata!.period, 90)
  assert.equal(saved.world.terrain.elevation!.incision, 23)
  assert.deepEqual(saved.world.terrain.elevation!.focus, [-33, 75])
  disk.terrain.elevation!.focus = [11, 75]
  disk.terrain.strata!.dip = 17
  const clash = rebaseDraft({ source, document }, JSON.stringify(disk))
  assert.deepEqual(clash.conflicts, ['terrain.elevation.focus', 'terrain.strata.dip'])
  assert.deepEqual(clash.world.terrain.elevation!.focus, [-33, 75])
  assert.equal(clash.world.terrain.strata!.dip, -4)
  const coast = readFileSync('examples/studio/worlds/04-stokksnes.json', 'utf8')
  const local = parseWorld(coast),
    update = parseWorld(coast)
  local.terrain.elevation!.dunes!.height = 0.27
  update.terrain.elevation!.dunes!.heading = 31
  const dunes = rebaseDraft({ source: coast, document: local }, JSON.stringify(update))
  assert.deepEqual(dunes.conflicts, [])
  assert.equal(dunes.world.terrain.elevation!.dunes!.heading, 31)
  assert.equal(dunes.world.terrain.elevation!.dunes!.height, 0.27)
})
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

import { History } from '../examples/studio/app/history'
test('History coalesces a drag, keeps a bounded cursor and discards divergent redo branches', () => {
  const history = new History()
  const doc = parseWorld(source)
  for (let i = 0; i < 90; i++) {
    doc.seed = i
    history.remember(doc)
  }
  for (let i = 89; i >= 26; i--) {
    assert.equal(JSON.parse(history.peek('undo')!).seed, i)
    history.commit('undo', doc)
  }
  assert.equal(history.peek('undo'), undefined)
  assert.ok(history.peek('redo'))
  history.remember(doc, 'exposure', 100)
  doc.seed++
  history.remember(doc, 'exposure', 200)
  assert.equal(history.peek('redo'), undefined)
  assert.equal(JSON.parse(history.peek('undo')!).seed, 89)
  history.endGroup()
  history.remember(doc, 'exposure', 250)
  assert.equal(JSON.parse(history.peek('undo')!).seed, 90)
  history.commit('undo', doc)
  history.commit('redo', doc)
  assert.ok(history.peek('undo'))
  history.clear()
  assert.equal(history.peek('undo'), undefined)
})
test('Seed, bookmarks and procedural changes rebase by stable ID with conflict reporting', () => {
  const before = parseWorld(source)
  const local = structuredClone(before)
  local.seed++
  local.terrain.frequency++
  local.bookmarks = [
    { id: 'over', label: '시야', frame: 110, eye: [10, 20, 30], target: [1, 2, 3], fov: 38 },
  ]
  local.architecture.features[1].width = 95
  local.architecture.features[2].width = 120
  const next = structuredClone(before)
  next.architecture.features[1].width = 115
  next.architecture.features.splice(2, 1)
  next.architecture.features.reverse()
  next.seed += 2
  next.terrain.valley += 5
  const { world, conflicts } = rebaseDraft({ source, document: local }, JSON.stringify(next))
  assert.deepEqual(conflicts, [
    'seed',
    'architecture.features.corona.width',
    'architecture.features.east-guard',
  ])
  assert.equal(world.seed, local.seed)
  assert.deepEqual(world.bookmarks, local.bookmarks)
  assert.equal(world.terrain.valley, next.terrain.valley)
  assert.equal(world.terrain.frequency, local.terrain.frequency)
  assert.equal(world.architecture.features.find((f) => f.id === 'corona')?.width, 95)
  assert.equal(world.architecture.features.find((f) => f.id === 'east-guard')?.width, 120)
  assert.deepEqual(parseWorld(JSON.stringify(world)), world)
})

test('Pass overrides merge independently and report the exact field on collision', () => {
  const local = parseWorld(source),
    disk = parseWorld(source)
  local.render.passes = { reflections: false }
  disk.render.passes = { shadows: false }
  const a = rebaseDraft({ source, document: local }, JSON.stringify(disk))
  assert.deepEqual(a.conflicts, [])
  assert.deepEqual(a.world.render.passes, { shadows: false, reflections: false })
  disk.render.passes.reflections = true
  const b = rebaseDraft({ source, document: local }, JSON.stringify(disk))
  assert.deepEqual(b.conflicts, ['render.passes.reflections'])
  assert.deepEqual(b.world.render.passes, { shadows: false, reflections: false })
  const c = rebaseDraft({ source: JSON.stringify(disk), document: disk }, source)
  assert.deepEqual(c.world, parseWorld(source))
})
