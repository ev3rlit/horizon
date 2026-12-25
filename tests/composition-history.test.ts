import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  component,
  defineFeature,
  entity,
  event,
  expandGameWithHistory,
  expansionHistorySchema,
  game,
  library,
  matching,
  override,
  set,
  system,
  when,
} from '../packages/engine/src/composition'

test('A replaced system and an entity keep independent histories, offsets and detached projections', () => {
  let runs = 0
  const fleet = defineFeature(
    z.strictObject({ name: z.string(), units: z.array(z.string()) }),
    ({ name, units }) => {
      runs++
      return [
        game(units.map((id) => entity(id, component('speed', 0)))),
        system(name, matching('speed'), when(event('go'), set('speed', 1))),
      ]
    },
    {
      sourcePath: ([, index], part, options) => {
        assert.ok(Object.isFrozen(options))
        assert.ok(Object.isFrozen((options as { units: string[] }).units))
        return part === 0 ? ['units', index] : ['name']
      },
    },
  )
  const faster = defineFeature(
    z.strictObject({ by: z.number() }),
    ({ by }) => [
      override(system('Throttle', matching('speed'), when(event('go'), set('speed', by)))),
      override(entity('South', component('speed', by))),
    ],
    { sourcePath: () => ['by'] },
  )
  const features = library({ fleet, faster })
  const options = { name: 'Throttle', units: ['North', 'South'] }
  const doc = {
    version: 1,
    compose: [features.use('fleet', options), features.use('faster', { by: 2 })],
  }
  const { ir, history, sourceOf } = expandGameWithHistory(features, doc)
  assert.deepEqual(
    history.steps.map(({ group, index, change }) => [group, index, change]),
    [
      ['entities', 0, { kind: 'add' }],
      ['entities', 1, { kind: 'add' }],
      ['systems', 0, { kind: 'add' }],
      ['systems', 0, { kind: 'replace', previous: 2 }],
      ['entities', 1, { kind: 'replace', previous: 1 }],
    ],
  )
  assert.deepEqual(expansionHistorySchema.parse(JSON.parse(JSON.stringify(history))), history)
  options.units.reverse()
  assert.equal(ir.entities[1].id, 'South')
  assert.ok(Object.isFrozen(history.steps[1].origin))
  assert.deepEqual(sourceOf(['systems', 0, 'rules', 0]), {
    step: 3,
    origin: ['compose', 1, 'options', 'by'],
  })
  assert.deepEqual(sourceOf(['systems', 0], 2)?.origin, ['compose', 0, 'options', 'name'])
  assert.deepEqual(sourceOf(['entities', 1], 1)?.origin, ['compose', 0, 'options', 'units', 1])
  assert.deepEqual(sourceOf(['entities', 0])?.origin, ['compose', 0, 'options', 'units', 0])
  assert.equal(sourceOf(['entities', 1], 2), undefined)
  assert.equal(sourceOf(['systems', 1]), undefined)
  assert.equal(sourceOf(['types', 'speed']), undefined)
  assert.equal(runs, 1)
})

test('A failed projection retains the assembly origin and cannot execute an accessor', () => {
  let calls = 0
  const probe = defineFeature(z.strictObject({}), () => entity('Lens'), {
    sourcePath: () =>
      Object.defineProperty([0], 0, {
        get() {
          calls++
          throw Error('getter')
        },
      }),
  })
  const { sourceOf } = expandGameWithHistory(library({ probe }), {
    version: 1,
    compose: [{ use: 'probe', options: {} }],
  })
  const projected = sourceOf(['entities', 0, 'id'])
  assert.equal(projected?.projectionError?.code, 'source.invalidProjection')
  assert.deepEqual(projected?.origin, ['compose', 0, 'options'])
  assert.equal(calls, 0)
})
