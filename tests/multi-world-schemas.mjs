import { readFile } from 'node:fs/promises'
import { parse } from 'yaml'
import { compileWorlds } from '../src/engine/worlds/index.ts'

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
  const live = compileWorlds(source).create()
  try {
    const target = live.instantiate('battle', 'game', 71)
    live.start(target)
    live.pause(target)
    live.step(target, 120)
    live.post(target, 'equip', { helm: 3 }, live.entity(target, 'Knight'))
    const saved = live.snapshot(target)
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
