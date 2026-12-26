// Run on compiled ES modules. See docs/features/composable-operation/v3/m8-results.ko.md.
// The parent alternates variant order. Only paired updates share a process.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpus, loadavg } from 'node:os'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { z } from 'zod'

const { values } = parseArgs({
  options: {
    rows: { type: 'string', default: '20000' },
    mode: { type: 'string', default: 'cold' },
    rounds: { type: 'string', default: '4' },
    variants: { type: 'string', default: 'base,current' },
    baseline: { type: 'string' },
    core: { type: 'string', default: 'dist/core' },
    worker: { type: 'string' },
    explain: { type: 'boolean', default: false },
    unique: { type: 'boolean', default: false },
  },
})
const n = Number(values.rows)
const rounds = Number(values.rounds)
const variants = values.variants.split(',')
const { mode, explain, unique } = values
assert.ok(Number.isSafeInteger(n) && n >= 2 && Number.isSafeInteger(rounds) && rounds >= 1)
assert.ok(
  ['cold', 'warm', 'heap', 'alloc', 'updates', 'paired', 'cpu', 'series', 'trace'].includes(mode),
)
const paired = mode === 'paired'
const cpu = mode === 'cpu' || mode === 'series'
if (paired) assert.deepEqual([...variants].sort(), ['base', 'current'])
if (paired || cpu) assert.equal(typeof process.threadCpuUsage, 'function')
const switches = {
  base: {},
  current: {},
  reference: { omitMembers: false, fixedKeys: false, shareInitial: false },
  ranks: { fixedKeys: false, shareInitial: false },
  keys: { directRow: false, shareInitial: false },
  row: { shareInitial: false },
  list: { skipInitialFields: false },
}
for (const variant of variants) assert.ok(Object.hasOwn(switches, variant), variant)
if (variants.includes('base'))
  assert.ok(values.baseline, 'Provide a compiled control with --baseline /path/to/dist/core')
const now = () => performance.now()
const round = (v) => Number(v.toFixed(6))

function threadMilliseconds(start, count = 1) {
  const used = process.threadCpuUsage(start)
  return round((used.user + used.system) / (1000 * count))
}

// V8 allocation sampling includes short-lived objects. Run separately from heap and timing.
async function allocation(open) {
  const { Session } = await import('node:inspector/promises')
  const profiler = new Session()
  profiler.connect()
  try {
    await profiler.post('HeapProfiler.startSampling', {
      samplingInterval: 8192,
      includeObjectsCollectedByMajorGC: true,
      includeObjectsCollectedByMinorGC: true,
    })
    const session = open()
    const { profile } = await profiler.post('HeapProfiler.stopSampling')
    const size = (node) => node.selfSize + node.children.reduce((total, child) => total + size(child), 0)
    return { session, allocated: size(profile.head) }
  } finally {
    profiler.disconnect()
  }
}

// Match the phase boundaries in the original M8 experiment. Only the trace
// worker instruments its compiled modules. A changed boundary invalidates it.
async function traceOpening(root, base) {
  const { registerHooks } = await import('node:module')
  const points = {
    'change-set.js': [
      base ? 'const changes = Array.from(entries,' : 'let initial = replay;',
      base ? 'p.prepare({ revision, changes }).install();' : 'p.prepare(initial.batch).install();',
      'participants.add(p);',
    ],
    'materialized.js': [
      'for (const list of rows.values())',
      'let candidate = index;',
      'scanned += evaluated;',
    ],
  }
  const prefix = pathToFileURL(resolve(root, 'composition')).href + '/'
  const marks = []
  globalThis.markOpening = () => marks.push(now())
  registerHooks({
    load(url, ctx, next) {
      const result = next(url, ctx)
      if (!url.startsWith(prefix)) return result
      const boundaries = points[url.slice(prefix.length)]
      if (!boundaries) return result
      let source = Buffer.from(result.source).toString()
      for (const token of boundaries) {
        assert.equal(source.split(token).length, 2, token)
        source = source.replace(token, 'globalThis.markOpening(); ' + token)
      }
      return { ...result, source }
    },
  })
  return (start, end) => {
    assert.equal(marks.length, 9)
    const [a, b, c, d, e, f, g, h, j] = marks
    return {
      lists: round(b - a + e - d),
      validation: round(c - b),
      project: round(f - e),
      apply: round(g - f),
      finish: round(h - g),
      installed: round(j - h),
      other: round(a - start + d - c + end - j),
    }
  }
}

async function worker(variant) {
  const root = variant === 'base' ? values.baseline : values.core
  const trace = mode === 'trace' ? await traceOpening(root, variant === 'base') : undefined
  const load = (file) => import(pathToFileURL(resolve(root, file)).href)
  const { rows } = await load('composition/index.js')
  const { diagnostics } = await load('operation/optimizer.js')
  const { collection: c, field, fields, inputs, compile, compare } = await load('operation/index.js')
  const schema = { fleet: z.array(z.object({ id: z.number(), hp: z.number(), lane: z.string() })) }
  const hp = field('hp')
  const fleet = c.filter(inputs(schema).fleet, compare.above(hp, 0))
  const q = fields({ n: c.count(fleet), total: c.sum(fleet, hp), max: c.max(fleet, hp) })
  const options = { inputs: schema }
  if (variant !== 'base' && variant !== 'current') options[diagnostics] = { opening: switches[variant] }
  const first = unique ? n : 12
  const total = unique ? (n * (n + 1)) / 2 : 4 * n + 8
  const next = unique ? n - 1 : 4
  const data = Array.from({ length: n }, (_, id) => ({
    id,
    hp: unique ? n - id : id ? 4 : 12,
    lane: 'north',
  }))
  const t0 = now()
  const plan = compile(q, options).value
  const t1 = now()
  const tracking = cpu ? process.threadCpuUsage() : undefined
  const table = rows.track(data)
  const t2 = now()
  const cpuTrack = tracking && threadMilliseconds(tracking)
  if (explain) plan.explain()
  const open = () => plan.open({ inputs: { fleet: table } }).value
  const check = (s) => {
    assert.equal(s.mode.kind, 'incremental')
    assert.deepEqual(s.read(), { n, total, max: first })
    assert.equal(s.statistics().scanned, n)
  }
  if (mode === 'heap' || mode === 'alloc') {
    global.gc()
    let session, bytes
    if (mode === 'heap') {
      const before = process.memoryUsage().heapUsed
      session = open()
      global.gc()
      bytes = process.memoryUsage().heapUsed - before
    } else {
      const result = await allocation(open)
      session = result.session
      bytes = result.allocated
    }
    check(session)
    session.dispose()
    table.dispose()
    return { bytes }
  }

  const samples = []
  const remove = [{ id: 0, patch: { hp: 0 } }],
    restore = [{ id: 0, patch: { hp: first } }]
  // Recheck short, noisy updates. Each first change affects a freshly
  // opened session on its own table. Time the whole block, including reads.
  if (mode === 'updates' || paired) {
    const width = 4
    const tables = [table, ...Array.from({ length: width - 1 }, () => rows.track(data))]
    const batch = 256
    const prepare = (i) => {
      let events = 0
      const live = tables.map((fleet) => {
        const s = plan.open({ inputs: { fleet } }).value
        check(s)
        s.subscribe(() => events++)
        return s
      })
      const update = (edits) => {
        for (let j = 0; j < width; j++) {
          tables[j].commit(edits)
          live[j].read()
        }
      }
      return () => {
        const firstCpu = paired ? process.threadCpuUsage() : undefined
        const begin = now()
        update(remove)
        const changed = now()
        const cpuEdit = firstCpu && threadMilliseconds(firstCpu, width)
        assert.equal(events, width)
        for (const s of live) assert.deepEqual(s.read(), { n: n - 1, total: total - first, max: next })
        for (let k = 0; k < 20; k++) update(k % 2 ? remove : restore)
        const steadyCpu = paired ? process.threadCpuUsage() : undefined
        const start = now()
        for (let k = 0; k < batch; k++) update(k % 2 ? remove : restore)
        const end = now()
        const cpuSteady = steadyCpu && threadMilliseconds(steadyCpu, width * batch)
        assert.equal(events, width * (1 + 20 + batch))
        for (let j = 0; j < width; j++) {
          assert.equal(live[j].statistics().scanned, n + 1 + 20 + batch)
          assert.deepEqual(live[j].read(), { n: n - 1, total: total - first, max: next })
          live[j].dispose()
          tables[j].commit(restore)
        }
        assert.equal(events, width * (1 + 20 + batch))
        if (i >= 0)
          samples.push({
            edit: round((changed - begin) / width),
            steady: round((end - start) / (width * batch)),
            ...(paired ? { cpuEdit, cpuSteady, load1: round(loadavg()[0]) } : {}),
          })
      }
    }
    const finish = () => {
      for (const t of tables) t.dispose()
      return { width, batch, samples }
    }
    if (paired) return { prepare, finish }
    for (let i = -5; i < 25; i++) prepare(i)()
    return finish()
  }

  if (trace) {
    const start = now()
    const session = open()
    const end = now()
    const phases = trace(start, end)
    check(session)
    session.dispose()
    table.dispose()
    return { samples: [{ open: round(end - start), ...phases }] }
  }

  const steadyCount = 128
  const warm = mode === 'warm'
  for (let i = warm ? -20 : 0; i < (warm ? 60 : 1); i++) {
    const opening = cpu ? process.threadCpuUsage() : undefined
    const start = now()
    const s = open()
    const opened = now()
    const initial = s.read()
    const read = now()
    const cpuReady = opening && threadMilliseconds(opening)
    assert.deepEqual(initial, { n, total, max: first })
    assert.equal(s.mode.kind, 'incremental')
    let events = 0
    s.subscribe(() => events++)
    const firstCpu = cpu ? process.threadCpuUsage() : undefined
    const edit = now()
    table.commit(remove)
    const result = s.read()
    const updated = now()
    const cpuEdit = firstCpu && threadMilliseconds(firstCpu)
    assert.deepEqual(result, { n: n - 1, total: total - first, max: next })
    assert.equal(events, 1)
    // Warm up the update path on this session. A block averages out sub-millisecond timer noise.
    for (let j = 0; j < 20; j++) {
      table.commit(j % 2 ? remove : restore)
      s.read()
    }
    // Track successive windows on the same fresh session. Cumulative times
    // start at open and include the initial read, subscription and 21 edits.
    if (mode === 'series') {
      const blocks = 8
      for (let block = 0; block < blocks; block++) {
        const beginCpu = process.threadCpuUsage()
        const begin = now()
        for (let j = 0; j < steadyCount; j++) {
          table.commit(j % 2 ? remove : restore)
          const current = s.read()
          if (current.max !== (j % 2 ? next : first)) throw Error('Unexpected maximum')
        }
        const end = now()
        samples.push({
          steady: round((end - begin) / steadyCount),
          cpuSteady: threadMilliseconds(beginCpu, steadyCount),
          elapsed: round(end - start),
          cpuElapsed: threadMilliseconds(opening),
        })
      }
      assert.equal(events, 1 + 20 + blocks * steadyCount)
      assert.equal(s.statistics().scanned, n + events)
      assert.deepEqual(s.read(), { n: n - 1, total: total - first, max: next })
      s.dispose()
      table.commit(restore)
      assert.equal(events, 1 + 20 + blocks * steadyCount)
      continue
    }
    const steadyCpu = cpu ? process.threadCpuUsage() : undefined
    const steadyStart = now()
    for (let j = 0; j < steadyCount; j++) {
      table.commit(j % 2 ? remove : restore)
      const current = s.read()
      if (current.max !== (j % 2 ? next : first)) throw Error('Unexpected maximum')
    }
    const steady = (now() - steadyStart) / steadyCount
    const cpuSteady = steadyCpu && threadMilliseconds(steadyCpu, steadyCount)
    assert.equal(events, 1 + 20 + steadyCount)
    assert.equal(s.statistics().scanned, n + events)
    const release = now()
    s.dispose()
    const disposed = now()
    table.commit(restore)
    assert.equal(events, 1 + 20 + steadyCount)
    if (i >= 0)
      samples.push({
        open: round(opened - start),
        read: round(read - opened),
        ready: round(read - start),
        edit: round(updated - edit),
        steady: round(steady),
        dispose: round(disposed - release),
        ...(cpu ? { cpuTrack, cpuReady, cpuEdit, cpuSteady, load1: round(loadavg()[0]) } : {}),
      })
  }
  table.dispose()
  return {
    compile: round(t1 - t0),
    track: round(t2 - t1),
    samples,
    peakKiB: process.resourceUsage().maxRSS,
  }
}

if (values.worker) {
  assert.ok(variants.includes(values.worker))
  if (paired) {
    const order = variants[0] === values.worker ? variants : variants.toReversed()
    const a = await worker(order[0])
    const b = await worker(order[1])
    // Cross the order of opening and updating so neither build always
    // measures first, nor always updates the more recently opened sessions.
    for (let i = -5; i < 25; i++) {
      const actions = (i % 2 ? [a, b] : [b, a]).map((runner) => runner.prepare(i))
      if (Math.floor((i + 5) / 2) % 2) actions.reverse()
      for (const measure of actions) measure()
    }
    console.log(JSON.stringify({ [order[0]]: a.finish(), [order[1]]: b.finish() }))
  } else console.log(JSON.stringify(await worker(values.worker)))
} else {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
  const head = git('rev-parse', 'HEAD')
  const dirty = !!git('status', '--porcelain')
  console.log(
    JSON.stringify({
      head,
      dirty,
      node: process.version,
      cpu: cpus()[0].model,
      mode,
      n,
      rounds,
      variants,
      unique,
      explain,
    }),
  )
  const launch = (variant) => {
    const result = execFileSync(
      process.execPath,
      [
        ...(mode === 'heap' || mode === 'alloc' ? ['--expose-gc'] : []),
        fileURLToPath(import.meta.url),
        ...process.argv.slice(2),
        '--worker',
        variant,
      ],
      { encoding: 'utf8' },
    )
    return JSON.parse(result)
  }
  for (let r = 0; r < rounds; r++) {
    const order = r % 2 ? variants.toReversed() : variants
    const pair = paired ? launch(order[0]) : undefined
    for (const variant of order) {
      console.log(JSON.stringify({ round: r + 1, variant, ...(pair ? pair[variant] : launch(variant)) }))
    }
  }
}
