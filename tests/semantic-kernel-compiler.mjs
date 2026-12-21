// Measure the complete validation/linking cost, including cache bookkeeping.
// Time a replay separately so the compile/run trade-off remains visible.
import { execFileSync } from 'node:child_process'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import {
  above,
  add,
  and,
  compileGame,
  component,
  createGameCompiler,
  entity,
  equals,
  event,
  game,
  guard,
  increment,
  multiply,
  ref,
  set,
  when,
} from 'everlight-engine/composition'

const sizes = [100, 1000, 10_000, 100_000]
const warmups = 2
function measure(run, repeats = 7) {
  const ms = []
  for (let i = -warmups; i < repeats; i++) {
    global.gc()
    const start = performance.now()
    const verify = run(i)
    const elapsed = performance.now() - start
    verify()
    if (i >= 0) ms.push(+elapsed.toFixed(5))
  }
  const sorted = ms.toSorted((a, b) => a - b)
  return {
    medianMs: sorted[Math.floor(ms.length / 2)],
    p95Ms: sorted[Math.ceil(ms.length * 0.95) - 1],
    samplesMs: ms,
  }
}
const speed = ref('speed')
const read = add(speed, 1)
function station(i, step) {
  return entity(
    'Tower' + i,
    component('speed', 0),
    component('squared', 0),
    when(
      event('tick'),
      guard(
        and(equals(1, 1), above(speed, -1), equals(1, 1)),
        increment('speed', step),
        set('squared', add(multiply(read, read), add(3, 5))),
      ),
    ),
  )
}
function compilation(size) {
  const doc = game(Array.from({ length: size }, (_, i) => station(i, 1)))
  const compiler = createGameCompiler()
  const times = {}
  function change(i) {
    doc.entities[0] = station(0, (Math.abs(i) % 2) + 1)
  }
  function verify(plan, i) {
    const sim = plan.create()
    sim.send('tick')
    assert.equal(sim.read(ref('Tower0', 'speed')), (Math.abs(i) % 2) + 1)
    assert.equal(sim.read(ref('Tower' + (size - 1), 'speed')), 1)
    sim.dispose()
  }
  times.full = measure((i) => {
    change(i)
    const plan = compileGame(doc)
    return () => verify(plan, i)
  }, 5)
  times.incremental = measure((i) => {
    change(i)
    const { plan, report } = compiler.compile(doc)
    return () => {
      if (i !== -warmups) assert.deepEqual(report.counts, { reused: size - 1, compiled: 1, removed: 0 })
      verify(plan, i)
    }
  }, 5)
  compiler.clear()
  return {
    size,
    reused: size - 1,
    compiled: 1,
    ...times,
    peakProcessKiB: process.resourceUsage().maxRSS,
  }
}

function candidates() {
  const size = 1024
  const doc = game(Array.from({ length: size }, (_, i) => station(i, 1)))
  const vanilla = {
    foldConstants: false,
    prunePredicates: false,
    reuseOperands: false,
    fuseArithmetic: false,
  }
  const trials = {
    reference: vanilla,
    constants: { ...vanilla, foldConstants: true },
    pruning: { ...vanilla, foldConstants: true, prunePredicates: true },
    reuse: { ...vanilla, foldConstants: true, reuseOperands: true },
    fusion: { ...vanilla, foldConstants: true, fuseArithmetic: true },
    all: { foldConstants: true, prunePredicates: true, reuseOperands: true, fuseArithmetic: true },
  }
  const cases = []
  for (const [name, optimizations] of Object.entries(trials)) {
    const compile = measure(() => {
      const plan = compileGame(doc, { optimizations })
      return () => assert.equal(plan.graph.rules.length, size)
    })
    const plan = compileGame(doc, { optimizations })
    const sim = plan.create()
    const batch = 128
    const execute = measure((i) => {
      for (let n = 0; n < batch; n++) sim.send('tick')
      const ticks = (i + warmups + 1) * batch
      return () => {
        assert.equal(sim.read(ref('Tower0', 'speed')), ticks)
        assert.equal(sim.read(ref('Tower1023', 'squared')), ticks * ticks + 8)
      }
    }, 13)
    const decisions = plan.explain({ topic: 'optimization', limit: 1 })
    assert(decisions.ok)
    cases.push({
      name,
      optimizations,
      size,
      compile,
      batch,
      execute,
      decisions: decisions.value.optimizations,
    })
    sim.dispose()
  }
  return cases
}
if (process.argv[2]) {
  const arg = process.argv[2]
  assert(arg === 'candidates' || sizes.includes(Number(arg)))
  console.log(JSON.stringify(arg === 'candidates' ? candidates() : compilation(Number(arg))))
} else {
  const run = (arg) => {
    console.error('Measuring', arg)
    return JSON.parse(
      execFileSync(
        process.execPath,
        ['--expose-gc', '--max-old-space-size=12288', fileURLToPath(import.meta.url), String(arg)],
        { encoding: 'utf8' },
      ),
    )
  }
  console.log(
    JSON.stringify(
      {
        meta: {
          node: process.version,
          os: [platform(), release(), arch()],
          cpu: cpus()[0].model,
          cores: cpus().length,
          memoryBytes: totalmem(),
          workers: 0,
          trace: false,
          warmups,
          maxOldSpaceMiB: 12288,
          units: 'ms per compile or execution batch',
        },
        compiler: sizes.map(run),
        candidates: run('candidates'),
      },
      null,
      2,
    ),
  )
}
