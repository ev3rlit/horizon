// Run from the repository root with node --import tsx tests/virtualized-field/replay.mjs.
// Validation hashes and oracle comparisons run outside the clock. Never time a residency pass.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { arch, cpus, platform, release, tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createMeter } from './residency-probe.mjs'
import * as field from 'everlight-engine/field'
import * as cpu from 'everlight-engine/cpu/node'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import { sqliteStore } from '../../packages/engine/src/persistence/sqlite.ts'
import { advance, data, grams, scope, setup, take } from './transfer-fixture.ts'

const { values: options } = parseArgs({
  options: {
    path: { type: 'string', default: 'all' },
    run: { type: 'string', default: '1' },
    output: { type: 'string' },
    restore: { type: 'string' },
    series: { type: 'string', default: '03' },
    residency: { type: 'boolean' },
    particles: { type: 'boolean' },
  },
})
assert.ok(['all', 'cpu', 'worker'].includes(options.path))
assert.ok(Number.isSafeInteger(+options.run) && +options.run > 0)
const { profile, scale } = data
const { frames, warmup, seed, hz, cellsPerTileSide: tile, activeTiles } = profile
const side = tile * Math.cbrt(activeTiles),
  cells = side ** 3
assert.deepEqual([hz, side, frames, warmup, scale.representatives], [60, 32, 600, 120, 10000])
const now = () => performance.now()
const meter = options.residency ? createMeter() : undefined
// The pool delivers replies on the owning thread. Record arrival before its
// validation listener. No changes to the pool, worker protocol or public API.
let arrivals = 0,
  lastArrival = 0
process.on('worker', (w) =>
  w.prependListener('message', (message) => {
    if (message?.header?.kind === 'execution' && message.header.phase === 'run') {
      lastArrival = now()
      arrivals++
    }
  }),
)
const hash = () => createHash('sha256')
const sha = (bytes) => hash().update(bytes).digest('hex')
const stats = (samples) => {
  const sorted = [...samples].sort((a, b) => a - b)
  return {
    n: samples.length,
    p95: sorted[Math.ceil(0.95 * samples.length) - 1],
    p99: sorted[Math.ceil(0.99 * samples.length) - 1],
    max: sorted.at(-1),
    samples,
  }
}
const initial = () =>
  Float64Array.from(
    { length: cells },
    (_, i) =>
      (1 + (((i % side) + 3 * (Math.floor(i / side) % side) + 5 * Math.floor(i / side ** 2)) % 8)) / 100,
  )
const spec = {
  scope,
  revision: 0,
  at: 0,
  originRevision: 0,
  origin: [0, 0, 0],
  counts: profile.tiles,
  side: tile,
  cellM: 1,
  unit: 'kg/m^3',
  missing: 'unknown',
}
function pages(mass) {
  return { start: spec.origin, size: [side, side, side], values: mass }
}

const slot = { key: 'dunes', plan: 'sim-sand@1' }
async function restore(file) {
  const target = { ...scope, generation: 2 }
  const start = now()
  const db = new DatabaseSync(file)
  const loaded = take(await field.recover({ ...slot, store: take(sqliteStore(db)), ...setup(target) }))
  const grid = take(
    field.tiles(
      { ...spec, scope: target, revision: 2, at: 100000 },
      loaded.pages.map((p) => JSON.parse(p.text)),
    ),
  )
  const elapsedMs = now() - start
  const amounts = grams(loaded.world.read().state)
  assert.deepEqual(amounts, data.sand.statesG[2])
  assert.equal(loaded.boundary.timeUs, 100000)
  assert.equal(grid.pages.length, 64)
  advance(loaded.world, 2, 200000)
  assert.deepEqual(grams(loaded.world.read().state), data.sand.statesG[4])
  loaded.world.dispose()
  db.close()
  return {
    elapsedMs,
    within500ms: elapsedMs <= 500,
    amountsG: amounts,
    pages: grid.pages.length,
    digest: grid.reference.digest,
  }
}
async function cold() {
  const dir = mkdtempSync(join(tmpdir(), 'field-replay-'))
  try {
    const file = join(dir, 'save.db'),
      db = new DatabaseSync(file)
    const world = setup().open()
    advance(world, 1, 100000)
    const mass = take(field.periodicX(take(field.periodicX(initial(), side, 0.05)), side, 0.05))
    const grid = take(field.tiles({ ...spec, revision: 2, at: 100000 }, pages(mass)))
    const start = now()
    take(
      await field.checkpoint(world, {
        ...slot,
        store: take(sqliteStore(db)),
        expected: 0,
        cursor: 2,
        seed,
        pages: grid.pages.map((p, i) => ({
          id: 'tile' + i,
          format: 'density@1',
          text: JSON.stringify(p),
        })),
      }),
    )
    db.close()
    const saveMs = now() - start
    world.dispose()
    const launch = now()
    const out = execFileSync(
      process.execPath,
      ['--import', 'tsx', fileURLToPath(import.meta.url), '--restore', file],
      { encoding: 'utf8' },
    )
    const launchThroughExitMs = now() - launch
    const read = JSON.parse(out)
    assert.equal(read.digest, grid.reference.digest)
    return {
      store: 'SQLite, closed and reopened in a new Node process',
      fileBytes: statSync(file).size,
      saveMs,
      launchThroughExitMs,
      ...read,
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// Transfer the display weight, never the mass, when replacing points with occupied cells.
function fillDisplay(buffer, d, count) {
  buffer.counts.fill(0)
  let weight = 0
  for (let i = 0; i < d.representatives; i++) {
    const x = (((i % 100) + 0.5) * side) / 100,
      y = ((Math.floor(i / 100) + 0.5) * side) / 100,
      z = ((((37 * i + seed) % 100) + 0.5) * side) / 100,
      w = d.weight(i)
    if (i < count) {
      buffer.points[4 * i] = x
      buffer.points[4 * i + 1] = y
      buffer.points[4 * i + 2] = z
      buffer.points[4 * i + 3] = w
    } else buffer.counts[Math.floor(x) + side * (Math.floor(y) + side * Math.floor(z))] += w
    weight += w
  }
  return weight
}
function display() {
  return {
    points: new Float32Array(4 * scale.representatives),
    counts: new Uint32Array(cells),
    image: new Float64Array(side ** 2),
  }
}
// Borrow the engine-issued revision in the same timed section as the previous materialization.
function pin(grid, bind, coefficient, spans) {
  const start = now()
  const { at, revision } = grid.spec
  const unpacked = now()
  const grant = observation.authorize({
    id: 'camera',
    scope: scope.id,
    generation: scope.generation,
    fields: ['dust'],
    span: [at, at + 3],
  })
  const read = take(
    observation.pin(
      {
        source: 'live',
        scope: scope.id,
        generation: scope.generation,
        at,
        revision,
        committedThrough: at,
        values: { dust: grid },
      },
      grant,
    ),
  )
  const pinned = now()
  const medium = bind(read, {
    start: spec.origin,
    size: [side, side, side],
    band: 'visible',
    coefficient,
  })
  if (spans) {
    spans.unpack.push(unpacked - start)
    spans.observation.push(pinned - unpacked)
    spans.bind.push(now() - pinned)
  }
  meter?.read('pin')
  return {
    medium,
    release() {
      medium.release()
      read.release()
      grant.revoke()
    },
  }
}

async function play(session, bind, length) {
  const spans = {
    pages: [],
    edit: [],
    unpack: [],
    observation: [],
    bind: [],
    points: [],
    firstImage: [],
    reuseImage: [],
    submit: [],
    delivery: [],
    verifyAndMerge: [],
  }
  const begin = now()
  const frame = [],
    transport = [],
    kernel = [],
    bytes = [],
    states = hash(),
    output = hash()
  const distribution = take(field.distribution(scale.population.at(-1), scale.representatives))
  const buffers = [display(), display()]
  let mass = initial(),
    scratch = session ? null : new Float64Array(cells)
  let grid = take(field.tiles(spec, pages(mass))),
    held = pin(grid, bind, 1)
  let coefficient = 1,
    count = distribution.representatives,
    workers = 0,
    workerCalls = 0,
    maxResidualKg = 0,
    maxImageError = 0,
    peakRss = 0,
    reentryMs,
    invalidUnit
  const resetMs = now() - begin
  const measured = length === frames
  if (measured) meter?.begin(session ? 'worker' : 'cpu')
  try {
    for (let tick = 1; tick <= length; tick++) {
      const start = now()
      const changed = tick % 3 === 0
      if (tick === 150) count /= 2
      if (tick === 450) coefficient = 0.8
      if (tick === 451) {
        const denied = grid.edit({
          scope,
          baseRevision: grid.spec.revision,
          at: tick,
          unit: 'kg',
          pages: [],
        })
        assert.equal(denied.ok, false)
        invalidUnit = denied.error.code
        assert.equal(invalidUnit, 'field.unit')
      }
      let transfer = 0
      if (changed) {
        const k = now()
        if (session) {
          arrivals = 0
          const pending = session.step(mass, side, 0.05, tick / 3)
          const sent = now()
          const r = take(await pending)
          const merged = now()
          if (measured) {
            assert.equal(arrivals, 2)
            assert.ok(lastArrival >= sent && merged >= lastArrival)
            spans.submit.push(sent - k)
            spans.delivery.push(lastArrival - sent)
            spans.verifyAndMerge.push(merged - lastArrival)
          }
          assert.equal(r.workers, 2)
          assert.equal(r.fallbacks, 0)
          assert.equal(r.revision, tick / 3)
          workers = r.workers
          workerCalls += r.workers
          mass = r.output
          transfer = r.transferBytes
        } else {
          const previous = mass
          mass = take(field.periodicX(mass, side, 0.05, scratch))
          scratch = previous
        }
        kernel.push(now() - k)
        meter?.read('transport')
        const packaging = now()
        const incoming = pages(mass)
        const editing = now()
        grid = take(
          grid.edit({
            scope,
            baseRevision: grid.spec.revision,
            at: tick,
            unit: spec.unit,
            pages: incoming,
          }),
        )
        spans.pages.push(editing - packaging)
        spans.edit.push(now() - editing)
        meter?.read('edit')
      }
      if (!grid)
        grid = take(field.tiles({ ...spec, at: tick - 1, revision: Math.floor(tick / 3) }, pages(mass)))
      const fresh = changed || !held
      if (fresh) {
        const next = pin(grid, bind, coefficient, spans)
        held?.release()
        held = next
      }
      const buffer = buffers[tick % 2]
      const filling = now()
      const weight = fillDisplay(buffer, distribution, count)
      const imaging = now()
      buffer.image.set(held.medium.image(side, side))
      const ready = now()
      spans.points.push(imaging - filling)
      spans[fresh ? 'firstImage' : 'reuseImage'].push(ready - imaging)
      meter?.read('image')
      if (tick === 300) {
        held.release()
        held = undefined
        grid = undefined
        bind.clear()
      }
      const elapsed = now() - start
      frame.push(elapsed)
      bytes.push(transfer)
      if (tick === 301) reentryMs = elapsed
      if (changed) {
        transport.push(elapsed)
        states.update(mass)
        let sum = 0
        for (const v of mass) {
          assert.ok(v >= 0)
          sum += v
        }
        maxResidualKg = Math.max(maxResidualKg, Math.abs(sum - 1474.56))
        if (grid) assert.ok(Math.abs(take(grid.summary(2, [0, 0, 0])).sum - sum) < 1e-9)
      }
      assert.equal(weight, distribution.population)
      const expected = Math.exp(-(tick < 450 ? 1 : 0.8) * 1.44)
      for (const pixel of buffer.image)
        maxImageError = Math.max(maxImageError, Math.abs(pixel - expected))
      const points = buffer.points.subarray(0, 4 * count)
      output.update(points).update(buffer.counts).update(buffer.image)
      let displayed = 0
      for (let i = 3; i < points.length; i += 4) displayed += points[i]
      for (const n of buffer.counts) displayed += n
      assert.equal(displayed, distribution.population)
      peakRss = Math.max(peakRss, process.memoryUsage.rss())
      if (measured && changed) meter?.boundary()
    }
  } finally {
    if (measured) meter?.end()
    held?.release()
  }
  assert.ok(maxResidualKg < 1e-9 && maxImageError < 0.000001)
  const payload = {
    stateAndScratch: session ? mass.byteLength : 2 * mass.byteLength,
    partitionSnapshotRequestsRepliesAndMerge: session ? 4 * mass.byteLength : 0,
    previousNextAndScratchTiles: 3 * mass.byteLength,
    pinPayloadCopies: 0,
    previousAndNextDeltaOffsets: 2 * mass.byteLength,
    twoVoxelBlocks: 2 * cells * 5,
    displayBuffers:
      2 * (buffers[0].image.byteLength + buffers[0].points.byteLength + buffers[0].counts.byteLength),
    transmissionAndColumns: 2 * side ** 2 * 8,
  }
  const peakPayloadBudgetBytes = Object.values(payload).reduce((a, b) => a + b, 0)
  return {
    resetMs,
    workers,
    workerCalls,
    frameMs: stats(frame),
    framesWithTransportMs: stats(transport),
    transportOnlyMs: stats(kernel),
    stagesMs: Object.fromEntries(
      Object.entries(spans)
        .filter(([, s]) => s.length)
        .map(([k, s]) => [k, stats(s)]),
    ),
    editMs: { coefficient: frame[449], rejected: frame[450], peakTick: Math.max(...transport) },
    transferBytes: stats(bytes),
    reentryMs,
    reentryFrames: reentryMs === undefined ? undefined : 1,
    invalidUnit,
    maxResidualKg,
    maxImageError,
    stateSha256: states.digest('hex'),
    displaySha256: output.digest('hex'),
    peakRss,
    payload,
    peakPayloadBudgetBytes,
  }
}

async function integration(path) {
  const start = now()
  const bind = representation.prepareMedium('dust', 'visible')
  const pool =
    path === 'worker'
      ? cpu.nodeCpuPool(2, new URL(meter ? './residency-worker.ts' : './worker.ts', import.meta.url))
      : null
  const session = pool ? take(field.partition(pool, 2, cells)) : null
  const prepareMs = now() - start
  try {
    const warm = await play(session, bind, warmup)
    const run = await play(session, bind, frames)
    assert.equal(run.framesWithTransportMs.n, 200)
    assert.equal(run.reentryFrames, 1)
    return {
      path,
      prepareMs,
      warmupFrameMs: warm.frameMs,
      pool: pool?.inspect(),
      ...run,
      within: {
        frameP95: run.frameMs.p95 <= profile.frameP95Ms[path],
        transportTickP95: session ? undefined : run.framesWithTransportMs.p95 <= 8,
        transfer: run.transferBytes.max <= (session ? 4 * 2 ** 20 : 0),
        payload: run.peakPayloadBudgetBytes <= profile.peakMiB[path] * 2 ** 20,
      },
    }
  } finally {
    await session?.close()
    await pool?.close()
  }
}

function particles(n, i) {
  const distribution = take(field.distribution(n, scale.representatives))
  let total = 0
  for (let j = 0; j < distribution.representatives; j++) {
    const w = distribution.weight(j)
    assert.equal(w, scale.expectedWeight[i])
    total += w
  }
  assert.equal(total, n)
  const limit = profile.peakMiB.cpu * 2 ** 20,
    singleBytes = scale.expectedSingleBytes[i],
    minimumBytes = 2 * singleBytes
  const base = {
    n,
    logicalCount: total,
    perPoint: scale.expectedWeight[i],
    limit,
    singleBytes,
    minimumBytes,
    transferBytes: 0,
  }
  const capacity = field.particleStorage(n, limit)
  if (!capacity.ok) {
    assert.equal(capacity.error.code, 'field.capacity')
    assert.ok(minimumBytes > limit)
    return { ...base, updatedPerTick: 0, allocatedBytes: 0, activeBytes: 0, code: capacity.error.code }
  }
  assert.equal(capacity.value.peakBytes, minimumBytes)
  let src = new Float32Array(n * 8),
    dst = new Float32Array(src.length)
  function reset() {
    for (let j = 0; j < n; j++) {
      const k = j * 8
      src[k] = (j % side) + 0.5
      src[k + 1] = 0.5
      src[k + 2] = side - 0.5
      src[k + 3] = 1
      src[k + 4] = 1
      src[k + 5] = -1
      src[k + 6] = 2
      src[k + 7] = 0
    }
  }
  function step() {
    const start = now()
    const prev = src
    src = take(field.moveParticles(src, dst, side, 1 / hz))
    dst = prev
    return now() - start
  }
  const timed = i === 0
  const warm = []
  if (timed) {
    reset()
    for (let j = 0; j < warmup; j++) warm.push(step())
  }
  reset()
  const samples = Array.from({ length: timed ? frames : 1 }, step)
  for (let j = 0; j < n; j++) {
    const k = j * 8
    assert.equal(src[k + 3], 1)
    assert.ok(Math.abs(src[k + 7] - samples.length / hz) < 0.0001)
    for (let a = 0; a < 3; a++) {
      const expected =
        ([(j % side) + 0.5, 0.5, side - 0.5][a] + ([1, -1, 2][a] * samples.length) / hz + side) % side
      assert.ok(Math.abs(src[k + a] - expected) < 0.001)
    }
  }
  const ms = stats(samples)
  return {
    ...base,
    updatedPerTick: n,
    allocatedBytes: src.byteLength + dst.byteLength,
    activeBytes: src.byteLength,
    warmupMs: warm,
    stepMs: ms,
    withinP95: timed ? ms.p95 <= 16.67 : undefined,
    sha256: sha(src),
  }
}

function command(tool, ...args) {
  try {
    return execFileSync(tool, args, { encoding: 'utf8' }).trim()
  } catch {
    return 'unavailable'
  }
}
async function report() {
  const sources = [
    'docs/features/virtualized-field/acceptance.cases.json',
    'tests/virtualized-field/replay.mjs',
    'tests/virtualized-field/worker.ts',
    'tests/virtualized-field/residency-probe.mjs',
    'tests/virtualized-field/residency-worker.ts',
    'tests/virtualized-field/transfer-fixture.ts',
    ...['parallel', 'transport', 'distribution', 'tiles', 'checkpoint', 'transfer', 'transfer-link'].map(
      (name) => 'packages/engine/src/field/' + name + '.ts',
    ),
    'packages/engine/src/observation/index.ts',
    'packages/engine/src/observation/revisions.ts',
    'packages/engine/src/observation/directory.ts',
    'packages/engine/src/cinematic/data.ts',
    'packages/engine/src/declarations.ts',
    'packages/engine/src/cpu/internal.ts',
    'packages/engine/src/cpu/wire.ts',
    'packages/engine/src/bundle/data.ts',
    'packages/rendering/src/representation/field.ts',
    'packages/rendering/src/representation/voxel.ts',
    'packages/rendering/src/representation/voxel-grid.ts',
    'packages/rendering/src/representation/tile-medium.ts',
  ]
  const inputSha256 = Object.fromEntries(sources.map((f) => [f, sha(readFileSync(f))]))
  const host = {
    node: process.version,
    platform: platform(),
    release: release(),
    arch: arch(),
    cpu: cpus()[0].model,
    logicalCpus: cpus().length,
    os: platform() === 'darwin' ? command('sw_vers') : release(),
    power: platform() === 'darwin' ? command('pmset', '-g', 'batt').split('\n')[0] : 'unavailable',
  }
  const report = {
    stage: options.series,
    run: +options.run,
    candidates: Number(options.series.match(/^c([1-3])$/)?.[1] ?? 0),
    date: new Date().toISOString(),
    host,
    base: command('git', 'rev-parse', 'HEAD'),
    inputSha256,
    command: [
      'node',
      '--import',
      'tsx',
      ...process.argv.slice(1).map((v, i) => (i ? v : 'tests/virtualized-field/replay.mjs')),
    ],
    output: options.output ?? 'stdout',
    profile: {
      ...profile,
      runs: 1,
      render: 'Headless +X 32x32 orthographic cell centres on unit background, DPR 1. No display sync.',
      transportHz: 20,
      distribution: scale.population.at(-1),
      points: scale.representatives,
      events: {
        150: 'half points to voxels',
        300: 'release after output',
        301: 'reload',
        450: 'coefficient 0.8',
        451: 'reject kg',
      },
    },
    timing:
      'performance.now in ms, one outstanding frame. Worker calls include wait, split and merge. Hashes and checks after output excluded. P95 nearest rank.',
    memory:
      'Bytes. Conservative numeric payload budget at overlap, 8 B per JS numeric element. Excludes JS metadata, GC residue and runtime. Peak process RSS sampled after each frame separately. Pool reservation overlaps partition storage.',
    cold: meter ? undefined : await cold(),
  }
  const paths = options.path === 'all' ? ['cpu', 'worker'] : [options.path]
  for (const path of paths) report[path] = await integration(path)
  if (paths.length === 2) {
    for (const key of ['stateSha256', 'displaySha256']) assert.equal(report.cpu[key], report.worker[key])
    report.equalAcrossPaths = true
  }
  if (meter) report.residency = meter.report()
  else if (options.series === '03') report.scale = scale.population.map(particles)
  else
    report.scale = JSON.parse(
      execFileSync(
        process.execPath,
        ['--import', 'tsx', fileURLToPath(import.meta.url), '--particles'],
        { encoding: 'utf8' },
      ),
    )
  return report
}
const result = options.particles
  ? scale.population.map(particles)
  : options.restore
    ? await restore(options.restore)
    : await report()
const output = JSON.stringify(result) + '\n'
if (options.output) writeFileSync(options.output, output)
else process.stdout.write(output)
