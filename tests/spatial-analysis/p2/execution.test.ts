import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { results } from '../coverage.js'
import {
  advance,
  assembly,
  bindFold,
  compileProgressive,
  progressive,
} from 'everlight-engine/progressive'
import { ok } from 'everlight-engine/result'
import * as analysis from 'everlight-engine/observation/analysis'
import { nodeCpuPool } from '../../../packages/engine/src/cpu/node.js'
import * as operation from 'everlight-engine/operation'
import { rows } from 'everlight-engine/composition'
import * as features from '@everlight/rendering/features'
import * as material from '@everlight/rendering/material'
const { incremental, stream, windows, batch } = analysis

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
function near(x: number, y: number) {
  assert.ok(Math.abs(x - y) <= 1e-9 + 1e-9 * Math.abs(y), JSON.stringify({ expected: y, actual: x }))
}

test('A17 / 257×256 ramp / late edge, duplicate owner, damaged block, changed publication', async (t) => {
  const width = 257,
    height = 256
  const data = {
    width,
    height,
    unit: 'm',
    quantity: 'height',
    role: 'elevation',
    values: Float64Array.from({ length: width * height }, (_, i) => i % width),
  }
  let state: 'delayed' | 'unknown' | 'ready' | 'corrupt' = 'delayed'
  let revision = 1,
    borrows = 0,
    returns = 0,
    reads = 0,
    blocksReleased = 0
  const base = analysis.grid(data)
  const options = { tile: [64, 256], edges: [0, 128, 256], offset: [1, 0], byteLimit: 800000 } as const
  const source: analysis.stream.StreamSource = {
    ...base,
    get stamp() {
      return { ...base.stamp, revision }
    },
    pin() {
      const lease = base.pin()
      borrows++
      return {
        ...lease,
        release() {
          lease.release()
          returns++
        },
        read(region, halo) {
          const block = lease.read(region, halo)
          reads++
          const [[x], [end]] = block.read
          if (end === width) {
            for (let y = 0; y < height; y++) {
              const i = (y + 1) * (end - x) - 1
              if (state === 'delayed') block.validity[i] = 3
              if (state === 'unknown') block.validity[i] = 2
              if (state === 'corrupt') block.values[i] = -1
            }
          }
          return {
            ...block,
            release() {
              blocksReleased++
            },
          }
        },
      }
    },
  }
  const lease = base.pin()
  const manifest = windows
    .tiles(
      [
        [0, 0],
        [width, height],
      ],
      options.tile,
    )
    .map((box) => stream.checksum(lease.read(box, 1)))
  lease.release()
  const run = stream.open(source, { ...options, manifest })
  const short = Math.max(...run.plan().working) - 1
  assert.throws(() => stream.open(source, { ...options, byteLimit: short }), /budget/)
  assert.equal(borrows, 0)
  await assert.rejects(run.run({ order: [0, 1, 2, 3, 3] }), /coverage/)
  const stalled = await run.run()
  assert.equal(stalled.state, 'need')
  assert.equal(stalled.value.pending, height)
  assert.equal(stalled.value.missingPairs, height)
  assert.equal(stalled.value.summary.sums.count, 65536)
  near(stalled.value.summary.sums.meanX, 127.5)
  assert.equal(run.current(), undefined)
  state = 'ready'
  const done = await run.run({ order: [4, 3, 2, 1, 0] })
  assert.deepEqual(done.hits, [2, 1, 0])
  assert.deepEqual(done.acquired, [4, 3])
  assert.equal(done.state, 'ok')
  assert.equal(done.value.summary.sums.count, 65792)
  near(done.value.summary.sums.meanX, 128)
  near(done.value.summary.sums.xx / 65792, (257 ** 2 - 1) / 12)
  assert.deepEqual(done.value.summary.histogram.mass, [128 * 256, 129 * 256])
  assert.equal(done.value.shifted.count, 65536)
  results(t)(
    'Streaming|Chunk & Streaming Analysis',
    'pending, known, reused chunks, acquired chunks, complete count, mean m, ordered pairs',
    [
      stalled.value.pending,
      stalled.value.summary.sums.count,
      done.hits.length,
      done.acquired.length,
      done.value.summary.sums.count,
      done.value.summary.sums.meanX,
      done.value.shifted.count,
    ],
    [256, 65536, 3, 2, 65792, 128, 65536],
  )
  near(done.value.shifted.correlation!, 1)
  assert.equal((await run.run()).acquired.length, 0)
  const publication = run.current()
  state = 'corrupt'
  revision++
  await assert.rejects(run.run(), /corrupt/)
  assert.deepEqual(run.current(), publication)
  state = 'unknown'
  const uncertain = await run.run()
  assert.equal(uncertain.state, 'partial')
  assert.equal(uncertain.value.unknown, height)
  assert.equal(uncertain.value.unknownPairs, height)
  assert.equal(uncertain.value.pending, 0)
  const next = await run.run()
  assert.deepEqual(uncertain.hits, [])
  assert.deepEqual(next.hits, [0, 1, 2])
  assert.deepEqual(next.acquired, [3, 4])
  assert.equal(borrows, returns)
  assert.equal(reads, blocksReleased)
  assert.deepEqual(run.current(), publication)
  console.log(
    JSON.stringify({
      case: 'A17',
      plan: run.plan(),
      peakBytes: done.peakBytes,
      resumed: done.acquired,
      count: done.value.summary.sums.count,
      pairs: done.value.shifted.count,
      mean: done.value.summary.sums.meanX,
      reads,
      blocksReleased,
      borrows,
      returns,
    }),
  )
  run.close()
  assert.throws(() => run.current(), /authority/)

  // The chunk arrives after cancellation. Neither it nor the enclosing pin may leak.
  const controller = new AbortController()
  let unpinned = 0,
    returned = 0
  const delayed = stream.open(
    {
      ...base,
      pin() {
        const pin = base.pin()
        return {
          ...pin,
          async read(box, halo) {
            const chunk = pin.read(box, halo)
            await Promise.resolve()
            controller.abort()
            return {
              ...chunk,
              release() {
                returned++
              },
            }
          },
          release() {
            unpinned++
            pin.release()
          },
        }
      },
    },
    options,
  )
  const task = delayed.run({ signal: controller.signal })
  await assert.rejects(delayed.run(), /busy/)
  await assert.rejects(task, /cancelled/)
  assert.deepEqual([delayed.current(), returned, unpinned], [undefined, 1, 1])
  delayed.close()
})

test('A17 / sparse occupancy / expand only a borrowed tile with its halo, preserve unknown and pending neighbors', async (t) => {
  // Omitted entries mean measured empty cells. No dense source buffer is supplied to the reader.
  const cells = new Map<number, number>([
    [1, 1],
    [2, 2],
    [3, 1],
    [5, 1],
    [7, 3],
  ])
  const template = analysis.grid({
    width: 1,
    height: 1,
    quantity: 'ratio',
    unit: 'normalized',
    role: 'occupancy',
    step: [2, 1],
    values: [0],
  })
  const grid = { ...template.context, shape: [8, 1] }
  let maxLength = 0
  const reader = stream.open(
    {
      ...template,
      context: grid,
      stamp: { ...template.stamp, content: JSON.stringify([...cells]) },
      pin() {
        return {
          check: template.guard,
          release() {},
          read(owned, halo) {
            const read = windows.readExtent(grid, owned, halo)
            const length = windows.volume(read)
            maxLength = Math.max(maxLength, length)
            const values = new Float64Array(length),
              validity = new Uint8Array(length)
            for (let i = 0; i < length; i++) {
              const cell = cells.get(read[0][0] + i) ?? 0
              values[i] = Number(cell === 1)
              validity[i] = cell > 1 ? cell : 1
            }
            return { grid, owned, read, values, validity }
          },
        }
      },
    },
    { tile: [2, 1], edges: [0, 0.5, 1], offset: [1, 0], byteLimit: 136 },
  )
  try {
    const { state, peakBytes, value } = await reader.run()
    const { summary, shifted, unknown, pending, unknownPairs, missingPairs } = value
    results(t)(
      'Sparse Grid|Sparse Data Analysis|Virtualized Analysis',
      'state, maximum tile cells, B, count, m², occupied fraction, bin m², unknown/pending cells, valid/unknown/pending pairs',
      [
        state,
        maxLength,
        peakBytes,
        summary.sums.count,
        summary.sums.mass,
        summary.sums.meanX,
        ...summary.histogram.mass,
        unknown,
        pending,
        shifted.count,
        unknownPairs,
        missingPairs,
      ],
      ['need', 4, 136, 6, 12, 0.5, 6, 6, 1, 1, 4, 2, 1],
    )
    assert.equal(reader.current(), undefined)
  } finally {
    reader.close()
  }
})

test('A18 / independent disjoint tiles / append new spatial summaries through existing Progressive IR', async (t) => {
  const schema = z.strictObject({ id: z.string(), values: z.array(z.number()).nonempty() })
  const recipe = progressive(
    assembly({
      west: [{ id: 'left', values: [0, 1] }],
      east: [{ id: 'right', values: [2, 3] }],
    }),
  )
  const plan = unwrap(compileProgressive(JSON.parse(JSON.stringify(recipe)), { id: 'tiles', schema }))
  const owner = bindFold<z.infer<typeof schema>, ReturnType<typeof incremental.summarize> | null>(
    null,
    (summary, items) => {
      for (const item of items) {
        const part = incremental.summarize(
          { values: item.values, width: item.values.length, height: 1 },
          [0, 2, 4],
        )
        summary = summary ? incremental.merge(summary, part) : part
      }
      return ok(summary)
    },
  )
  const run = unwrap(plan.open(owner))
  try {
    const observed: number[] = []
    for await (const step of advance(run)) {
      unwrap(step)
      const value = owner.read().value!
      observed.push(value.sums.count, value.sums.meanX, ...value.histogram.mass)
    }
    results(t)(
      'Progressive IR',
      'count, mean m, bin counts after each disjoint addition',
      observed,
      [2, 0.5, 2, 0, 4, 1.5, 2, 2],
    )
    assert.equal(run.read().state, 'done')
  } finally {
    run.dispose()
  }
})

test('A18 / eight tracked rows / one edit changes only one tile contribution', (t) => {
  const schema = { cells: z.array(z.strictObject({ id: z.number(), tile: z.number(), h: z.number() })) }
  const { cells } = operation.inputs(schema)
  const local = operation.collection.groupBy(
    cells,
    { tile: operation.field('tile') },
    { mean: (g) => operation.collection.avg(g, operation.field<number>('h')) },
  )
  const ordered = operation.collection.reduce(
    cells,
    operation.fields({ last: 0 as number, total: 0 as number }),
    (prev, row) => {
      const value = operation.lookup(row, 'h')
      return operation.fields({
        last: value,
        total: operation.math.add(
          operation.lookup(prev, 'total'),
          operation.math.absolute(operation.math.subtract(value, operation.lookup(prev, 'last'))),
        ),
      })
    },
  )
  const data = Array.from({ length: 8 }, (_, id) => ({ id, tile: Math.floor(id / 2), h: id % 2 }))
  const table = rows.track(data)
  const byTile = unwrap(
    unwrap(operation.compile(local, { inputs: schema })).open({ inputs: { cells: table } }),
  )
  const variation = unwrap(
    unwrap(operation.compile(ordered, { inputs: schema })).open({ inputs: { cells: table } }),
  )
  try {
    const scans = () => [byTile.statistics().scanned, variation.statistics().scanned]
    assert.deepEqual(scans(), [8, 8])
    assert.deepEqual([byTile.mode.kind, variation.mode.kind], ['incremental', 'full'])
    table.commit([{ id: 2, patch: { h: 3 } }])
    assert.deepEqual(scans(), [9, 16])
    assert.deepEqual(
      byTile.read().map((row) => row.mean),
      [0.5, 2, 0.5, 0.5],
    )
    assert.equal(variation.read().total, 9)
    results(t)(
      'Incremental Analysis',
      'edited scans, full scans, tile means, sum',
      [...scans(), ...byTile.read().map((row) => row.mean), variation.read().total],
      [9, 16, 0.5, 2, 0.5, 0.5, 9],
    )
  } finally {
    byTile.dispose()
    variation.dispose()
    table.dispose()
  }
})

test('A18 / disjoint stable leaves / replacement and incomplete lineage', (t) => {
  const values = Float64Array.from([0, 1, 2, 3, 4, 5, 6, 7])
  const g = { width: 8, height: 1, values }
  const index = incremental.tree([8, 1], [2, 1], [0, 2, 4, 6, 10])
  const first = index.update(g, { revision: 'A' })
  assert.equal(first.reason, 'first')
  values[2] = 9
  const change = {
    revision: 'B',
    parent: 'A',
    regions: [
      [
        [2, 0],
        [3, 1],
      ],
    ] as const,
  }
  const second = index.update(g, change)
  assert.deepEqual(second.leaves, [1])
  assert.deepEqual(second.ancestors, [2, 1])
  assert.deepEqual(second.summary.histogram.mass, [2, 1, 2, 3])
  assert.equal(first.summary.sums.meanX, 3.5)
  const mean = values.reduce((sum, x) => sum + x, 0) / values.length
  near(second.summary.sums.meanX, mean)
  near(
    second.summary.sums.xx,
    values.reduce((s, x) => s + (x - mean) ** 2, 0),
  )
  const fork = index.update(g, { ...change, revision: 'C' })
  assert.equal(fork.reason, 'branch')
  assert.deepEqual(fork.leaves, [0, 1, 2, 3])
  assert.deepEqual(fork.summary, second.summary)
  results(t)(
    'Shared Intermediate Cache|Incremental Analysis',
    'recomputed leaves after one edit and a fork, mean m, histogram counts',
    [
      second.leaves.length,
      fork.leaves.length,
      second.summary.sums.meanX,
      ...second.summary.histogram.mass,
    ],
    [1, 4, 35 / 8, 2, 1, 2, 3],
  )
  assert.equal(index.update(g, { revision: 'D', parent: 'C' }).reason, 'expired')
  assert.equal(
    index.update(g, { ...change, revision: 'E', parent: 'D', maskRevision: '1' }).reason,
    'mask',
  )
  for (const global of ['rank', 'fourier', 'connectivity'] as const) {
    assert.equal(incremental.scope({ revision: 'A' }, change, global), global)
  }
  const masked = index.update(
    { ...g, mask: [0, 1, 1, 1, 1, 1, 1, 1] },
    { ...change, revision: 'F', parent: 'E' },
  )
  assert.equal(masked.summary.sums.count, 7)
  const unmasked = index.update(g, { ...change, revision: 'G', parent: 'F' })
  assert.equal(unmasked.reason, 'mask')
  assert.deepEqual(unmasked.summary, second.summary)
})

test('A18 / radius two Gaussian then X derivative / measured working sets and branch fallback', () => {
  const side = 16
  const steps = [
    { kind: 'blur', radius: 2 },
    { kind: 'gradient', axis: 'x' },
  ] as const
  const events: Array<[string, number, number]> = []
  const processor = material.createRasterProcessor(steps, {
    tile: 4,
    onRegion: (op, box) => events.push([op, box.width, box.height]),
  })
  const base = features.createRaster(
    { columns: side, rows: side, spacing: 1, origin: [0, 0] },
    Float32Array.from({ length: side ** 2 }, (_, i) => (i % 23) / 23),
  )
  const edit = (r: typeof base, x: number) =>
    features.editRaster(r, { x, y: 8, width: 1, height: 1 }, (v) => 1 - v)
  const full = (r: typeof base) => {
    const get = (v: Float32Array, x: number, y: number) =>
      v[Math.max(0, Math.min(side - 1, y)) * side + Math.max(0, Math.min(side - 1, x))]
    const smooth = Float32Array.from(r.data, (_, i) => {
      let sum = 0,
        mass = 0
      for (let y = -2; y <= 2; y++)
        for (let x = -2; x <= 2; x++) {
          const w = Math.exp(-(x * x + y * y) / 2)
          sum += w * get(r.data, (i % side) + x, Math.floor(i / side) + y)
          mass += w
        }
      return sum / mass
    })
    return smooth.map(
      (_, i) =>
        (get(smooth, (i % side) + 1, Math.floor(i / side)) -
          get(smooth, (i % side) - 1, Math.floor(i / side))) /
        2,
    )
  }
  for (const input of [base, edit(base, 8), edit(base, 9)]) {
    const result = processor(input)
    assert.deepEqual(result.data, full(input))
    assert.deepEqual(result.data, material.processRaster(input, steps).data)
  }
  let expired = base
  const previous = processor(base)
  for (let i = 0; i < 65; i++) expired = edit(expired, 8)
  const final = processor(expired)
  assert.notEqual(previous.lineage, final.lineage)
  assert.deepEqual(final.data, full(expired))
  assert.deepEqual(events, [
    ['full', 16, 16],
    ['blur', 9, 9],
    ['gradient', 7, 7],
    ['full', 16, 16],
    ['full', 16, 16],
    ['full', 16, 16],
  ])
  console.log(JSON.stringify({ case: 'A18', events }))
})

test('A18 / global ranks and DFT / moving one cell changes distant memberships and all non-DC modes', async () => {
  const plan = unwrap(analysis.compile(analysis.request(analysis.contrast())))
  const heights = Array.from({ length: 10 }, (_, i) => i + 0.5)
  const wet = heights.map((x) => (10 - x) / 10)
  const roi: analysis.Region = [
    [0, 0],
    [10, 1],
  ]
  const measured = []
  for (const changed of [false, true]) {
    const h = heights.slice()
    if (changed) h[1] = 12
    const input = { width: 10, height: 1 }
    const result = unwrap(
      await analysis.execute(plan, {
        roi,
        h: analysis.grid({ ...input, values: h, unit: 'm', quantity: 'height', role: 'elevation' }),
        v: analysis.grid({
          ...input,
          values: wet,
          unit: 'normalized',
          quantity: 'ratio',
          role: 'moisture',
        }),
      }),
    )
    const order = h.map((height, i) => ({ height, v: wet[i] })).sort((a, b) => a.height - b.height)
    const expected = (order[9].v + order[8].v - order[0].v - order[1].v) / 2
    const feature = result.features.contrast
    near(feature.value!, expected)
    assert.deepEqual(feature.counts, [2, 2])
    assert.deepEqual(feature.cutM, [order[1].height, order[8].height])
    measured.push(feature.value)
  }
  assert.notEqual(measured[0], measured[1])
  const values = new Float64Array(64)
  values[13] = 1
  const transform = analysis.math.spectrum({ width: 8, height: 8, values })
  for (let k = 0; k < 64; k++) {
    const angle = (-2 * Math.PI * ((k % 8) * 5 + Math.floor(k / 8))) / 8
    near(transform.coefficients[2 * k], k ? Math.cos(angle) : 0)
    near(transform.coefficients[2 * k + 1], k ? Math.sin(angle) : 0)
  }
})

test('A18 / tile corners and wrap / deleting a bridge can split a global component', () => {
  const values = Uint8Array.from([
    1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1,
  ])
  const input = { width: 5, height: 5, values }
  for (const edit of [false, true]) {
    if (edit) values[2] = 0
    for (const repeat of [false, true])
      for (const connectivity of [4, 8] as const) {
        const result = incremental.tiledComponents(input, 0.5, [2, 2], { repeat, connectivity })
        assert.deepEqual(result, analysis.math.components(input, 0.5, { repeat, connectivity }))
        if (!repeat && connectivity === 4)
          assert.deepEqual(result.ids, edit ? [0, 3, 11, 17, 24] : [0, 11, 17, 24])
        if (!repeat && connectivity === 8) assert.equal(result.count, edit ? 4 : 3)
      }
  }
})

test('A19 / three CPU workers / reverse completion, isolated cancellation, loss and memory refusal', async (t) => {
  const pool = nodeCpuPool(3, new URL('../cpu-worker.ts', import.meta.url))
  const source = new Uint32Array([1, 0, 2, 1, 1])
  const original = source.slice()
  const budget = batch.bytes(source.length, 'worker')
  const events: string[] = []
  const next = new Map<string, () => void>()
  const ready = new Map(
    ['a', 'b'].map((id) => [id, new Promise<void>((resolve) => next.set(id, resolve))]),
  )
  let acquisitions = 0
  function job(id: string): analysis.batch.Candidate {
    return {
      id,
      revision: 4,
      length: source.length,
      async acquire() {
        if (ready.has(id)) await ready.get(id)
        acquisitions++
        return {
          revision: 4,
          values: source,
          check() {
            assert.deepEqual(source, original)
          },
          release() {
            events.push(id)
            if (id === 'c') next.get('b')!()
            if (id === 'b') next.get('a')!()
          },
        }
      },
    }
  }
  const short = batch.prepare({ executor: 'worker', pool, byteLimit: budget - 1 })
  const queue = batch.prepare({ executor: 'worker', pool, byteLimit: 3 * budget })
  try {
    await assert.rejects(short.run([job('x')]), /budget/)
    assert.equal(acquisitions, 0)
    assert.equal(pool.inspect().used, 0)
    // Cancel only after its lease has been requested.
    const jobs = ['a', 'b', 'c'].map(job)
    const abort = new AbortController()
    const b = jobs[1]
    jobs[1] = {
      ...b,
      signal: abort.signal,
      async acquire() {
        const lease = await b.acquire()
        abort.abort()
        return lease
      },
    }
    const done = await queue.run(jobs)
    assert.deepEqual(events, ['c', 'b', 'a'])
    assert.deepEqual(
      done.map((x) => x.id),
      ['a', 'b', 'c'],
    )
    assert.deepEqual(
      done.map((x) => (x.result.ok ? x.result.value.bins : x.result.error.code)),
      [[1, 3], 'analysis.cancelled', [1, 3]],
    )
    assert.equal(done.filter((x) => x.result.ok).length, 2)
    assert.equal(queue.statistics().retries, 0)
    assert.equal(unwrap(done[0].result).transferBytes, original.byteLength)
    assert.deepEqual(source, original)
    const [exit, peer] = await queue.run([job('exit'), job('peer')])
    assert.equal(unwrap(exit.result).executor, 'cpu-retry')
    assert.deepEqual(unwrap(exit.result).bins, [1, 3])
    assert.equal(unwrap(peer.result).executor, 'worker')
    assert.deepEqual(unwrap(peer.result).bins, [1, 3])
    assert.equal(queue.statistics().retries, 1)
    assert.equal(queue.statistics().held, 0)
    assert.equal(queue.statistics().releases, acquisitions)
    results(t)(
      'Worker|Batch Evaluation',
      'completion, publication, status, transfer B, retry route, peer route, retry count, held B',
      [
        events.slice(0, 3).join(''),
        done.map((x) => x.id).join(''),
        ...done.map((x) => (x.result.ok ? 'ok' : x.result.error.code)),
        unwrap(done[0].result).transferBytes,
        unwrap(exit.result).executor,
        unwrap(peer.result).executor,
        queue.statistics().retries,
        queue.statistics().held,
      ],
      ['cba', 'abc', 'ok', 'analysis.cancelled', 'ok', 20, 'cpu-retry', 'worker', 1, 0],
    )
    assert.deepEqual(source, original)
    console.log(
      JSON.stringify({
        case: 'A19',
        completed: events,
        statistics: queue.statistics(),
        borrowedBytes: source.byteLength,
      }),
    )
  } finally {
    await short.close()
    await queue.close()
    await pool.close()
  }
})
test('A19 / revoked or stale inputs / no retry and no unverified execution backend', async (t) => {
  const unsupported: string[] = []
  for (const executor of ['remote', 'simd', 'wasm'] as const)
    assert.throws(
      () => batch.prepare({ executor, byteLimit: 1024 }),
      (error: unknown) => {
        if (!(error instanceof Error) || !/unsupported/.test(error.message)) return false
        unsupported.push(executor)
        return true
      },
    )
  results(t)('SIMD / WASM|Remote Execution', 'unsupported explicit backends', unsupported, [
    'remote',
    'simd',
    'wasm',
  ])
  const queue = batch.prepare({ byteLimit: 64 })
  let releases = 0
  const candidate: analysis.batch.Candidate = {
    id: 'edit',
    length: 1,
    revision: 7,
    acquire() {
      return {
        revision: 8,
        values: Uint32Array.of(0),
        check() {},
        release() {
          releases++
        },
      }
    },
  }
  const [stale] = await queue.run([candidate])
  assert.equal(stale.result.ok, false)
  if (!stale.result.ok) assert.equal(stale.result.error.code, 'analysis.revisionConflict')
  assert.equal(releases, 1)
  assert.equal(queue.statistics().retries, 0)
  let live = true
  const [late] = await queue.run([
    {
      ...candidate,
      revision: 8,
      guard() {
        if (!live) throw Error('revoked')
      },
      async acquire() {
        const ticket = await candidate.acquire()
        return {
          ...ticket,
          release() {
            ticket.release()
            live = false
          },
        }
      },
    },
  ])
  assert.ok(!late.result.ok)
  if (!late.result.ok) assert.equal(late.result.error.code, 'analysis.authority')
  assert.equal(releases, 2)
  await queue.close()
})
