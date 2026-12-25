import assert from 'node:assert/strict'
import test from 'node:test'
import { stringify } from 'yaml'
import {
  add,
  and,
  above,
  boost,
  cancel,
  changed,
  compileGameResult,
  component,
  deadline,
  derive,
  dispel,
  emit,
  entity,
  event,
  game,
  increment,
  matching,
  onError,
  recover,
  ref,
  related,
  relation,
  seconds,
  set,
  system,
  when,
  type Game,
  type SourcePath,
} from '../packages/engine/src/composition'
import { reviewer } from '../packages/engine/src/review'

function check(
  source: Game,
  path: SourcePath,
  entity: string,
  subject: string,
  access = 'read',
  reason = 'missing',
) {
  const report = compileGameResult(source)
  if (report.ok) assert.fail('Expected a bad reference at ' + JSON.stringify(path))
  const { error } = report
  assert.equal(error.code, 'composition.invalid')
  assert.equal(error.phase, 'compile')
  assert.deepEqual(error.path, path)
  assert.deepEqual(error.context, { entity, subject, access, reason })
  assert.deepEqual(JSON.parse(JSON.stringify(error)), error)
  return error
}

test('Invalid entity, relation and component reads keep the precise token in nested expressions, predicates and clock declarations', () => {
  const local = ref('unknown')
  check(
    game(entity('Door', derive('sum', add(1, local)))),
    ['entities', 0, 'components', 0, 'value', 'right', 'component'],
    'Door',
    'Door.unknown',
  )
  const broken = game(
    entity('Door', when(and(above(4, 3), above(related('owner', 'stock'), 1)), emit('empty'))),
  )
  check(
    broken,
    ['entities', 0, 'rules', 0, 'trigger', 'conditions', 1, 'left', 'relation'],
    'Door',
    'Door.owner',
  )
  const alarm = game(entity('Light', when(deadline(ref('Lost', 'time')), emit('ring'))))
  check(alarm, ['entities', 0, 'rules', 0, 'trigger', 'tick', 'entity'], 'Light', 'Lost')
  const watches = game(
    entity('Door', relation('owner', 'House'), when(changed(related('owner', 'level')), emit('seen'))),
    entity('House'),
  )
  check(watches, ['entities', 0, 'rules', 0, 'trigger', 'source', 'component'], 'Door', 'House.level')
})

test('All writes including cancellation and recovery branches identify the actual field and failing ECS row', () => {
  const slot = related('store', 'balance')
  for (const effect of [
    set(slot, 1),
    increment(slot, -1),
    boost(slot, 2, seconds(1)),
    cancel(slot, 'loan'),
    dispel(slot, 'loan'),
  ]) {
    const input = game(
      entity('One', component('active', 1), relation('store', 'A')),
      entity('Two', component('active', 1), relation('store', 'B')),
      entity('A', component('balance', 1)),
      entity('B', derive('balance', 1)),
      system(
        'Apply',
        matching('active'),
        when(event('charge'), recover(emit('begin'), onError('declined', effect))),
      ),
    )
    check(
      input,
      ['systems', 0, 'rules', 0, 'effects', 0, 'handlers', 0, 'effects', 0, 'target', 'component'],
      'Two',
      'B.balance',
      'write',
      'readOnly',
    )
  }
  const bad = game(entity('Cabin', when(event('heat'), increment(ref('Missing', 'fuel'), 1))))
  check(bad, ['entities', 0, 'rules', 0, 'effects', 0, 'target', 'entity'], 'Cabin', 'Missing', 'write')
})

for (const format of ['yaml', 'json'] as const)
  test(
    format +
      ' · the original source token is selected even behind a nested rule, Unicode label and CRLF',
    () => {
      const data = game(
        entity('Boat', when(event('order', '📦 보급'), emit('load', add(10, ref('Store', 'packing'))))),
      )
      const text = (format === 'json' ? JSON.stringify(data, null, 2) : stringify(data)).replaceAll(
        '\n',
        '\r\n',
      )
      const checked = reviewer().validate({ name: 'route.' + format, format, text })
      if (checked.ok) assert.fail('Expected a missing store')
      const location = checked.locations[0]
      assert.equal(text.slice(location.start.offset, location.end.offset).replaceAll('"', ''), 'Store')
      assert.equal(location.match, 'exact')
    },
  )
