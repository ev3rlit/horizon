import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import {
  component,
  compileGame,
  compileGameResult,
  count,
  emit,
  entity,
  event,
  game,
  increment,
  ref,
  relation,
  relationType,
  rule,
  when,
} from '../../../src/engine/composition/index.js'
import { opening } from './model-session.js'

const Contains = relationType('Contains', [], [])
const Energy = component('Energy', {
  type: 'struct',
  fields: { current: { type: 'integer', min: 0, default: 5 } },
})
const current = ref('Energy', ['current'])
const act = event('take')
const spend = increment(current, -1)
const signal = emit('Items', count(Contains))
const access = { reads: [current], writes: [current], emits: ['Items'], relations: ['Contains'] }
const stage = (body: ReturnType<typeof when>) =>
  game(Contains, entity('Bag', Energy, relation(Contains, 'Sword'), body), entity('Sword'))
const named = ['create', 'rule', 'Spend', '-f', 'take.json', '--effects', 'steps.json', '--access', '-']

test('a rule declares its access before linking and exports the same reusable local contract', async (t) => {
  const { dir, run } = await opening(t)
  const save = (name: string, x: unknown) => writeFile(join(dir, name + '.json'), JSON.stringify(x))
  await save('take', act)
  await save('steps', spend)
  const first = (await run(named, 0, access)).value
  assert.deepEqual(first, rule('Spend', when(act, spend), access))
  await save('first', first)
  const full = (await run(['compose', 'rule', '-f', 'first.json', '--with', '-'], 0, signal)).value
  assert.deepEqual(full, rule('Spend', when(act, spend, signal), access))
  const source = stage(full)
  const plan = compileGame(source)
  await save('game', source)
  const target = ['rule', 'Bag#Spend', '-f', 'game.json']
  const got = (await run(['export', ...target, '--emit', 'access'])).value
  assert.deepEqual(got, access)
  const actual = (await run(['explain', ...target])).value
  assert.deepEqual(actual.access, access)
  assert.deepEqual(actual.reads, ['Bag.Energy.current'])
  assert.deepEqual(actual.writes, plan.graph.rules[0].writes)
  assert.deepEqual(actual.emits, ['Items'])
  assert.deepEqual(actual.relationReads, ['Contains'])
  await save('steps', [spend, signal])
  assert.deepEqual((await run(named, 0, got)).value, full)
  const unnamed = (
    await run(
      named.filter((x) => x !== 'Spend'),
      0,
      got,
    )
  ).value
  assert.deepEqual(unnamed, { ...when(act, spend, signal), access })
  const schema = (await run(['get', 'schema', 'rule-access'])).value
  assert.deepEqual(schema.required, ['reads', 'writes', 'emits'])
  const missing = stage(rule('Spend', when(act, spend)))
  const absent = await run(['export', 'rule', 'Bag#Spend', '--emit', 'access', '--stdin'], 1, missing)
  assert.equal(absent.error.code, 'rule.access.missing')
  for (const key of ['reads', 'writes', 'emits', 'relations'] as const) {
    const reduced = { ...access, [key]: [] }
    const candidate = (await run(named, 0, reduced)).value
    const doc = stage(candidate)
    const failed = compileGameResult(doc)
    assert.ok(!failed.ok)
    const problem = await run(['validate', 'game', '--stdin'], 1, doc)
    assert.equal(problem.error.code, 'rule.access')
    assert.deepEqual(problem.error, failed.error)
    assert.equal(problem.error.context.access, key)
    assert.deepEqual(problem.locations[0].source, ['entities', 0, 'rules', 0, 'access', key])
  }
})
test('invalid access contracts keep the supplied path and refuse two stdin consumers', async (t) => {
  const { dir, run } = await opening(t)
  await writeFile(join(dir, 'take.json'), JSON.stringify(act))
  await writeFile(join(dir, 'steps.json'), JSON.stringify(spend))
  const malformed = { ...access, reads: [{ ...current, path: [''] }] }
  const bad = await run(named, 1, malformed)
  assert.equal(bad.error.code, 'schema.invalid')
  assert.deepEqual(bad.locations[0].source, ['reads', 0, 'path', 0])
  assert.equal(bad.locations[0].file, '-')
  const conflict = await run(
    ['create', 'rule', 'Spend', '--stdin', '--effects', 'missing.json', '--access', '-'],
    1,
  )
  assert.equal(conflict.error.code, 'input.conflict')
})
