// Structural edit costs against a built core, including an older checkout.
// Each population gets its own V8 process. The game mixes a shared system,
// a timer, a derived value and a condition; new rows only affect themselves.
//   npm run bench:entities            100 / 1,000 / 10,000 / 100,000
//   node tests/entity-rows-bench.mjs --sizes 100,1000
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { arch, cpus, loadavg, platform, release, totalmem } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  above,
  add,
  attach,
  compileGame,
  component,
  connect,
  derive,
  despawn,
  detach,
  disconnect,
  dynamic,
  emit,
  entity,
  event,
  every,
  game,
  increment,
  matching,
  ref,
  relation,
  seconds,
  spawn,
  system,
  when,
} from 'everlight-engine/composition'

const sizes = [100, 1000, 10_000, 100_000]
const budgetMs = Number(process.env.BENCH_BUDGET_MS ?? 3000)
const rover = (id) =>
  entity(
    id,
    component('position', 0),
    component('speed', 2),
    derive('ahead', add(ref('position'), ref('speed'))),
  )
const world = (n) =>
  game(
    Array.from({ length: n }, (_, i) => rover('Rover' + i)),
    dynamic(
      system(
        'Motion',
        matching('position', 'speed'),
        when(every(seconds(1)), increment('position', ref('speed'))),
        when(event('push'), increment('position', 1)),
        when(above(ref('position'), 1e6), emit('far')),
      ),
    ),
    dynamic(system('Marked', matching('marked'), when(event('mark'), increment('marked', 1)))),
  )

function stats(samples) {
  const ordered = samples.toSorted((a, b) => a - b)
  const quantile = (p) => +ordered[Math.ceil(p * ordered.length) - 1].toFixed(4)
  return { medianMs: quantile(0.5), p95Ms: quantile(0.95), samples: samples.length }
}
/** An edit and its inverse, both timed, so the population stays constant.
 * Fixed repetitions would take minutes at the largest size. Stop on a time
 * budget, but never report fewer than `least` samples. */
function sample(actions, { most = 200, least = 5, warmups = 2 } = {}) {
  const samples = actions.map(() => [])
  const started = performance.now()
  for (let i = -warmups; i < most; i++) {
    for (const [j, action] of actions.entries()) {
      const start = performance.now()
      action()
      const elapsed = performance.now() - start
      if (i >= 0) samples[j].push(elapsed)
    }
    if (samples[0].length >= least && performance.now() - started > budgetMs) break
  }
  return samples.map(stats)
}
function measure(count) {
  const source = world(count)
  const started = performance.now()
  const plan = compileGame(source)
  const compileMs = +(performance.now() - started).toFixed(3)
  const sim = plan.create()
  const edit = (...parts) => {
    const report = sim.edit(...parts)
    assert.ok(report.ok, JSON.stringify(report.error))
  }
  const last = 'Rover' + (count - 1)
  const batch = Array.from({ length: 100 }, (_, i) => 'Batch' + i)
  const result = { count, compileMs }
  // The largest size can exhaust the heap. Report each finished operation, so
  // the parent still knows where it stopped.
  const save = (next) => console.log(JSON.stringify({ ...result, next }))
  save('spawn')
  const slow = count > 10_000 ? { least: 3, warmups: 1 } : {}
  ;[result.spawn, result.despawn] = sample(
    [() => edit(spawn(rover('New'))), () => edit(despawn('New'))],
    slow,
  )
  save('spawn100')
  ;[result.spawn100, result.despawn100] = sample(
    [() => edit(batch.map((id) => spawn(rover(id)))), () => edit(batch.map((id) => despawn(id)))],
    slow,
  )
  save('attach')
  ;[result.attach, result.detach] = sample(
    [() => edit(attach(last, component('marked', 0))), () => edit(detach(last, 'marked'))],
    slow,
  )
  save('connect')
  ;[result.connect, result.disconnect] = sample(
    [
      () => edit(connect(last, relation('near', 'Rover1'))),
      () => edit(disconnect(last, 'near', 'Rover1')),
    ],
    slow,
  )
  save('send')
  ;[result.broadcast] = sample([() => sim.send('push')])
  ;[result.targeted] = sample([() => sim.send('push', 1, last)], { most: 2000 })
  // One second per step: every row's timer fires once.
  let now = 0
  ;[result.tick] = sample([() => sim.advanceToTick((now += 1e6))], { most: 50 })
  assert.equal(sim.query('position').length, count)
  assert.ok(sim.read(ref(last, 'ahead')) > 2)
  sim.dispose()
  result.peakProcessKiB = process.resourceUsage().maxRSS
  return result
}

const file = fileURLToPath(import.meta.url)
if (process.argv[2] === '--one') console.log('\n' + JSON.stringify(measure(Number(process.argv[3]))))
else {
  const chosen = process.argv[2] === '--sizes' ? process.argv[3].split(',').map(Number) : sizes
  const results = []
  for (const count of chosen) {
    const child = spawnSync(process.execPath, [...process.execArgv, file, '--one', String(count)], {
      encoding: 'utf8',
      maxBuffer: 2 ** 24,
    })
    const line = child.stdout.trim().split('\n').at(-1)
    const { next, ...row } = line ? JSON.parse(line) : { count, next: 'compile' }
    if (child.status !== 0) {
      const reason = /heap out of memory/.test(child.stderr) ? 'memory' : 'error'
      if (reason === 'error') console.error(child.stderr)
      row.failed = { operation: next, reason }
    }
    results.push(row)
    console.error(count, row.failed ?? `spawn ${row.spawn.medianMs} ms · tick ${row.tick.medianMs} ms`)
  }
  const environment = {
    cpu: cpus()[0].model,
    cores: cpus().length,
    memoryGiB: totalmem() / 2 ** 30,
    os: `${platform()} ${release()} ${arch()}`,
    node: process.version,
    load: loadavg().map((n) => +n.toFixed(1)),
  }
  console.log(JSON.stringify({ version: 1, environment, results }, null, 2))
}
