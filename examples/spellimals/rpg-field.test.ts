import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Group } from 'three'
import { travelSchema, type Place, type Travel } from './campaign/types'
import { initial } from './campaign/rules'
import { initialMember } from './content/animals'
import { springs } from './content/springs'
import { wildlife } from './content/wild'
import { bounds, centers, locate, regions, toWorld } from './field/world'
import { pathsAcross } from './field/roads'
import { elevation } from './field/terrain'
import { clearGroup, hamlet } from './field/models'
import {
  ground,
  places,
  canReach,
  distance,
  escorted,
  rescueParty,
  spotsFor,
  worldGround,
  validPosition,
} from './field/model'
import { companionGap, walker } from './field/walk'

function visit(region: Place['region'] = 'farm', x = -8, z = 0): Travel {
  return travelSchema.parse({
    ...initial,
    trip: 'trip',
    lastRequest: 'begin',
    position: { x, z, region, facing: 0 },
    members: [initialMember(0), initialMember(1), initialMember(2)],
    lineup: [
      { member: 0, cell: 'BC' },
      { member: 1, cell: 'FC' },
      { member: 2, cell: 'BR' },
    ],
  })
}
test('both mill roads preserve a clear trail and the central shortcut opens only after the story', () => {
  for (const z of [-3, 3]) {
    const run = walker()
    run.sync(visit())
    for (const [x, aim] of [
      [-3, 0],
      [-2, z],
      [3, z],
      [6, 0],
      [7.4, 0],
    ]) {
      assert.ok(run.walkTo({ x, z: aim }))
      for (let frame = 0; run.walking() && frame < 190; frame++) {
        run.step(0, 0, 1 / 60)
        for (const behind of [0, companionGap, companionGap * 2])
          assert.ok(worldGround().open(run.sample(behind)))
      }
      assert.ok(distance(run.place(), { x, z: aim }) < 1e-6)
    }
    assert.equal(run.nearby()?.id, 'wheel')
  }
  const run = walker(),
    t = visit('farm', -3)
  run.sync(t)
  run.step(1, 0, 1)
  assert.ok(Math.abs(run.place().x + 0.35) < 1e-8)
  assert.equal(run.nearby('mill'), undefined)
  run.sync({ ...t, stories: [{ id: 0, step: 'done', stage: 4 }] })
  run.step(1, 0, 1)
  assert.ok(run.place().x > 3)
})
test('walking distance is fixed per tick, camera-relative and cancellable', () => {
  const run = walker()
  run.sync(visit('grassland', 0))
  for (let i = 0; i < 120; i++) run.step(0, 1, 1 / 120, Math.PI / 2)
  assert.ok(Math.abs(run.place().x - 3.6) < 1e-8)
  assert.ok(Math.abs(run.sample(0.9).x - 2.7) < 1e-8)
  assert.ok(Math.abs(run.sample(1.8).x - 1.8) < 1e-8)
  run.walkTo({ x: 8, z: -1 })
  run.step(-1, 0, 0.1)
  assert.equal(run.walking(), false)
  assert.ok(run.place().x < 3.6)
  assert.ok(!run.walkTo({ x: 15, z: 0 }))
})
test('nearby interactions need line of sight and a 1.2 metre radius', () => {
  const gap = places.farm.find((s) => s.id === 'gap')!
  assert.equal(canReach(visit('farm', -2.2), gap), true)
  assert.equal(canReach(visit('farm', -2.21), gap), false)
  assert.equal(canReach(visit('farm', 0.4), { ...gap, x: -0.4 }), false)
  assert.equal(canReach(visit('farm', -0.4), { ...gap, x: -0.4 }), true)
})
test('all six regions have navigable approaches and only one verb per anchor', () => {
  const visits = (Object.keys(places) as Place['region'][]).map((region) => visit(region, -9))
  const snow = visit('snowfield', -9)
  visits.push(
    { ...snow, xp: 900, quest: 'Q10', step: 'after' },
    {
      ...snow,
      xp: 1000,
      quest: 'Q11',
      receipts: [{ key: snow.trip + '/report/Q10', request: 'report' }],
    },
  )
  const seen = new Set<string>()
  for (const t of visits) {
    const run = walker()
    run.sync(t)
    const anchors = spotsFor(t)
    for (const p of anchors) {
      assert.ok(run.walkTo(p), p.id)
      for (let i = 0; i < 900 && run.walking(); i++) run.step(0, 0, 1 / 60)
      assert.equal(run.nearby()?.id, p.id)
      seen.add(t.position.region + '/' + p.id)
    }
  }
  const expected = Object.entries(places).flatMap(([region, spots]) =>
    spots.map((p) => region + '/' + p.id),
  )
  assert.deepEqual(
    seen,
    new Set([...expected, ...[...springs, ...wildlife].map((s) => s.region + '/' + s.id)]),
  )
  assert.ok(ground('riverside').move({ x: 3, z: 0 }, { x: 3, z: -6 }).z > -4.5)
  assert.ok(ground('riverside').clear({ x: -2, z: 0 }, { x: -2, z: -10 }))
})
test('all three evacuees must arrive at each windbreak, including after reload', () => {
  const t: Travel = {
    ...visit('snowfield', 8),
    xp: 900,
    quest: 'Q10',
    step: 'after',
    puzzle: { id: 'Q10', values: [] },
  }
  const point = (id: string) => places.snowfield.find((s) => s.id === id)!
  for (const id of ['rescue', 'wind', 'marker', 'shelter']) {
    const from = t.position,
      p = point(id),
      d = distance(p, from)
    if (d > 0) {
      t.position = { ...from, x: p.x + 1.15, z: p.z }
      assert.ok(canReach(t, p))
      assert.equal(escorted(t, p), false, id)
    }
    t.position = { ...from, x: p.x, z: p.z }
    assert.ok(escorted(t, p), id)
    t.puzzle!.values.push(id)
    const positions = rescueParty(t)
    assert.equal(positions.length, 3)
    assert.ok(positions.every(ground('snowfield').open))
    assert.deepEqual(positions, rescueParty(structuredClone(t)))
  }
  assert.deepEqual(rescueParty({ ...t, step: 'report' }), [])
})
test('landmarks load with vertex paint and survive scene changes until final disposal', async () => {
  const data = readFileSync(new URL('./art/hamlet.glb', import.meta.url))
  const models = await hamlet(Uint8Array.from(data).buffer)
  const root = new Group()
  let disposed = 0
  for (const name of [
    'Chime',
    'Belfry',
    'Market',
    'Target',
    'Arrow',
    'Wheel',
    'Bell',
    'Cottage',
  ] as const) {
    const mesh = models.copy(name)
    const color = mesh.geometry.attributes.color
    const tones = new Set<number>()
    for (let i = 0; i < color.count; i++) tones.add(color.getX(i))
    assert.ok(tones.size > 1, name + ' must retain its vertex paint')
    mesh.geometry.addEventListener('dispose', () => disposed++)
    root.add(mesh)
  }
  clearGroup(root)
  assert.equal(disposed, 0)
  models.dispose()
  assert.equal(disposed, 8)
})

test('A ground click can detour, retarget mid-walk, approach a wall and follow the playable edge', () => {
  const run = walker()
  run.sync(visit('farm', -3, 0))
  run.aim(toWorld('farm', { x: 3, z: 0 }))
  let detour = 0
  for (let frame = 0; frame < 300 && run.walking(); frame++) {
    run.step(0, 0, 1 / 60)
    const p = run.place()
    assert.ok(ground('farm').open(p))
    detour = Math.max(detour, Math.abs(p.z))
  }
  assert.ok(detour > 2.35)
  assert.ok(distance(run.place(), { x: 3, z: 0 }) < 1e-5)
  run.aim(toWorld('farm', { x: -4, z: 3 }))
  run.step(0, 0, 0.2)
  run.aim(toWorld('farm', { x: 0, z: 0 }))
  assert.ok(run.destination()!.x >= centers.farm.x + 0.3499)
  run.step(0, 0, 2)
  assert.equal(run.destination(), undefined)
  assert.ok(Math.abs(run.place().x - 0.35) < 1e-5)
  run.sync(visit('grassland', 0, 0))
  run.aim({ x: 0, z: -40 })
  run.step(0, 0, 4)
  assert.ok(Math.abs(run.sample(0).z + bounds.z - 0.351) < 1e-6)
  assert.ok(ground('grassland').open(run.place()))
  run.aim({ x: 9, z: 5 })
  run.step(-1, 0, 0.1)
  assert.equal(run.walking(), false)
})

test('One world has deterministic seams, collision-free diagonal travel and no follower jumps', () => {
  for (const region of regions) {
    const { x, z } = centers[region]
    assert.deepEqual(locate(x, z), { region, x: 0, z: 0, facing: 0 })
    const point = { x: x + 9.35, z: z - 7.75 }
    assert.deepEqual(toWorld(region, locate(point.x, point.z)), point)
  }
  assert.deepEqual(locate(-13, 0), { region: 'woodland', x: -13, z: -10, facing: 0 })
  assert.equal(locate(13, 0).region, 'desert')
  const run = walker()
  run.sync(visit('farm', 12.9, 9.9))
  run.step(1, 1, 0.1)
  assert.equal(run.place().region, 'woodland')
  assert.equal(
    run.spots().some((s) => s.id === 'post'),
    true,
  )
  assert.ok(Math.abs(run.steps - 0.36) < 1e-9)
  const tail = run.sample(0.9)
  const before = run.steps
  run.sync({ ...visit(), position: run.place() })
  assert.equal(run.steps, before)
  assert.deepEqual(run.sample(0.9), tail)
  run.step(-1, -1, 0.1)
  assert.equal(run.place().region, 'farm')
  assert.ok(distance(run.place(), { x: 12.9, z: 9.9 }) < 1e-8)
})

test('Every region can be reached by a continuous route from the initial farm without a quest or waypoint', () => {
  const t = visit()
  const run = walker()
  run.sync(t)
  const crossings = new Set([t.position.region])
  for (const region of ['riverside', 'woodland', 'desert', 'snowfield', 'grassland', 'farm'] as const) {
    const target = wildlife.find((w) => w.region === region)!
    assert.equal(run.walkTo(target, region), true)
    const goal = toWorld(region, target)
    assert.deepEqual(run.destination(), goal)
    for (let i = 0; run.walking() && i < 2000; i++) {
      const previous = run.place()
      const head = run.sample(0)
      const tail = run.sample(2 * companionGap)
      run.step(0, 0, 1 / 60)
      const p = run.place()
      assert.ok(distance(head, run.sample(0)) <= 0.060001)
      assert.ok(distance(tail, run.sample(2 * companionGap)) <= 0.060001)
      assert.ok(validPosition(p, false))
      if (p.region !== previous.region) {
        crossings.add(p.region)
        const steps = run.steps
        const behind = run.sample(1.8)
        run.sync({ ...t, position: p })
        assert.deepEqual(run.sample(1.8), behind)
        assert.equal(run.steps, steps)
        assert.deepEqual(run.destination(), goal)
      }
    }
    assert.equal(run.walking(), false)
    assert.equal(run.place().region, region)
    assert.equal(run.nearby()?.id, target.id)
    assert.ok(distance(run.sample(0), goal) < 1e-6)
  }
  assert.deepEqual(crossings, new Set(regions))
})

test('Painted roads cross all seven borders on dry, unobstructed ground with either fence layout', () => {
  for (const shortcut of [false, true]) {
    const floor = worldGround(shortcut)
    const borders = new Set<string>()
    for (const route of pathsAcross(shortcut)) {
      let previous = { x: route[0][0], z: route[0][1] }
      for (const [x, z] of route) {
        assert.equal(elevation(x, z), 0)
        assert.ok(floor.clear(previous, { x, z }), `Blocked trail to ${x},${z}`)
        const from = locate(previous.x, previous.z).region
        const to = locate(x, z).region
        if (from !== to) borders.add([from, to].sort().join('/'))
        previous = { x, z }
      }
    }
    assert.equal(borders.size, 7)
  }
})

test('A global ground click goes around the ponds and carries its path across the former edge', () => {
  const run = walker()
  run.sync(visit('farm', 6, 8))
  const goal = toWorld('riverside', { x: 6, z: 0 })
  run.aim(goal)
  assert.deepEqual(run.destination(), goal)
  const map = worldGround()
  assert.equal(map.clear(run.sample(0), goal), false)
  for (let i = 0; run.walking() && i < 900; i++) {
    run.step(0, 0, 1 / 60)
    assert.ok(map.open(run.sample(0)))
  }
  assert.equal(run.place().region, 'riverside')
  assert.ok(distance(run.sample(0), goal) < 1e-6)
})

test('Older local wall contacts and subpixel crossings remain valid after projection', () => {
  for (const t of [
    visit('farm', 7.85, 0),
    visit('farm', 3.97, 2.21),
    visit('snowfield', 4.47, 1.31),
    visit('riverside', 2.85, 1.2),
    visit('desert', -5.949999999999999, -1),
  ]) {
    assert.ok(validPosition(t.position, false))
    const run = walker()
    run.sync(t)
    assert.ok(run.walkTo({ x: -8, z: 1 }))
  }
  for (const z of [-1e-14, -1e-16, 0, 1e-16, 1e-14]) assert.ok(validPosition(locate(-2, z), false))
})

test('A delayed checkpoint at the previous step does not restart an ongoing walk', () => {
  const run = walker()
  const t = visit('farm', 12.95, 8)
  run.sync(t)
  run.walkTo({ x: -9, z: 8 }, 'grassland')
  run.step(0, 0, 1 / 60)
  const position = run.place()
  assert.equal(position.region, 'grassland')
  run.step(0, 0, 0.1)
  const head = run.sample(0)
  const tail = run.sample(2 * companionGap)
  run.sync({ ...t, position })
  assert.deepEqual(run.sample(0), head)
  assert.deepEqual(run.sample(2 * companionGap), tail)
  assert.equal(run.walking(), true)
})
