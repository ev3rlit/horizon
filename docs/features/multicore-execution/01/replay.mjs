import {
  component,
  cue,
  derive,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  payload,
  ref,
  seconds,
  system,
  when,
} from 'everlight-engine/composition'
import { compileTrials, trial, trials } from 'everlight-engine/trials'
import { nodeTrialPool } from 'everlight-engine/trials/node'
import { check, equal, now, us, pairOrder, compare, stats } from './common.mjs'

function take(r) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
export async function study(opts, record) {
  const n = 1025
  const meters = game(
    Array.from({ length: n }, (_, i) =>
      entity('Meter' + i, component('reading', i), derive('double', multiply(2, ref('reading')))),
    ),
    system('Receive', matching('reading'), when(event('sample'), increment('reading', payload()))),
  )
  const pool = nodeTrialPool(4)
  try {
    for (const ops of [1, 8, 32, 128]) {
      const stream = trial('Line', {
        through: 2,
        inputs: Array.from({ length: ops }, (_, i) => cue(seconds(i / 64), 'sample', 1)),
      })
      const plan = compileTrials(
        trials(meters, ref('Meter1024', 'double'), ref('Meter0', 'reading'), stream),
      )
      const reference = take(plan.run())
      check(
        take(reference[0].result).values['Meter1024.double'].at(-1) === 2 * (1024 + ops),
        'replay formula',
      )
      const rows = []
      let checked = 0
      for (let i = 0; i < opts.pairs; i++) {
        const row = {}
        for (const side of pairOrder(i)) {
          const mode = side === 'a' ? 'serial' : 'parallel'
          const warm = opts.smoke ? 1 : 50,
            samples = opts.smoke ? 2 : 500
          const elapsed = []
          for (let j = 0; j < warm + samples; j++) {
            const start = now()
            const r = take(await plan.schedule({ pool, mode }))
            const time = us(now() - start)
            if (j >= warm) elapsed.push(time)
            check(r.schedule.selected === mode, 'replay schedule')
            if (mode === 'parallel') check(r.schedule.jobs.at(-1).rows.end === n, 'lost last row')
            equal(r.report, reference, 'trial')
            checked++
          }
          row[side] = { elapsed, stats: stats(elapsed) }
        }
        rows.push(row)
      }
      const threads = pool.inspect().map((l) => l.threadId)
      check(new Set(threads).size === 4, 'worker count')
      const auto = take(plan.select({ pool })).reason
      await record({
        test: 'replay',
        n,
        ops,
        variant: 'trials',
        count: 4,
        checked,
        threads,
        auto,
        ...compare(rows),
      })
    }
  } finally {
    await pool.close()
    check(pool.inspect().length === 0, 'trial pool leak')
  }
}
