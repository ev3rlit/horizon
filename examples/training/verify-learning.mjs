// Run one real update and reload each checkpoint in separate Python processes.
// No networking beyond the loopback gRPC endpoint. Use a fresh output directory.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { serve } from './server.mjs'
import { replayEvaluation } from './replay.mjs'

const {
  values: { out },
} = parseArgs({ options: { out: { type: 'string' } } })
if (!out) throw Error('Pass --out with a fresh directory')
await mkdir(dirname(out), { recursive: true })
await mkdir(out)
const exec = promisify(execFile)
const python = process.env.H6_PYTHON ?? 'python3'
const load = async (name) => JSON.parse(await readFile(join(out, name + '.json'), 'utf8'))
const key = ({ session, request, slot }) => JSON.stringify([session, request, slot])

async function run(script, options, args) {
  const committed = new Map()
  const server = await serve({
    ...options,
    workers: 2,
    trace(record) {
      if (record.frame.reason === 'initial') return
      const id = key(record)
      assert.ok(!committed.has(id), id)
      committed.set(id, record.frame)
    },
  })
  try {
    await exec(
      python,
      [
        '-B',
        fileURLToPath(new URL('./python/' + script + '.py', import.meta.url)),
        server.address,
        '--out',
        out,
        ...args,
      ],
      { timeout: 180000 },
    )
  } finally {
    await server.close()
  }
  const {
    free,
    worlds,
    queued,
    borrowed,
    workers,
    subscriptions,
    traceErrors,
    discarded,
    transitions,
    steps,
    resets,
  } = server.inspect()
  assert.deepEqual(
    [free, worlds, queued, borrowed, workers, subscriptions, traceErrors, discarded],
    [options.capacity, 0, 0, 0, 0, 0, 0, 0],
  )
  assert.equal(transitions, committed.size)
  return { committed, steps, resets }
}

const training = await run('train', { limit: 120, capacity: 4 }, [
  '--worlds',
  '4',
  '--updates',
  '1',
  '--seed',
  '71',
])
const train = await load('train'),
  before = await load('before'),
  after = await load('after')
assert.deepEqual(
  [training.committed.size, training.steps, train.transitions, train.substitutions],
  [64, 16, 64, 0],
)
assert.ok(train.maxActionWeightChange > 0 && Number.isFinite(train.maxActionWeightChange))
assert.notEqual(train.before, train.after)
assert.equal(before.sha256, train.before)
assert.equal(after.sha256, train.after)
assert.ok(after.count > before.count)
assert.notDeepEqual(after.mean, before.mean)

async function evaluate(name, width, limit, seeds, drop = 0) {
  const options = { capacity: 64, limit, drop }
  const { committed, steps, resets } = await run('evaluate', options, [
    '--batch',
    String(width),
    '--seeds',
    ...seeds.map(String),
  ])
  const report = await load('evaluation')
  const { trace } = replayEvaluation(report, limit)
  assert.deepEqual(
    [report.matches, report.transitions, report.stepCalls, report.resetCalls, report.substitutions],
    [12 * seeds.length, trace.length, steps, resets, 0],
  )
  assert.equal(report.queryCalls > 0, drop !== 0)
  assert.deepEqual(
    [report.before, report.after, report.history],
    [train.before, train.after, train.before],
  )
  const hash = createHash('sha256')
  for (const row of trace) {
    const id = key(row)
    const actual = committed.get(id)
    assert.ok(actual, id)
    // The live pool and serial verifier own different worlds and generations.
    const token = {
      ...actual.token,
      world: row.frame.token.world,
      generation: row.frame.token.generation,
    }
    assert.deepEqual({ ...actual, token }, row.frame, id)
    committed.delete(id)
    hash.update(JSON.stringify(row.frame))
  }
  assert.equal(committed.size, 0)
  if (name !== 'evaluation') await rename(join(out, 'evaluation.json'), join(out, name + '.json'))
  const { games, ...summary } = report
  return { ...summary, limit, framesSha256: hash.digest('hex') }
}

const seeds = [2147483719, 2147483720]
// The final group has only eight matches. Its unused slots must stay idle.
const tail = await evaluate(
  'tail',
  64,
  120,
  Array.from({ length: 6 }, (_, i) => seeds[0] + i),
)
assert.deepEqual([tail.matches, tail.stepCalls, tail.resetCalls, tail.transitions], [72, 20, 2, 720])
const solo = await evaluate('solo', 1, 1200, seeds)
const recovered = await evaluate('recovered', 64, 1200, seeds, 42)
const batch = await evaluate('evaluation', 64, 1200, seeds)
for (const run of [batch, recovered]) {
  assert.equal(run.framesSha256, solo.framesSha256)
  assert.equal(run.transitions, solo.transitions)
  assert.deepEqual(run.scores, solo.scores)
  assert.ok(run.stepCalls < solo.stepCalls)
}
const results = { tail, solo, recovered, batch }
await writeFile(join(out, 'verify.json'), JSON.stringify(results, null, 2) + '\n')
console.log(
  JSON.stringify({
    update: train.maxActionWeightChange,
    transitions: batch.transitions,
    soloCalls: solo.stepCalls,
    batchCalls: batch.stepCalls,
    recovered: recovered.queryCalls,
    framesSha256: batch.framesSha256,
  }),
)
