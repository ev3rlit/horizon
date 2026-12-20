import { declarations, printExample } from './authoring.mjs'

// The credit and debit handlers run as one edit. The receipt has a one-second delay.
export async function authorStockroom(run) {
  const { pipe, template, initial } = declarations(run)
  const unitType = await pipe(['create', 'numeric', '--stdin'], { type: 'integer', min: 0, max: 10 })
  const units = await pipe(['create', 'component', 'Units', '--type', '-'], unitType)
  const amount = await run([
    'create',
    'event-field',
    'amount',
    '--type',
    'integer',
    '--min',
    '1',
    '--max',
    '10',
  ])
  const payload = await run(['create', 'formula', 'payload', 'amount'])
  const negative = await run(['create', 'formula', 'literal', '--value', '-1'])
  const subtract = await run(['compose', 'formula', 'multiply', '--stdin', '--with', 'amount.json'], {
    '-': negative,
    'amount.json': payload,
  })
  const increment = (value) =>
    pipe(['create', 'effect', 'increment', 'Units', '--expression', '-'], value)
  const emit = (name) => pipe(['create', 'effect', 'emit', name, '--expression', '-'], payload)
  async function handler(event, action) {
    const trigger = await pipe(
      ['create', 'trigger', 'event', event, '--target', 'required', '--fields', '-'],
      amount,
    )
    return run(['create', 'rule', '--stdin', '--effects', 'action.json'], {
      '-': trigger,
      'action.json': action,
    })
  }
  const sequence = await pipe(
    ['compose', 'effect', 'sequence', '--stdin'],
    [
      await increment(subtract),
      await emit('Debited'),
      await run(['create', 'effect', 'wait', '1s']),
      await emit('Received'),
    ],
  )
  const debit = await handler('debit', sequence)
  const credit = await handler('credit', await increment(payload))
  const bin = async (id, quantity) =>
    template(id, units, await initial('Units', quantity), debit, credit)
  return pipe(['create', 'game', '--stdin'], [await bin('A', 6), await bin('B', 9)])
}

if (import.meta.main) await printExample(authorStockroom)
