import assert from 'node:assert/strict'
import test from 'node:test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { stringify } from 'yaml'
import {
  add,
  compileGame,
  component,
  detail,
  emit,
  entity,
  event,
  game,
  local,
  onError,
  reason,
  recover,
  ref,
  reject,
  reported,
  rule,
  when,
  withValue,
} from '../../../src/engine/composition/index.js'
import { project } from './sessions.js'
import { fragment } from './fragments.js'

const code = 'desk.closed'
const count = ref('Desk', 'stock')
const refusal = reject(reason(code, detail('available', count)))
const quote = local('quote')
const desk = game(
  entity(
    'Desk',
    component('stock', 5),
    rule(
      'report',
      when(
        event('order'),
        recover(
          refusal,
          onError(
            code,
            emit('remaining', reported('available')),
            emit('requested', reported('size', 1)),
          ),
        ),
      ),
    ),
    rule(
      'price',
      when(
        event('ask'),
        withValue(
          quote,
          count,
          emit('original', quote),
          withValue(quote, add(quote, 2), emit('marked', quote)),
        ),
      ),
    ),
  ),
)
const rows = compileGame(desk).graph.rules

test('rule explanations preserve detail-only reads and optional and required handler paths', async () => {
  const [report] = rows
  assert.deepEqual(report.detailReads, ['Desk.stock'])
  assert.deepEqual(
    report.reported?.map((x) => x.optional),
    [false, true],
  )
  const value = await fragment(['explain', 'rule', report.id, '--stdin'], { '-': desk })
  assert.deepEqual(value, report)
})

test('same-name captures have distinct declarations and each use belongs to just one scope', async () => {
  const price = rows[1]
  assert.deepEqual(
    price.bindings?.map((x) => [x.id, x.uses.length]),
    [
      ['quote', 2],
      ['quote', 1],
    ],
  )
  const value = await fragment(['explain', 'rule', price.id, '--stdin'], { '-': desk })
  assert.deepEqual(value, price)
})

test('the CLI also preserves the bound paths in a saved session without running the rules', async (t) => {
  const { dir, call, session, content } = await project(t)
  await writeFile(join(dir, 'desk.yaml'), stringify(desk))
  const opened = call(['create', 'session', 'summit', '-f', 'desk.yaml', '--tick', '0']).value
  const before = await content()
  for (const row of rows) {
    const { session: ref, ...actual } = call(['explain', 'rule', row.id, ...session]).value
    assert.equal(ref.revision, opened.revision)
    assert.deepEqual(actual, row)
  }
  assert.equal(await content(), before)
})
