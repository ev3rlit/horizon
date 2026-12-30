// Selection and results only. These runs never enter the timing matrix.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { equal, take, check, digest } from './common.mjs'
const root = resolve(import.meta.dirname, '../../../..')
const stage = process.argv[2]
if (!['A', 'B1', 'B2', 'B3'].includes(stage)) throw Error('Specify a frozen build')
async function replay(dir) {
  const load = (file) => import(pathToFileURL(join(dir, 'core', file + '.js')))
  const {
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
  } = await load('composition/index')
  const { trials, trial, compileTrials } = await load('trials/index')
  const { nodeTrialPool } = await load('trials/node')
  const pool = nodeTrialPool(4)
  const meters = game(
    Array.from({ length: 1025 }, (_, i) =>
      entity('Meter' + i, component('reading', i), derive('double', multiply(2, ref('reading')))),
    ),
    system('Receive', matching('reading'), when(event('sample'), increment('reading', payload()))),
  )
  const rows = []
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
      equal(2 * (1024 + ops), take(reference[0].result).values['Meter1024.double'].at(-1), 'last row')
      const selected = take(plan.select({ pool }))
      const modes = []
      for (const mode of ['serial', 'parallel', 'auto']) {
        const prediction = take(plan.select({ pool, mode }))
        const r = take(await plan.schedule({ pool, mode }))
        equal(reference, r.report, 'trial ' + mode)
        equal(prediction, r.schedule, 'selection')
        if (mode === 'parallel') equal(1025, r.schedule.jobs.at(-1).rows.end, 'row range')
        modes.push(r.schedule)
      }
      rows.push({ ops, selected, modes, reference })
    }
    check(new Set(pool.inspect().map((j) => j.threadId)).size === 4, 'threads')
  } finally {
    await pool.close()
  }
  equal(0, pool.inspect().length, 'trial close')
  return rows
}
const original = await replay(join(root, 'dist/multicore-03/baseline'))
const current = await replay(join(root, 'dist/multicore-04', stage))
equal(original, current, 'P0 trials')
const summaries = await Promise.all(
  current.map(async ({ reference, ...rest }) => ({ ...rest, report: await digest(reference) })),
)
const directory = join(import.meta.dirname, 'data', stage)
mkdirSync(directory, { recursive: true })
const content =
  JSON.stringify({ stage, originalMatches: true, remaining: 0, rows: summaries }, null, 2) + '\n'
const path = join(directory, 'trials.json')
try {
  writeFileSync(path, content, { flag: 'wx' })
} catch (e) {
  if (e.code !== 'EEXIST' || readFileSync(path, 'utf8') !== content) throw e
}
console.log(summaries.map((r) => [r.ops, r.selected.selected, r.selected.reason]))
