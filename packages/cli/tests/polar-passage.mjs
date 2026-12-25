// Optional integration for the engine team's offline level. Only the JSON
// payload is read. The viewer is never executed or rebuilt by this test.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { polarPassage } from '../../../examples/studio/polar-relay/clearance.ts'
import { point, space } from '../../../src/engine/physics/index.ts'
import { parseArgv } from '../src/argv.ts'
import { createRegistry, execute } from '../src/index.ts'
import { localEnvironment } from '../src/node.ts'
import { cli, root } from './process.ts'
import { survey } from './passage-geometry.mjs'

const source = process.argv[2] ? resolve(process.argv[2]) : join(root, 'artifacts/engine/relay-page')
const html = await readFile(join(source, 'level.html'), 'utf8')
const block = html.match(/<script id="resources" type="application\/json">([\s\S]+?)<\/script>/)
assert.ok(block, 'level.html must contain JSON resources')
const { instances } = JSON.parse(block[1])
const { deck } = JSON.parse(await readFile(join(source, 'level.json'), 'utf8'))
assert.equal(instances.length, 2751)
const ground = survey(instances, deck)
const data = polarPassage(instances, deck)
if (!data.ok) assert.fail(JSON.stringify(data.error))
const lane = data.value
const at = (x, d) => point(space('Deck', 'm'), x, d)
const base = join(root, 'artifacts/cli')
await mkdir(base, { recursive: true })
const dir = await mkdtemp(join(base, 'passage-'))
const save = (name, data) => writeFile(join(dir, name), JSON.stringify(data, null, 2) + '\n')
const file = 'visitor.controller.json'
const subject = ['-f', file]
await save(file, lane.plan.ir)
const registry = createRegistry()
const env = localEnvironment(dir, { permissions: ['read', 'filesystem', 'execute'] })
async function run(argv, input) {
  const { command } = parseArgv(argv, registry, 'passage', dir)
  const result = await execute(
    command,
    input ? { ...env, stdin: async () => JSON.stringify(input) } : env,
    registry,
  )
  if (!result.ok) assert.fail(JSON.stringify(result))
  return result.value
}
const effective = await run(['get', 'obstacles', ...subject])
const locations = await run(['explain', 'controller', ...subject])
assert.deepEqual(
  effective.map((item) => item.id),
  ground.ids,
)
const raw = await readFile(join(dir, file), 'utf8')
const origins = new Map()
for (const [i, obstacle] of locations.obstacles.entries()) {
  const { source, start, end } = obstacle.source
  assert.equal(obstacle.id, ground.ids[i])
  assert.deepEqual(JSON.parse(raw.slice(start.offset, end.offset)), effective[i])
  origins.set(obstacle.id, source)
}
assert.equal(origins.size, 129)

const query = (op, value) => run(['query', 'controller', op, ...subject, '--input', '-'], value)
// Negative control: both endpoints are accessible. An endpoint-only test
// would accept the straight line through the drum.
const start = at(0.73, 13.5),
  finish = at(0.73, 16.5),
  middle = at(0.73, 14.6)
const negative = survey(instances, deck)
assert.ok(negative.open(start) && negative.open(finish) && !negative.open(middle))
assert.throws(
  () =>
    negative.checkPath(start, {
      position: finish,
      distance: 3,
      legs: [{ from: start, to: finish, distance: 3 }],
    }),
  /Drum_2486/,
)
assert.equal(await query('open', middle), false)
const bad = cli(
  ['simulate', 'controller', ...subject, '--project', dir, '--input', '-'],
  1,
  JSON.stringify([middle, finish]),
)
assert.equal(bad.error.code, 'controller.overlap')
assert.deepEqual(
  bad.locations.map((item) => [item.file, item.source]),
  [
    ['-', [0]],
    [file, origins.get('Drum_2486')],
  ],
)
const probes = []
for (const [x, z, dx, dz, id] of [
  [0.73, 13.5, 0, 3, 'Drum_2486'],
  [-1.7, 1.62, 0, 60, 'Block_1316'],
  [-1.7, 2, 9, 4, 'Block_253'],
  [-1, 4, -20, 0, 'Rails'],
]) {
  const pair = { from: at(x, z), to: at(x + dx, z + dz) }
  const hit = await query('cast', pair)
  assert.equal(hit.contacts[0].id, id)
  assert.deepEqual(hit.contacts[0].source, origins.get(id))
  const path = await query('move', pair)
  assert.deepEqual(hit, path.legs[0].hit)
  assert.equal(await query('open', path.position), true)
  ground.checkPath(pair.from, path)
  probes.push({ id, fraction: hit.fraction })
}

// The viewer consumes displacements. Feed the CLI the equivalent
// absolute goals, rounding once at the same point as the viewer.
const seed = 0x1cebe11
let rng = seed
function random() {
  rng = (Math.imul(1664525, rng) + 1013904223) >>> 0
  return rng / 0x100000000
}
const points = [at(-1.7, 1.62)],
  expected = []
let current = points[0]
for (let i = 0; i < 512; i++) {
  const dx = 12 * random() - 6,
    dz = (i % 9 === 0 ? 70 : 12) * (random() - 0.5)
  const { x, z } = current
  const moved = lane.trace(x, z, dx, dz)
  if (!moved.ok) assert.fail(JSON.stringify({ i, x, z, dx, dz, error: moved.error }))
  points.push(at(x + dx, z + dz))
  expected.push(moved.value)
  current = moved.value.position
}
const path = 'deck.waypoints.json'
await save(path, points)
const follow = ['simulate', 'controller', ...subject, '--input', path]
const route = await run(follow)
assert.equal(route.steps.length, expected.length)
assert.deepEqual(route.origin, points[0])
let travelled = 0
const contacts = []
const counts = {}
for (const [step, { movement, target }] of route.steps.entries()) {
  assert.deepEqual(target, points[step + 1])
  assert.deepEqual(movement, expected[step])
  counts[movement.state] = (counts[movement.state] ?? 0) + 1
  const previous = step ? route.steps[step - 1].movement.position : route.origin
  travelled += ground.checkPath(previous, movement)
  for (const [leg, segment] of movement.legs.entries())
    for (const hit of segment.hit?.contacts ?? []) {
      assert.deepEqual(hit.source, origins.get(hit.id))
      contacts.push({ step, leg, ...hit })
    }
}
assert.ok(Math.abs(travelled - route.distance) < 1e-9)
assert.deepEqual(route.position, current)
assert.deepEqual(await run([...follow, '--emit', 'contacts']), contacts)
const positions = cli([...follow, '--project', dir, '--emit', 'positions']).value
assert.deepEqual(positions, [route.origin, ...expected.map((m) => m.position)])
assert.ok(positions.every((p) => ground.open(p)))
const report = {
  surveySha256: createHash('sha256').update(JSON.stringify({ instances, deck })).digest('hex'),
  placements: instances.length,
  obstacles: origins.size,
  probes,
  seed,
  steps: route.steps.length,
  counts,
  routeContacts: contacts.length,
  routeObstacles: new Set(contacts.map((item) => item.id)).size,
  distance: route.distance,
  endpoint: current,
  ...ground.report(),
}
assert.equal(report.pairs, report.segments * report.obstacles)
assert.ok(report.segments > 512 && report.contacts > 100 && report.touched > 10)
assert.ok(counts.arrived && counts.blocked && counts.slid)
await save('report.json', report)
console.log(dir)
console.log(JSON.stringify(report))
