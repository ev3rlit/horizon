import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  collection as c,
  compile,
  execute,
  field,
  fields,
  inputs,
  type Operation,
} from 'everlight-engine/operation'
import { rows } from 'everlight-engine/composition'
import { hulls, watches } from './content'
import { threatByLane } from './game'

const schemas = {
  arrivals: z.array(z.object({ at: z.number(), lane: z.string(), hull: z.string() })),
  hulls: z.record(z.string(), z.looseObject({ hp: z.number() })),
}
const { arrivals, hulls: catalog } = inputs(schemas)
const lane = field('lane'),
  hp = field('hp')
const health = rows.lookup(catalog, field('hull'), 'hp') as Operation<number>
const ships = c.map(arrivals, fields({ lane, hp: health }))
const threat = c.sortBy(
  c.groupBy(
    ships,
    { lane },
    {
      enemies: c.count,
      totalHp: (group) => c.sum(group, hp),
      averageHp: (group) => c.avg(group, hp),
      strongestHp: (group) => c.max(group, hp),
    },
  ),
  c.desc('totalHp'),
  c.asc('lane'),
)

test('the harbor threat table is the same when it is declared as an operation', () => {
  const plan = compile(threat, { inputs: schemas })
  if (!plan.ok) assert.fail(JSON.stringify(plan.error))
  const formations = watches.map(({ entries }) =>
    entries.map(({ lane, unit, at }) => ({ lane, hull: unit, at })),
  )
  for (const formation of [...formations, []])
    assert.deepEqual(execute(plan.value, { inputs: { arrivals: formation, hulls } }), {
      ok: true,
      value: threatByLane(formation),
    })
})
