import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  add,
  and,
  compileGame,
  component,
  duration,
  entity,
  event,
  game,
  payload,
  ref,
  related,
  when,
} from '../../../src/engine/composition/index.js'
import {
  ability,
  affords,
  cooldown,
  ready,
  remainingTicks,
  spend,
} from '../../../src/engine/gameplay/index.js'
import { createRegistry, execute, unwrap } from '../src/index.js'
import { parseArgv } from '../src/argv.js'
import { cli, processRun } from './process.js'
import { pin, project } from './sessions.js'
import { fragment, invokeFragment } from './fragments.js'

const remaining = ['compose', 'formula', 'remaining-ticks']
const gate = ['create', 'predicate', 'ready']
const balance = ['create', 'predicate', 'affords']
const due = ref('readyAt')
const energy = ref('energy')
const json = JSON.stringify
const bow = game(
  entity(
    'Ranger',
    component('energy', 6),
    component('readyAt', 0),
    when(event('fire'), ability(cooldown(due, duration('250ms')), spend(energy, 3))),
  ),
)

test('readiness and cost predicates use the same ticks as an actual ability, including a saved session', async (t) => {
  const { dir, call, session, content } = await project(t)
  const inputs = [{ at: 0, event: 'fire' }]
  await writeFile(join(dir, 'bow.game.yaml'), stringify(bow, { aliasDuplicateObjects: false }))
  await writeFile(join(dir, 'shots.json'), json(inputs))
  const time = await fragment([...remaining, '--stdin'], { '-': due })
  const clock = await fragment([...gate, '--stdin'], { '-': due })
  const canAfford = await fragment([...balance, '--stdin', '--value', '3'], { '-': energy })
  const predicate = await fragment(['compose', 'predicate', 'and', '--stdin', '--with', 'price.json'], {
    '-': clock,
    'price.json': canAfford,
  })
  const eligible = and(ready(due), affords(energy, 3))
  assert.deepEqual(predicate, eligible)
  assert.deepEqual(time, remainingTicks(due))
  const plan = compileGame(bow)
  const run = plan.create({ inputs })
  const canFire = unwrap(plan.predicate('Ranger', eligible))
  const left = unwrap(plan.formula('Ranger', remainingTicks(due)))
  const source = ['-f', 'bow.game.yaml', '--replay', 'shots.json']
  const query = (kind: string, expr: unknown, where: string[]) =>
    call(
      ['query', kind, 'Ranger', ...where, '--expression', '-', '--emit', 'value', '--read-only'],
      0,
      json(expr),
    ).value
  try {
    for (const tick of [249999, 250000]) {
      run.advanceToTick(tick)
      const args = [...source, '--tick', String(tick)]
      assert.equal(query('formula', time, args), unwrap(left.evaluate(run)))
      assert.equal(query('predicate', predicate, args), unwrap(canFire.evaluate(run)))
    }
    assert.equal(unwrap(canFire.evaluate(run)), true)
    const opened = call(['create', 'session', 'summit', ...source, '--tick', '250000']).value
    const shot = call(['send', 'event', 'fire', ...session, ...pin(opened.revision)]).value
    run.send('fire')
    assert.equal(shot.state.values['Ranger.energy'], 0)
    call(['step', 'session', 'summit', '--tick', '500000', ...pin(shot.revision)])
    run.advanceToTick(500000)
    const before = await content()
    assert.equal(query('formula', time, session), 0)
    assert.equal(query('predicate', clock, session), true)
    assert.equal(query('predicate', predicate, session), false)
    assert.equal(unwrap(canFire.evaluate(run)), false)
    assert.equal(await content(), before)
  } finally {
    run.dispose()
  }
})
test('a balance may be reached via a relation, and a dynamic price may come from another declaration', async () => {
  const purse = related('owner', 'gold')
  const amount = add(ref('price'), 1)
  const check = await fragment([...balance, '-f', 'purse.json', '--with', '-'], {
    'purse.json': purse,
    '-': amount,
  })
  assert.deepEqual(check, affords(purse, amount))
  const clock = ref('Ranger', 'readyAt')
  const out = processRun([...remaining, '--stdin', '--pass-through'], stringify(clock))
  assert.equal(out.status, 0, out.stderr)
  assert.deepEqual(JSON.parse(out.stdout), remainingTicks(clock))
  const price = await fragment([...balance, '--stdin', '--value', '0'], { '-': energy })
  const plan = compileGame(bow)
  const run = plan.create()
  try {
    assert.deepEqual(price, affords(energy, 0))
    assert.equal(unwrap(unwrap(plan.predicate('Ranger', price)).evaluate(run)), false)
  } finally {
    run.dispose()
  }
})

test('reference-only operations check the first file before a price and reject extra operands before I/O', async () => {
  const registry = createRegistry()
  const reads: string[] = []
  const probe = await execute(
    parseArgv([...balance, '-f', 'sum.json', '--with', 'price.json'], registry, 'affords').command,
    {
      project: '.',
      permissions: ['read', 'filesystem'],
      read: async (file) => {
        reads.push(file)
        return json(add(3, 1))
      },
    },
    registry,
  )
  assert.ok(!probe.ok)
  assert.equal(probe.error.code, 'schema.invalid')
  assert.deepEqual(reads, ['sum.json'])
  assert.equal(probe.locations?.[0].file, 'sum.json')
  for (const cmd of [gate, remaining]) {
    const invalid = await invokeFragment([...cmd, '--stdin'], { '-': payload() })
    assert.ok(!invalid.ok)
    assert.equal(invalid.error.code, 'schema.invalid')
    assert.equal(invalid.locations?.[0].file, '-')
    assert.equal(cli([...cmd, '-f', 'missing.json', '--value', '1'], 1).error.code, 'input.conflict')
    assert.equal(cli([...cmd, '-f', 'missing.json', '--with', '-'], 1).error.code, 'input.conflict')
  }
  assert.equal(cli([...balance, '-f', 'missing.json'], 1).error.code, 'input.required')
  assert.equal(
    cli([...balance, '-f', 'missing.json', '--with', '-', '--value', '2'], 1).error.code,
    'input.conflict',
  )
})
