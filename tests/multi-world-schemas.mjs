import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import {
  runtime,
  world,
  clock,
  snapshot,
  sequence,
  ability,
  attribute,
  scene,
  testing,
} from '../packages/engine/src/public.ts'
import { compileWorlds } from '../packages/engine/src/worlds/index.ts'

// These documents are validated in Go against the distributed JSON Schema,
// independently of the runtime validator and the TypeScript declarations.
export async function worldExamples(accept, reject) {
  const source = parse(await readFile('examples/multi-world-runtime/project.yaml', 'utf8'))
  accept('worldProject', source, 'duel, armory, inventory and six route declarations')
  reject(
    'worldProject',
    source,
    'clock frequency cannot be zero',
    (d) => (d.definitions[0].clock.hz = 0),
  )
  reject(
    'worldProject',
    source,
    'wrong game version in a placement library',
    (d) => (d.scenes = [{ id: 'gate', game: { ...d.definitions[0].game, version: 3 } }]),
  )
  reject(
    'worldProject',
    source,
    'a route is not executable code',
    (d) => (d.routes[0].callback = 'sell()'),
  )
  const project = runtime.from(
    source,
    world.instance('game', 'battle'),
    world.instance('preview', 'preview'),
    world.instance('ui', 'menu'),
  )
  accept('runtime', project, 'typed world library and instance bindings')
  accept('runtime', runtime.normalize(project), 'normalized ID paths')
  reject('runtime', project, 'unknown declaration version', (doc) => (doc.version = 2))
  reject('runtime', project, 'bad world clock', (doc) => (doc.instances[0].clock = { hz: 0 }))
  const ref = world.ref('game')
  const suite = parse(await readFile('examples/multi-world-runtime/damage.tests.yaml', 'utf8'))
  accept('tests', suite, 'runtime program with a numeric expectation')
  accept('testReport', testing.runTests(suite), 'runtime report uses the same frame contract')
  reject('tests', suite, 'queries cannot be used as test actions', (d) => {
    d.tests[0].when = world.inspect(ref)
  })
  reject('tests', suite, 'a test refers to a declaration, not a host generation', (d) => {
    d.tests[0].given.target.generation = 2
  })
  const attack = ability.define('attack', attribute.subtract('mana', 10))
  accept('runtimeAbility', attack, 'reusable game effects')
  reject(
    'runtimeAbility',
    attack,
    'cannot embed host commands',
    (d) => (d.effects[0] = world.pause(ref)),
  )
  const placed = scene.load(ref, scene.place('town', 'market'))
  accept('runtimeOperation', placed, 'place a scene in this world')
  reject('runtimeOperation', placed, 'not an entity', (d) => (d.placement.kind = 'entity'))
  const change = world.configure(ref, clock.fixed(30), world.paused())
  accept('runtimeChange', change, 'managed fields')
  reject('runtimeChange', change, 'cannot reset initial state', (doc) => (doc.seed = 1))
  const edit = {
    baseRevision: 0,
    patch: [{ op: 'replace', path: '/instances/game/state', value: 'paused' }],
  }
  accept('runtimeChange', edit, 'revision and ID-based patch')
  reject(
    'runtimeChange',
    edit,
    'cannot address array indices',
    (doc) => (doc.patch[0].path = '/instances/0/state'),
  )
  const program = sequence(world.pause(ref), world.step(ref, 10), snapshot.capture(ref, 'base'))
  accept('runtimeOperation', program, 'serializable operation program')
  reject(
    'runtimeOperation',
    program,
    'invalid operation in a sequence',
    (doc) => (doc.operations[1].count = 0),
  )
  accept('runtimeQuery', world.inspect(ref), 'read-only inspection')
  accept('runtimeQuery', world.metrics(ref, 'Combat'), 'metric views by world and processor')
  reject('runtimeQuery', world.metrics(ref), 'a metric query cannot write', (doc) => (doc.value = 3))
  reject('runtimeQuery', world.inspect(ref), 'read-only', (doc) => (doc.op = 'world.pause'))
  for (const request of JSON.parse(
    await readFile('examples/multi-world-runtime/room.requests.json', 'utf8'),
  )) {
    accept('runtimeRequest', request, 'common request, ' + request.verb)
  }
  reject(
    'runtimeRequest',
    { verb: 'execute', operation: program },
    'a write is never a query',
    (doc) => (doc.verb = 'query'),
  )
  accept(
    'runtime',
    JSON.parse(await readFile('examples/multi-world-runtime/room.runtime.json', 'utf8')),
    'short-form JSON and vector values',
  )
  const live = compileWorlds(source).create()
  try {
    const target = live.instantiate('battle', 'game', 71)
    live.start(target)
    live.pause(target)
    live.step(target, 120)
    live.post(target, 'equip', { helm: 3 }, live.entity(target, 'Knight'))
    const saved = live.snapshot(target)
    const restore = snapshot.restore(saved, world.instance('clone', 'battle'))
    accept('runtimeOperation', restore, 'portable branch with a complete snapshot')
    reject(
      'runtimeOperation',
      restore,
      'an ID cannot replace a snapshot',
      (doc) => (doc.source = 'turn'),
    )
    accept('worldSnapshot', saved, 'paused instance with streams, timers and a targeted input')
    reject('worldSnapshot', saved, 'unknown state profile', (s) => (s.profile = 'future'))
    reject(
      'worldSnapshot',
      saved,
      'missing entity generation',
      (s) => delete s.inbox[0].target.generation,
    )
    reject('worldSnapshot', saved, 'unknown nested clock', (s) => (s.policy.clock.mode = 'free'))
    accept('worldSnapshot', { ...saved, clock: { ...saved.clock, submicro: -0.5 } }, 'rounded half tick')
    reject('worldSnapshot', saved, 'half tick already credited', (s) => (s.clock.submicro = 0.5))
    const fork = { op: 'fork', source: saved, id: 'guard' }
    accept('worldCommand', fork, 'portable fork from an embedded snapshot')
    accept(
      'worldCommand',
      { op: 'diff', before: 'saved', after: target },
      'compare saved slot and generation',
    )
    reject(
      'worldCommand',
      fork,
      'invalid embedded simulation',
      (c) => delete c.source.simulation.game.entities,
    )
    reject(
      'worldCommand',
      { op: 'step', target },
      'a name is not a capability',
      (c) => delete c.target.generation,
    )
    const replay = { steps: 60, inputs: [{ step: 0, event: 'attack' }] }
    accept('worldReplay', replay, 'one second attack')
    reject('worldReplay', replay, 'invalid input boundary', (r) => (r.inputs[0].step = -1))
  } finally {
    live.close()
  }
}
