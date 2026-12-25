import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  command,
  confirmed,
  flow,
  input,
  layer,
  linkFlow,
  on,
  open,
  replacePart,
  screen,
  start,
  submit,
  type FlowHost,
} from '../packages/engine/src/ui/index.js'
import { EngineFault, type EngineIssue, type Result } from '../packages/engine/src/result.js'

// A library desk. Nothing here knows about reefs, towers or silver.
const lending = flow(
  screen('Loan', { layer: 'desk', params: 'Book', result: 'Loan' }),
  input('BookPicked', 'Book'),
  command('lend', 'Loan'),
  on('InspectBook', 'BookPicked', open('Loan')),
  on('LendBook', confirmed('Loan'), submit('lend')),
)
const manual = flow(
  screen('Manual', { layer: 'help' }),
  input('ManualRequested'),
  on('ReadManual', 'ManualRequested', open('Manual')),
)
const library = flow(
  layer('hall', { order: 0 }),
  layer('desk', { order: 10, hold: true }),
  layer('help', { order: 20, input: 'exclusive', hold: true }),
  screen('Hall', { layer: 'hall' }),
  start('Hall'),
  lending,
  manual,
)
const types = {
  Book: z.strictObject({ book: z.int() }),
  Loan: z.strictObject({ book: z.int(), days: z.int().positive() }),
}
function host(lend: (loan: { book: number; days: number }) => boolean = () => true) {
  const sent: unknown[] = []
  const options: FlowHost = {
    types,
    commands: {
      lend(loan: { book: number; days: number }) {
        sent.push(loan)
        return lend(loan)
      },
    },
  }
  return { sent, options }
}
function value<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
const code = (result: Result<unknown>) => (result.ok ? undefined : result.error.code)
const names = (run: ReturnType<typeof linkFlow>) => run.read().visible.map((e) => e.screen)

test('fragments compose into data, round trip through JSON and never change their sources', () => {
  const saved = JSON.stringify(lending)
  assert.deepEqual(flow(JSON.parse(JSON.stringify(library))), library)
  // A composed result is a part itself, in any grouping.
  assert.deepEqual(flow(flow(lending), manual), flow(lending, flow(manual)))
  assert.equal(JSON.stringify(lending), saved)
  assert.throws(
    () => flow(library, manual),
    (e: EngineFault) => e.data.code === 'ui.flow.duplicate' && e.data.path.join('.') === 'screens.3.id',
  )
  assert.throws(
    () => flow(library, start('Manual')),
    (e: EngineFault) => e.data.code === 'ui.flow.duplicate',
  )
})

test('linking reports the declaration path of missing names and incompatible types', () => {
  const { options } = host()
  const fails = (path: string, code: string, ...parts: Parameters<typeof flow>) =>
    assert.throws(
      () => linkFlow(flow(...parts), options),
      (e: EngineFault) => {
        assert.deepEqual([e.data.code, e.data.path.join('.')], [code, path])
        return e.data.phase === 'compile'
      },
    )
  fails('start', 'ui.flow.reference', lending)
  fails('screens.3.layer', 'ui.flow.reference', library, screen('Map', { layer: 'wall' }))
  fails('layers.3.order', 'ui.flow.order', library, layer('notice', { order: 10 }))
  fails('inputs.2.params', 'ui.flow.reference', library, input('Scanned', 'Barcode'))
  fails('rules.3.on.input', 'ui.flow.reference', library, on('X', 'Nothing', open('Manual')))
  fails('rules.3.effects.0.open', 'ui.flow.reference', library, on('X', 'BookPicked', open('Nothing')))
  // The manual request carries no book, and a loan is not a book.
  fails('rules.3.effects.0.open', 'ui.flow.type', library, on('X', 'ManualRequested', open('Loan')))
  fails('rules.3.effects.0.submit', 'ui.flow.type', library, on('X', 'BookPicked', submit('lend')))
  fails('rules.3.on.confirmed', 'ui.flow.type', library, on('X', confirmed('Manual'), open('Manual')))
  fails('commands.1.id', 'ui.flow.host', library, command('reserve', 'Book'))
})

test('one window per screen: the same input keeps it, another input replaces it with a new instance', () => {
  const run = linkFlow(library, host().options)
  const [first] = value(run.send('BookPicked', { book: 2 }, { focus: 'shelf-2' })).opened
  assert.deepEqual(value(run.send('BookPicked', { book: 2 }, { focus: 'shelf-2' })), {
    opened: [],
    closed: [],
    commands: [],
  })
  assert.equal(run.top().key, first)
  const next = value(run.send('BookPicked', { book: 5 }, { focus: 'shelf-5' }))
  assert.deepEqual(next.closed, [first])
  assert.deepEqual(names(run), ['Hall', 'Loan'])
  assert.deepEqual(run.top().params, { book: 5 })
  assert.ok(run.back())
  assert.equal(run.read().focus, 'shelf-5')
})

test('reopening raises a window within its layer, and never above a higher layer', () => {
  const run = linkFlow(
    flow(
      library,
      layer('notice', { order: 15, input: 'pass' }),
      screen('Map', { layer: 'desk' }),
      screen('Tip', { layer: 'notice' }),
      input('MapRequested'),
      input('Idle'),
      on('ShowMap', 'MapRequested', open('Map')),
      on('ShowTip', 'Idle', open('Tip')),
    ),
    host().options,
  )
  value(run.send('BookPicked', { book: 1 }))
  const { key } = run.top()
  value(run.send('Idle'))
  value(run.send('MapRequested', undefined, { focus: 'wall' }))
  assert.deepEqual(names(run), ['Hall', 'Loan', 'Map', 'Tip'])
  value(run.send('BookPicked', { book: 1 }))
  assert.deepEqual(names(run), ['Hall', 'Map', 'Loan', 'Tip'])
  // A passive notice never blocks the window below, which is still the same.
  assert.deepEqual(value(run.confirm(key, { book: 1, days: 1 })).commands.length, 1)
})

test('an exclusive window blocks input and confirmation below it, back reveals one window at a time', () => {
  const { sent, options } = host()
  const run = linkFlow(library, options)
  assert.ok(!run.back() && !run.read().held)
  value(run.send('BookPicked', { book: 2 }, { focus: 'shelf-2' }))
  const loan = run.top().key
  value(run.send('ManualRequested', undefined, { focus: 'help' }))
  assert.deepEqual(names(run), ['Hall', 'Loan', 'Manual'])
  assert.equal(code(run.confirm(loan, { book: 2, days: 7 })), 'ui.flow.blocked')
  assert.equal(code(run.send('BookPicked', { book: 5 })), 'ui.flow.blocked')
  // The window that owns input may still raise one.
  assert.ok(run.send('ManualRequested', undefined, { from: run.top().key }).ok)
  assert.ok(run.read().held && run.back())
  assert.deepEqual([run.top().key, run.read().focus, run.read().held], [loan, 'help', true])
  assert.ok(run.back())
  assert.deepEqual([names(run), run.read().focus, run.read().held], [['Hall'], 'shelf-2', false])
  assert.deepEqual(sent, [])
})

test('a result is checked, consumed once and never reaches a later window', () => {
  const { sent, options } = host()
  const run = linkFlow(library, options)
  value(run.send('BookPicked', { book: 2 }))
  const { key } = run.top()
  assert.equal(code(run.confirm(key, { book: 2, days: 0 })), 'ui.flow.payload')
  assert.equal(run.top().key, key)
  assert.deepEqual(value(run.confirm(key, { book: 2, days: 7 })), {
    opened: [],
    closed: [key],
    commands: [{ id: 'lend', accepted: true }],
  })
  assert.equal(code(run.confirm(key, { book: 2, days: 7 })), 'ui.flow.stale')
  value(run.send('BookPicked', { book: 2 }))
  assert.equal(code(run.confirm(key, { book: 2, days: 7 })), 'ui.flow.stale')
  assert.equal(sent.length, 1)
  assert.equal(code(run.send('BookPicked', { book: 'two' })), 'ui.flow.payload')
  assert.equal(code(run.send('Unknown')), 'ui.flow.input')
  run.reset()
  assert.deepEqual(names(run), ['Hall'])
})

test('a command can refuse, throw or answer reentrantly without being repeated', () => {
  const again: unknown[] = []
  const { sent, options } = host((loan) => {
    again.push(code(run.confirm(1, loan)), code(run.confirm(key, loan)))
    if (loan.days === 1) return false
    throw Error('printer')
  })
  const run = linkFlow(library, options)
  value(run.send('BookPicked', { book: 2 }))
  let { key } = run.top()
  assert.deepEqual(value(run.confirm(key, { book: 2, days: 1 })).commands, [
    { id: 'lend', accepted: false },
  ])
  value(run.send('BookPicked', { book: 2 }))
  key = run.top().key
  const [lost] = value(run.confirm(key, { book: 2, days: 2 })).commands
  assert.deepEqual([lost.accepted, lost.error?.message], [false, 'printer'])
  assert.deepEqual(names(run), ['Hall'])
  assert.equal(sent.length, 2)
  assert.ok(again.every((c) => c === 'ui.flow.stale'))
})

test('a display failure is reported after the commit. Redrawing sends nothing', () => {
  const { sent, options } = host()
  const problems: EngineIssue[] = []
  const run = linkFlow(library, { ...options, onError: (problem) => problems.push(problem) })
  value(run.send('BookPicked', { book: 2 }))
  let broken = true
  const drawn: string[][] = []
  const off = run.subscribe(() => {
    if (broken) throw Error('no canvas')
    drawn.push(names(run))
  })
  const step = value(run.confirm(run.top().key, { book: 2, days: 7 }))
  assert.deepEqual(
    problems.map((p) => [p.code, p.context, p.cause?.message]),
    [['ui.flow.display', { committed: true }, 'no canvas']],
  )
  assert.deepEqual([step.commands, sent.length], [[{ id: 'lend', accepted: true }], 1])
  broken = false
  run.refresh()
  assert.deepEqual([drawn, sent.length], [[['Hall']], 1])
  off()
  run.refresh()
  assert.equal(drawn.length, 1)
  const strict = linkFlow(library, options)
  strict.subscribe(() => {
    throw Error('no canvas')
  })
  assert.throws(
    () => strict.send('ManualRequested'),
    (e: EngineFault) => e.data.code === 'ui.flow.display',
  )
  assert.equal(strict.top().screen, 'Manual')
})

test('replacing one rule derives a reading room that cannot lend. Both run side by side', () => {
  const reading = replacePart(
    replacePart(
      replacePart(library, 'rules', 'InspectBook', {
        screens: [{ id: 'Card', layer: 'desk', params: 'Book' }],
        ...on('InspectBook', 'BookPicked', open('Card')),
      }),
      'rules',
      'LendBook',
    ),
    'commands',
    'lend',
  )
  const { sent, options } = host()
  const a = linkFlow(library, options),
    b = linkFlow(reading, { types })
  for (const run of [a, b]) value(run.send('BookPicked', { book: 3 }))
  assert.deepEqual([names(a).at(-1), names(b).at(-1)], ['Loan', 'Card'])
  assert.equal(code(b.confirm(b.top().key, { book: 3, days: 7 })), 'ui.flow.payload')
  assert.ok(a.confirm(a.top().key, { book: 3, days: 7 }).ok)
  assert.deepEqual([sent.length, reading.commands, library.commands?.length], [1, [], 1])
  assert.throws(
    () => replacePart(library, 'rules', 'Missing'),
    (e: EngineFault) => e.data.code === 'ui.flow.reference',
  )
})
