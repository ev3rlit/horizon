import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  above,
  add,
  algebra,
  boost,
  compileGame,
  component,
  connect,
  count,
  despawn,
  disconnect,
  dynamic,
  entity,
  event,
  game,
  increment,
  matching,
  primitive,
  ref,
  related,
  relation,
  relationType,
  seconds,
  set,
  spawn,
  system,
  when,
  type EffectPolicy,
  type Simulation,
} from '../packages/engine/src/composition'
import { EngineFault } from '../packages/engine/src/result'
import type { Layout } from '../packages/engine/src/composition/plan.ts'

function errorOf(work: () => unknown) {
  try {
    work()
  } catch (error) {
    if (error instanceof EngineFault) return error.data
    throw error
  }
  throw new assert.AssertionError({ message: 'The declaration was accepted.' })
}
const layoutOf = (run: Simulation) => Reflect.get(run, 'layout') as Layout
const actionOf = (run: Simulation, id: string) => layoutOf(run).actions.get(id)!

test('Rows of one system rule run the same program with their own operands', () => {
  const guard = (id: string, hp: number, to = 'Base') =>
    entity(id, component('hp', hp), component('regen', hp / 10), relation('post', to))
  const run = compileGame(
    game(
      [
        entity('Base', component('bonus', 1)),
        entity('Camp', component('bonus', 5)),
        guard('A', 10),
        guard('B', 20, 'Camp'),
      ],
      relationType('post', ['hp'], ['bonus'], {
        outgoing: { max: 1 },
        onSourceDelete: 'detach',
        inverse: 'guards',
      }),
      system(
        'Recovery',
        matching('hp', 'regen'),
        when(event('rest'), increment('hp', add(ref('regen'), related('post', 'bonus')))),
        when(above(ref('hp'), 100), set('regen', 0)),
      ),
      system('Muster', matching('bonus'), when(event('muster'), set('bonus', count('guards')))),
    ),
  ).create()
  run.edit(spawn(guard('C', 30, 'Camp')))
  for (const rule of [0, 1]) {
    const [a, b, c] = ['A', 'B', 'C'].map((id) => actionOf(run, `Recovery/${id}#${rule}`))
    assert.equal(b.instructions, a.instructions)
    assert.equal(c.instructions, a.instructions)
    assert.equal(new Set([a, b, c].map((action) => action.links.join())).size, 3)
  }
  // Reusing a program spends the same share of the plan's size limit.
  const { rows } = layoutOf(run).link.store
  assert.equal(new Set(['A', 'B', 'C'].map((id) => rows.get(id)!.cost)).size, 1)
  run.send('rest')
  assert.deepEqual(
    ['A', 'B', 'C'].map((id) => run.read(ref(id, 'hp'))),
    [12, 27, 38],
  )

  // The size of a relation is an operand too, so an edit replaces it alone.
  const muster = () => actionOf(run, 'Muster/Camp#0')
  const program = muster().instructions
  assert.ok(
    run.edit([disconnect('A', 'post', 'Base'), connect('A', relation('post', 'Camp')), despawn('B')]).ok,
  )
  run.send('muster')
  assert.deepEqual([run.read(ref('Base', 'bonus')), run.read(ref('Camp', 'bonus'))], [0, 2])
  assert.equal(muster().instructions, program)
  run.send('rest')
  assert.equal(run.read(ref('A', 'hp')), 12 + 1 + 2)
  assert.deepEqual(run.structuralWork(), { revised: 2, relinked: {} })
})

test('A row that would compile differently reports what it reports on its own', () => {
  const policy = (limit: number): EffectPolicy => ({
    id: 'haste',
    owner: 'target',
    mode: { kind: 'stack', limit },
  })
  const metres = component('x', { type: 'number', unit: 'm', default: 0 })
  const pause = component('v', { type: 'number', unit: 's', default: 1 })
  const plain = entity('Plain', component('x', 0), component('v', 1))
  const boosted = (limit: number) => ({ ...boost(ref('v'), 1, seconds(1)), policy: policy(limit) })
  const move = when(event('go'), increment('x', ref('v')))
  const cases = [
    {
      other: entity('Typed', metres, pause),
      rules: system('Move', matching('x', 'v'), move),
      code: 'unit.mismatch',
    },
    {
      other: entity('Half', component('x', 0)),
      rules: system('Move', matching('x'), move),
      code: 'composition.invalid',
    },
    {
      other: entity('Quick', component('v', 1), when(event('rush'), boosted(2))),
      rules: system('Haste', matching('v'), when(event('go'), boosted(3))),
      code: 'effect.conflict',
    },
  ]
  for (const { other, rules, code } of cases) {
    const alone = errorOf(() => compileGame(game([other], dynamic(rules))))
    const beside = errorOf(() => compileGame(game([plain, other], dynamic(rules))))
    assert.equal(beside.code, code)
    assert.deepEqual([beside.code, beside.path], [alone.code, alone.path])

    const run = compileGame(game([plain], dynamic(rules))).create()
    const before = run.snapshot()
    const refused = run.edit(spawn(other))
    assert.ok(!refused.ok)
    assert.deepEqual([refused.error.code, refused.error.path], [beside.code, beside.path])
    assert.deepEqual(run.snapshot(), before)
  }
})

test('A host operation is still bound once for every row', () => {
  let bound = 0
  const twice = primitive({
    id: 'test.twice',
    version: 1,
    parameters: ['value'],
    options: z.strictObject({}),
    bind: () => (bound++, (value) => value * 2),
  })
  const cell = (id: string, n: number) => entity(id, component('n', n))
  const run = compileGame(
    game(
      [cell('A', 1), cell('B', 2)],
      dynamic(system('Grow', matching('n'), when(event('go'), set('n', twice({}, ref('n')))))),
    ),
    { algebra: algebra(twice) },
  ).create()
  assert.equal(bound, 2)
  run.edit(spawn(cell('C', 3)))
  assert.equal(bound, 3)
  run.send('go')
  assert.deepEqual(
    ['A', 'B', 'C'].map((id) => run.read(ref(id, 'n'))),
    [2, 4, 6],
  )
})
