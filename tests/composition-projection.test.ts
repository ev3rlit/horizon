import assert from 'node:assert/strict'
import test from 'node:test'
import {
  atomic,
  compileGame,
  entity,
  component,
  emit,
  ref,
  increment,
  game,
  when,
  event,
  seconds,
  at,
  sequence,
  type Processor,
  type Game,
} from '../packages/engine/src/composition'
import { EngineFault, issue } from '../packages/engine/src/result'

function book(id: string, trace: string[]): Processor<{ total(): number }> {
  return {
    id,
    version: 1,
    link() {
      return {
        dependencies: { reads: ['scored'], writes: [id], emits: [] },
        open(_host, saved = 0) {
          let total = Number(saved)
          return {
            api: { total: () => total },
            save: () => total,
            dispose() {},
            project(tick, outputs) {
              assert.ok(Object.isFrozen(outputs) && outputs.every(Object.isFrozen))
              const next = outputs.reduce((n, o) => n + o.value, total)
              if (next > 10 && id === 'B')
                throw new EngineFault(issue('score.limit', { kind: 'rejection' }))
              return {
                commit() {
                  total = next
                  trace.push('commit ' + id + ' ' + tick + ' ' + next)
                },
                publish() {
                  trace.push('publish ' + id)
                  if (id === 'A' && next === 9) throw Error('display')
                },
              }
            },
          }
        },
      }
    },
  }
}
function start() {
  const trace: string[] = []
  const a = book('A', trace),
    b = book('B', trace)
  const fragment: Game = {
    version: 1,
    entities: [],
    systems: [],
    processors: [a, b].map(({ id, version }) => ({ id, version, parameters: {} })),
  }
  const run = compileGame(
    game(
      fragment,
      entity(
        'Player',
        component('wins', 0),
        when(event('award'), atomic(increment('wins', 1), emit('scored', 5), emit('scored', 4))),
        when(
          event('twice'),
          atomic(sequence(increment('wins', 1), emit('scored', 8), emit('scored', 5))),
        ),
        when(event('stages'), sequence(emit('scored', 4), emit('scored', 7))),
        when(at(seconds(1)), emit('scored', 2)),
        when(at(seconds(1)), emit('scored', 3)),
      ),
    ),
    { processors: [a, b] },
  ).create({ onEmit: (o) => trace.push('output ' + o.value) })
  return { run, trace, totals: () => [run.processor(a).total(), run.processor(b).total()] }
}

test('pure projections see the complete clock batch and publish after every partition commits', () => {
  const { run, trace, totals } = start()
  run.advanceTo(1)
  assert.deepEqual(totals(), [5, 5])
  assert.deepEqual(trace, [
    'commit A 1000000 5',
    'commit B 1000000 5',
    'publish A',
    'publish B',
    'output 2',
    'output 3',
  ])
  trace.length = 0
  run.advanceTo(2)
  assert.deepEqual(trace, ['commit A 2000000 5', 'commit B 2000000 5', 'publish A', 'publish B'])
})
test('a rejected atomic projection rolls back ECS writes and other candidates, a sequence keeps its accepted prefix', () => {
  const { run, trace, totals } = start()
  assert.throws(() => run.send('twice'), /score.limit/)
  assert.deepEqual(trace, [])
  assert.equal(run.read(ref('Player', 'wins')), 0)
  assert.deepEqual(totals(), [0, 0])
  assert.throws(() => run.send('stages'), /score.limit/)
  assert.deepEqual(totals(), [4, 4])
  assert.deepEqual(trace, ['commit A 0 4', 'commit B 0 4', 'publish A', 'publish B', 'output 4'])
})
test('a failed subscriber never rolls back a projection or delivers the batch twice', () => {
  const { run, trace, totals } = start()
  const result = run.trySend('award')
  assert.ok(!result.ok)
  assert.equal(result.error.context.committed, true)
  assert.deepEqual(totals(), [9, 9])
  assert.equal(run.read(ref('Player', 'wins')), 1)
  assert.deepEqual(trace, [
    'commit A 0 9',
    'commit B 0 9',
    'publish A',
    'publish B',
    'output 5',
    'output 4',
  ])
})
