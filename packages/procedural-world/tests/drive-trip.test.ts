import { strict as assert } from 'node:assert'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { compileModelProject } from 'everlight-engine/modeling'
import type { Result } from 'everlight-engine/result'
import { openDrive, type Chassis, type DriveInput } from '../src/runtime.js'
import { generateTerrain, type Landscape } from '../src/terrain.js'
import { makeRig } from '../../../examples/procedural-world/red-mesa/rig.js'
import { createTrip } from '../../../examples/procedural-world/red-mesa/trip.js'

const read = (file: string) =>
  readFileSync(new URL('../../../examples/' + file, import.meta.url), 'utf8')
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
function value<T>(r: Result<T>): T {
  if (!r.ok) assert.fail(JSON.stringify(r.error))
  return r.value
}
const source = read('procedural-world/red-mesa/red-mesa.world.json')
const model = value(
  compileModelProject(
    value(readModelProjectSync({ packageText: read('procedural-modeling/pickup/talus.model.json') })),
  ),
)
const lengths = [1580, 2080].map((bedLength) => {
  const { artifact } = value(model.evaluate({ ...model.defaults, bedLength }, false))
  return { bedLength, chassis: makeRig(artifact, false).chassis }
})

function trip(land: Landscape, chassis: Chassis, replay?: DriveInput[]) {
  const session = value(openDrive(land, { chassis }))
  const start = session.state()
  const driver = replay ? undefined : createTrip(land)
  const stages = new Map<string, number>()
  if (replay) for (const e of replay) value(session.submit(e))
  const trace = createHash('sha256')
  let last = 0,
    unsupported = 0,
    soil = 0,
    collisions = 0
  const visited = new Set<string>()
  session.subscribe(({ state: s }) => {
    if (s.step !== last + 1) throw Error('dropped step')
    last = s.step
    if (s.mode !== 'drive') collisions++
    for (const c of s.contacts) {
      if (!c.supported) unsupported++
      if (c.surface === 'soil') soil++
      visited.add(c.surface)
    }
    trace.update(JSON.stringify(s))
  })
  let furthest = -Infinity,
    nearest = Infinity,
    entered = 0,
    reentered = 0
  const seen = new Set<string>()
  let previous: string[] = []
  const steps = replay ? replay.length * 8 : 52800
  for (let i = 0; i < steps; i += 8) {
    if (driver) {
      const input = driver.control(session.state())
      const { stage, done } = driver.progress()
      if (!stages.has(stage)) stages.set(stage, i)
      if (done) break
      value(session.control(input))
    }
    const s = value(session.tick(8))
    assert.equal(s.mode, 'drive', s.barrier.join('/'))
    const current = session.cells()
    for (const id of current)
      if (!previous.includes(id)) {
        if (seen.has(id)) reentered++
        seen.add(id)
        entered++
      }
    previous = current
    const here = land.locateMain(...s.rearXZ)
    if (here) {
      furthest = Math.max(furthest, here.s)
      nearest = Math.min(nearest, here.s)
    }
  }
  if (driver) {
    assert.ok(driver.progress().done, 'driver could not stop')
    assert.deepEqual(
      [...stages.keys()],
      [
        'approach',
        'exit',
        'access',
        'yard',
        'return-access',
        'merge',
        'outbound',
        'south-turn',
        'inbound',
        'north-turn',
        'finish',
      ],
    )
  }
  assert.equal(collisions, 0)
  assert.equal(unsupported, 0)
  assert.equal(soil, 0)
  assert.ok(visited.has('yard'))
  assert.ok(furthest > land.main.length - 1 && nearest < 1)
  assert.ok(reentered > 0)
  const end = session.state()
  assert.equal(last, end.step)
  assert.equal(Math.abs(end.vMps), 0)
  const offset = Math.hypot(end.rearXZ[0] - start.rearXZ[0], end.rearXZ[1] - start.rearXZ[1])
  assert.ok(offset < 1)
  const commands = session.recording()
  session.dispose()
  return {
    trace: trace.digest('hex'),
    stages: Object.fromEntries(stages),
    steps: last,
    entered,
    reentered,
    offset,
    commands,
  }
}

for (const [id, seed, shelf] of [
  ['A', 731, -52],
  ['B', 941, -52],
  ['C', 731, -60],
  ['D', 941, -60],
] as const) {
  test('drive ' + id + ' through both end turns, yard and return, with both TALUS bodies', async (t) => {
    const recipe = JSON.parse(source)
    recipe.seed = seed
    recipe.nodes
      .find((n: { id: string }) => n.id === 'main')
      .args.anchors.find((a: { id: string }) => a.id === 'shelf').xyz[0] = shelf
    const land = generateTerrain(recipe)
    assert.ok(land.obstacles.length > 0)
    for (const { chassis, bedLength } of lengths) {
      await t.test(bedLength + ' mm bed', (t) => {
        const { commands, ...report } = trip(land, chassis)
        const proof = {
          id,
          driver: 'test-controls',
          rateHz: 120,
          initialMps: 15,
          seed,
          shelf,
          bedLength,
          chassis,
          recipe: digest(JSON.stringify(recipe)),
          input: digest(JSON.stringify(commands)),
          ...report,
        }
        const out = process.env.PW_DRIVE_TAPES
        if (out) {
          mkdirSync(out, { recursive: true })
          writeFileSync(
            join(out, id + '-' + bedLength + '.json'),
            JSON.stringify({ ...proof, commands }) + '\n',
          )
        }
        t.diagnostic(JSON.stringify({ ...report, input: proof.input }))
        if (id === 'A' && bedLength === 1580) {
          const playback = trip(land, chassis, JSON.parse(JSON.stringify(commands)))
          assert.equal(playback.trace, report.trace)
        }
      })
    }
  })
}
