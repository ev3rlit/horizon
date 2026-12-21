// Run against a built core, including an older checkout. No renderer, I/O or
// heap profiler in timed regions. Each population gets its own V8 process.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { Session } from 'node:inspector/promises'
import { arch, cpus, platform, release, totalmem } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  component,
  compileGame,
  connect,
  derive,
  emit,
  entity,
  event,
  game,
  increment,
  matching,
  multiply,
  ref,
  relation,
  system,
  when,
} from 'everlight-engine/composition'

// The legacy mode reproduces the pre-change measurements only.
const partitionSize = process.argv.includes('--regions') ? 2000 : null
const seed = 17
const repeats = 5
const warmups = 2
const samplingInterval = 4096
const samples = [100, 1000, 10_000, 100_000]
const id = (i) => 'Station' + i
function stations(size) {
  return game(
    Array.from({ length: size }, (_, i) =>
      entity(id(i), component('samples', 0), derive('gust', multiply(ref('samples'), 2))),
    ),
    system(
      'Wind',
      matching('samples'),
      when(event('reading'), increment('samples', 1)),
      when(event('publish'), emit('gust', ref('gust'))),
    ),
  )
}

async function allocations(fn) {
  const session = new Session()
  session.connect()
  try {
    await session.post('HeapProfiler.startSampling', {
      samplingInterval,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    })
    fn()
    const { profile } = await session.post('HeapProfiler.stopSampling')
    return profile.samples.reduce((total, entry) => total + entry.size, 0)
  } finally {
    session.disconnect()
  }
}

function stats(values) {
  const ordered = values.toSorted((a, b) => a - b)
  const quantile = (p) => ordered[Math.ceil(p * ordered.length) - 1]
  return { medianMs: quantile(0.5), p95Ms: quantile(0.95), samplesMs: values }
}
function time(fn) {
  const start = performance.now()
  fn()
  return +(performance.now() - start).toFixed(6)
}
async function measure(count) {
  const size = partitionSize ?? count
  const regions = Array.from({ length: Math.ceil(count / size) }, (_, i) =>
    stations(Math.min(size, count - i * size)),
  )
  const compile = () => regions.map((doc) => compileGame(doc))
  let plans
  const compileMs = []
  for (let i = -1; i < repeats; i++) {
    plans = undefined
    global.gc()
    const elapsed = time(() => {
      plans = compile()
    })
    if (i >= 0) compileMs.push(elapsed)
  }
  const result = { count, regions: regions.length, compile: stats(compileMs) }
  for (const mode of ['broadcast', 'targeted', 'publish', 'connect']) {
    const sparse = mode === 'targeted'
    const batch = mode === 'connect' ? 1 : sparse ? 256 : 4
    const samplesMs = []
    const iterations = mode === 'connect' ? repeats : 20
    function run(profile) {
      const sims = plans.map((p) => p.create({ seed }))
      let outputs = 0
      const update = () => {
        for (let i = 0; i < batch; i++) {
          for (const sim of sims) {
            if (mode === 'connect') {
              const edit = sim.edit(connect(id(0), relation('neighbor', id(1))))
              if (!edit.ok) throw new Error(JSON.stringify(edit.error))
            } else if (mode === 'publish') outputs += sim.send('publish').length
            else sim.send('reading', 1, sparse ? id(0) : undefined)
          }
        }
      }
      const check = () => {
        assert.equal(outputs, mode === 'publish' ? count * batch : 0)
        for (let i = 0; i < sims.length; i++) {
          const sim = sims[i]
          if (mode === 'connect') assert.equal(sim.relations(id(0), 'neighbor')[0].to, id(1))
          for (const e of regions[i].entities) {
            const changed = mode === 'broadcast' || (sparse && e.id === id(0))
            assert.equal(sim.read(ref(e.id, 'gust')), changed ? batch * 2 : 0)
          }
          sim.dispose()
        }
      }
      if (profile)
        return allocations(update).then((bytes) => {
          check()
          return bytes
        })
      const elapsed = time(update)
      check()
      return elapsed / batch
    }
    for (let i = -warmups; i < iterations; i++) {
      const ms = run(false)
      if (i >= 0) samplesMs.push(+ms.toFixed(6))
    }
    const changes = sparse || mode === 'connect' ? regions.length : count
    const data = stats(samplesMs)
    result[mode] = {
      ...data,
      batch,
      itemsPerTick: changes,
      itemsPerSecond: Math.round((1000 * changes) / data.medianMs),
      sampledBytesPerTick: Math.round((await run(true)) / batch),
    }
  }
  result.peakProcessKiB = process.resourceUsage().maxRSS
  return result
}

const count = Number(process.argv[2])
if (process.argv[2] && process.argv[2] !== '--regions') {
  assert(samples.includes(count))
  assert(global.gc, 'node --expose-gc is required')
  console.log(JSON.stringify(await measure(count)))
} else {
  const meta = {
    node: process.version,
    os: [platform(), release(), arch()],
    cpu: cpus()[0].model,
    cores: cpus().length,
    memoryBytes: totalmem(),
    workers: 0,
    trace: false,
    seed,
    partitionSize,
    ...(!partitionSize ? { maxOldSpaceMiB: 8192 } : {}),
    warmups,
    compileWarmups: 1,
    samplingInterval,
    units: 'ms per tick, process peak KiB, sampled JS bytes per tick',
  }
  const data = samples.map((size) => {
    console.error('Measuring', size, 'entities')
    return JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--expose-gc',
          ...(!partitionSize ? ['--max-old-space-size=8192'] : []),
          fileURLToPath(import.meta.url),
          String(size),
          ...(partitionSize ? ['--regions'] : []),
        ],
        {
          encoding: 'utf8',
        },
      ),
    )
  })
  console.log(JSON.stringify({ meta, data }, null, 2))
}
