import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  collection as c,
  compile,
  execute,
  field,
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
const ships = c.project(arrivals, { lane, hp: health })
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

test('seed 73: each change to a formation agrees with the harbor and a fresh operation', () => {
  const plan = compile(threat, { inputs: schemas })
  if (!plan.ok) assert.fail(JSON.stringify(plan.error))
  const entries = watches.flatMap(({ entries }) =>
    entries.map(({ lane, unit, at }) => ({ lane, hull: unit, at })),
  )
  const formation = entries.slice(0, 8).map((ship, id) => ({ ...ship, id }))
  const source = rows.track(formation)
  const opened = plan.value.open({ inputs: { arrivals: source, hulls } })
  if (!opened.ok) assert.fail(JSON.stringify(opened.error))
  const live = opened.value
  let seed = 73
  const pick = (length: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * length)
  }
  for (let i = 0; i < 150; i++) {
    const id = pick(formation.length)
    const patch = entries[pick(entries.length)]
    source.commit([{ id, patch }])
    formation[id] = { id, ...patch }
    const expected = threatByLane(formation)
    assert.deepEqual(live.read(), expected)
    assert.deepEqual(execute(plan.value, { inputs: { arrivals: formation, hulls } }), {
      ok: true,
      value: expected,
    })
  }
  live.dispose()
  source.dispose()
})
