// Untimed differential checks against the preserved implementations.
// The only inputs are ordinary field declarations and short numeric events.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { retained } from './campaign.mjs'

const dist = resolve(import.meta.dirname, '../../../../dist')
assert(!existsSync(join(dist, 'multicore-04/active.lock')), 'Run outside a timing session')
const p0 = join(dist, 'multicore-03/baseline')
const live = join(dist, 'multicore-04', retained)
const load = (root, file) => import(pathToFileURL(join(root, file)))

async function fields() {
  const file = 'packages/rendering/src/features/field/node.ts'
  const original = await load(join(p0, 'source'), file)
  const candidate = await load(live, file)
  const cases = [
    undefined,
    null,
    true,
    false,
    0,
    -0,
    '',
    'null',
    ',"[]',
    [0, null, '한글'],
    { pair: [{ x: 1, y: 2 }], unit: 'm' },
    { unit: 'm', pair: [{ y: 2, x: 1 }] },
    { unit: 'm', pair: [{ y: 1, x: 2 }] },
  ]
  const compile = ({ fieldNode, lowerField, toField }, left, right, place) => {
    const a = fieldNode('sample', 1, [], structuredClone(left))
    const b = fieldNode('sample', 1, [], structuredClone(right))
    const shifted = fieldNode(place, 1, [a, toField([2, -1, 3])])
    const body = fieldNode('combine', 1, [a, b, shifted, a, shifted])
    return { body, program: lowerField(body) }
  }
  let count = 0
  for (const left of cases)
    for (const right of cases)
      for (const place of ['shift', 'drape']) {
        assert.deepEqual(compile(candidate, left, right, place), compile(original, left, right, place))
        count++
      }
  return count
}

async function scalars() {
  const file = 'core/composition/index.js'
  const original = await load(p0, file)
  const candidate = await load(live, file)
  const {
    entity,
    component,
    game,
    system,
    matching,
    when,
    event,
    payload,
    add,
    ref,
    derive,
    multiply,
    divide,
    set,
    increment,
  } = original
  const effects = [
    set('level', payload()),
    increment('level', payload()),
    set('level', add(ref('Tank0', 'level'), payload())),
    set('level', divide(12, payload())),
  ]
  const twice = derive('twice', multiply(2, ref('level')))
  const reciprocal = derive('period', divide(12, ref('level')))
  const graphs = [
    [],
    [twice],
    [reciprocal],
    [twice, reciprocal],
    [twice, derive('final', add(1, ref('twice')))],
  ]
  const inputs = [0, 1, -2, 3, 0, -0, 10, -10, 0.5, -0.5, Number.MAX_VALUE, Number.MAX_VALUE, 2, 0, 1]
  let sequences = 0,
    steps = 0,
    rejected = 0,
    observed = 0
  for (const effect of effects)
    for (const columns of graphs)
      for (const clamped of [false, true])
        for (const readAgain of [false, true]) {
          const source = game(
            [1, 2, 3].map((n, i) =>
              entity(
                'Tank' + i,
                clamped ? component('level', n, { min: -8, max: 8 }) : component('level', n),
                component('seen', 0),
                ...columns,
              ),
            ),
            system('Receive', matching('level'), when(event('adjust'), effect)),
            ...(readAgain
              ? [
                  system(
                    'Read',
                    matching('seen'),
                    when(event('adjust'), set('seen', ref(columns.length ? columns[0].id : 'level'))),
                  ),
                ]
              : []),
          )
          const open = (api) => {
            const sim = api.compileGame(structuredClone(source)).create()
            const notifications = []
            let stop
            return {
              step(i) {
                if (i === 3)
                  stop = sim.subscribe(ref('Tank1', 'level'), (...args) => notifications.push(args))
                if (i === 8) stop()
                const report = sim.trySend('adjust', inputs[i], i % 3 === 0 ? 'Tank1' : undefined)
                return {
                  report,
                  notifications: notifications.splice(0),
                  inspected: sim.inspect(),
                  saved: sim.snapshot(),
                }
              },
              close: () => sim.dispose(),
            }
          }
          const reference = open(original)
          const current = open(candidate)
          try {
            for (const i of inputs.keys()) {
              const expected = reference.step(i)
              assert.deepEqual(current.step(i), expected, 'sequence ' + sequences + ' event ' + i)
              rejected += Number(!expected.report.ok)
              observed += expected.notifications.length
              steps++
            }
            sequences++
          } finally {
            current.close()
            reference.close()
          }
        }
  assert(rejected > 0 && observed > 0)
  return { sequences, steps, rejected, observed }
}
console.log({ stage: retained, fields: await fields(), ...(await scalars()) })
