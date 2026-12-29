import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineFault } from '../src/engine'
import {
  createMaterialPages,
  materialPageDemand,
  type MaterialPage,
} from '../src/features/material/runtime'

const leaf = { x: 0, y: 0, mip: 0 }
const right = { x: 1, y: 0, mip: 0 }
const coarse = { x: 0, y: 0, mip: 2 }

test('Projected coverage selects a mip, deduplicates views and prioritises stable keys', async () => {
  const view = { uv: [0, 0, 1, 1] as const, pixels: [256, 256] as const, coarsest: 2, maxPages: 8 }
  const demands = materialPageDemand(view)
  assert.deepEqual(
    demands.map(({ coverage, mip }) => [coverage, mip]),
    Array(4).fill([128 ** 2, 1]),
  )
  assert.throws(() => materialPageDemand({ ...view, maxPages: 2 }))
  const made: MaterialPage[] = []
  const cache = createMaterialPages<MaterialPage>({
    coarsest: 2,
    budgetBytes: 32,
    pageBytes: 10,
    scratchBytes: 1,
    tableBytes: 1,
  })
  const requests = [
    { ...right, coverage: 1 },
    { ...leaf, coverage: 2 },
    { ...right, coverage: 2 },
  ]
  await cache.update('a', requests, (p) => {
    made.push(p)
    return p
  })
  assert.deepEqual(made, [coarse, right, leaf])
  assert.equal(cache.inspect().peakBytes, 32)
  await cache.update('a', [...requests].reverse(), () => assert.fail('cached'))
  assert.equal(cache.inspect().resident, 3)
  cache.close()
  assert.equal(cache.inspect().bytes, 1)
})

test('An incomplete bundle never replaces the visible revision and a late job loses its lease', async () => {
  const released: string[] = []
  const cache = createMaterialPages<string>({
    coarsest: 2,
    budgetBytes: 8,
    pageBytes: 1,
    release: (v) => released.push(v),
  })
  await cache.update('dry', [leaf], (p) => 'dry' + p.mip)
  const old = cache.pin(leaf)!
  await assert.rejects(
    cache.update('fail', [leaf], (p) => {
      if (!p.mip) throw new Error('normal upload failed')
      return 'failed'
    }),
    /normal upload failed/,
  )
  assert.deepEqual(released, ['failed'])
  assert.equal(cache.inspect().revision, 'dry')
  let finish!: (value: string) => void
  let signal!: AbortSignal
  const late = cache.update('rain0.5', [leaf], (_, s) => {
    signal = s
    return new Promise((resolve) => {
      finish = resolve
    })
  })
  assert.equal(cache.inspect().pending, 1)
  await cache.update('rain1', [leaf], (p) => 'rain' + p.mip)
  assert.ok(signal.aborted)
  finish('late')
  assert.equal(await late, false)
  assert.equal(old.value, 'dry0')
  assert.equal(cache.inspect().retained, 1)
  assert.equal(cache.inspect().discarded, 2)
  const a = cache.pin(leaf)!,
    b = cache.pin(leaf)!
  assert.deepEqual([a.value, b.value, a.revision, b.revision], ['rain0', 'rain0', 'rain1', 'rain1'])
  assert.equal(a.generation, b.generation)
  assert.notEqual(old.generation, a.generation)
  old.release()
  old.release()
  cache.reset()
  assert.equal(cache.pin(leaf), null)
  assert.equal(cache.inspect().pins, 2)
  a.release()
  assert.ok(!released.includes('rain0'))
  b.release()
  assert.deepEqual(released.sort(), ['dry0', 'dry2', 'failed', 'late', 'rain0', 'rain2'])
  assert.equal(cache.inspect().bytes, 0)
  assert.equal(cache.inspect().retained, 0)
  await cache.update('recover', [leaf], () => 'recovered')
  cache.close()
  await assert.rejects(cache.update('closed', [], () => 'forbidden'))
})

test('A pinned page survives camera changes and missing pages resolve to the nearest same-revision ancestor', async () => {
  const cache = createMaterialPages<MaterialPage>({ coarsest: 2, budgetBytes: 3, pageBytes: 1 })
  const parent = { x: 0, y: 0, mip: 1 }
  const far = { x: 3, y: 2, mip: 0 }
  await cache.update('one', [leaf, parent], (p) => p)
  const held = cache.pin(leaf)!
  const neighbour = cache.pin(right)!
  assert.equal(neighbour.fallback, true)
  assert.deepEqual(neighbour.value, parent)
  neighbour.release()
  await cache.update('one', [far, parent], (p) => p)
  const missed = cache.pin(far)!
  assert.deepEqual(missed.value, coarse)
  missed.release()
  held.release()
  await cache.update('one', [far, parent], (p) => p)
  const seen = cache.pin(far)!
  assert.equal(seen.fallback, false)
  seen.release()
  await cache.update('one', [leaf, parent], (p) => p)
  const back = cache.pin(leaf)!
  assert.notEqual(back.generation, held.generation)
  back.release()
  assert.equal(cache.inspect().evictions, 2)
  assert.equal(cache.inspect().fallbacks, 2)
  cache.close()
})

test('Impossible budgets reject and an aborted device generation cannot publish after reset', async () => {
  const pageBytes = 136 * 136 * 32
  assert.equal(pageBytes, 591872)
  assert.equal(Math.floor((64 * 1024 ** 2) / pageBytes), 113)
  assert.throws(
    () => createMaterialPages({ coarsest: 2, budgetBytes: pageBytes - 1 }),
    (error: unknown) => error instanceof EngineFault && error.data.code === 'render.material.budget',
  )
  const cache = createMaterialPages<number>({ coarsest: 2, budgetBytes: pageBytes })
  let finish!: (v: number) => void
  const job = cache.update(
    'init',
    [],
    () =>
      new Promise((r) => {
        finish = r
      }),
  )
  cache.reset()
  assert.equal(await cache.update('waiting', [], () => 0), false)
  finish(42)
  assert.equal(await job, false)
  assert.equal(cache.inspect().bytes, 0)
  assert.ok(await cache.update('ready', [leaf], () => 1))
  assert.ok(cache.inspect().deferred >= 2)
  assert.equal(cache.inspect().peakBytes, pageBytes)
  cache.close()
})

test('Virtual material pages, including mixed mip borders, agree with all four full bake planes', async () => {
  const { field, surface, bakeMaterial, bakeMaterialPage, materialMip, materialPageLayout } =
    await import('../src/features/material')
  const finish = surface.wet(
    surface.of({
      roughness: field.add(0.5, field.coordinate('x')),
      metallic: field.add(0.5, field.coordinate('y')),
    }),
    field.input('rain'),
  )
  const spec = { coarsest: 2, interior: 4, border: 1, edge: 'repeat' as const, extentM: [1, 1] as const }
  const layout = materialPageLayout(spec)
  const cache = createMaterialPages<ReturnType<typeof bakeMaterial>>({
    ...layout,
    budgetBytes: 7 * layout.pageBytes + layout.scratchBytes,
  })
  const mid = { x: 1, y: 1, mip: 1 }
  for (const rain of [0, 0.5, 1]) {
    const inputs = { rain }
    const grid = { ...spec, inputs }
    const full = bakeMaterial(finish, { ...grid, width: layout.width, height: layout.width })
    const mips = [full, materialMip(full), materialMip(materialMip(full))]
    assert.ok(
      await cache.update(String(rain), [leaf, mid], (address, signal) =>
        bakeMaterialPage(finish, { ...grid, signal }, address),
      ),
    )
    for (const page of [leaf, mid, coarse]) {
      const lease = cache.pin(page)!,
        other = cache.pin(page)!
      assert.equal(lease.revision, String(rain))
      assert.equal(lease.value, other.value)
      const actual = lease.value,
        expected = mips[page.mip]
      for (let y = 0; y < actual.height; y++)
        for (let x = 0; x < actual.width; x++) {
          const u = (actual.x + x + expected.width) % expected.width
          const v = (actual.y + y + expected.height) % expected.height
          for (let plane = 0; plane < 4; plane++)
            for (let channel = 0; channel < 4; channel++)
              assert.equal(
                actual.planes[plane][(y * actual.width + x) * 4 + channel],
                expected.planes[plane][(v * expected.width + u) * 4 + channel],
              )
        }
      lease.release()
      other.release()
    }
  }
  cache.close()
  assert.equal(cache.inspect().bytes, 0)
  assert.throws(() => bakeMaterialPage(finish, { ...spec, budgetBytes: 1 }, leaf))
})

test('A release failure does not strand other pages or retry an already returned handle', async () => {
  const releases: number[] = []
  const cache = createMaterialPages<number>({
    coarsest: 2,
    pageBytes: 1,
    budgetBytes: 3,
    release(value) {
      releases.push(value)
      if (value === 2) throw new Error('device gone')
    },
  })
  await cache.update('active', [leaf, right], (page) => page.mip || page.x)
  const held = cache.pin(leaf)!
  cache.close()
  assert.deepEqual(releases, [2, 1])
  assert.equal(cache.inspect().releaseFailures, 1)
  assert.equal(cache.inspect().bytes, 1)
  held.release()
  held.release()
  cache.close()
  assert.deepEqual(releases, [2, 1, 0])
  assert.equal(cache.inspect().bytes, 0)
})

test('Synchronous abort and eviction listeners cannot publish after closing the page owner', async () => {
  const cache = createMaterialPages<number>({ coarsest: 2, pageBytes: 1, budgetBytes: 3 })
  let finish!: (v: number) => void
  const late = cache.update(
    'loading',
    [],
    (_, signal) =>
      new Promise((resolve) => {
        finish = resolve
        signal.addEventListener('abort', () => cache.close())
      }),
  )
  assert.equal(await cache.update('new', [], () => assert.fail('closed by abort')), false)
  finish(1)
  assert.equal(await late, false)
  assert.equal(cache.inspect().revision, null)
  assert.equal(cache.inspect().bytes, 0)
  const evict = createMaterialPages<number>({
    coarsest: 2,
    pageBytes: 1,
    budgetBytes: 2,
    release: () => evict.close(),
  })
  await evict.update('old', [leaf], (p) => p.mip)
  assert.equal(await evict.update('old', [right], () => assert.fail('closed by eviction')), false)
  assert.equal(evict.inspect().revision, null)
  assert.equal(evict.inspect().bytes, 0)
})

test('A full budget defers a new revision without discarding the requested old detail', async () => {
  const cache = createMaterialPages<number>({ coarsest: 2, pageBytes: 1, budgetBytes: 2 })
  await cache.update('old', [leaf], (page) => page.mip)
  assert.equal(await cache.update('new', [leaf], () => assert.fail('no safe staging slot')), false)
  const held = cache.pin(leaf)!
  assert.equal(held.fallback, false)
  assert.equal(held.revision, 'old')
  assert.equal(cache.inspect().evictions, 0)
  held.release()
  cache.close()
})

test('footprint pages evaluate their own grid, preserve repeated borders and leave exact mips available', async () => {
  const { bakeMaterialPage, bakeMaterial, surface, field, materialPageLayout } =
    await import('../src/features/material')
  const material = surface.of({
    relief: field.add(0.5, field.multiply(0.15, field.fbm({ size: 0.04, octaves: 3, seed: 2 }))),
    depth: 0.01,
  })
  const setup = { coarsest: 3, interior: 4, border: 1, edge: 'repeat', extentM: [0.2, 0.4] } as const
  const page = { x: 1, y: 0, mip: 2 }
  const tile = bakeMaterialPage(material, { ...setup, mipFilter: 'footprint' }, page)
  const full = bakeMaterial(material, { extentM: setup.extentM, width: 8, height: 8, samples: 4 })
  for (let k = 0; k < 4; k++)
    for (let y = 0; y < 6; y++)
      for (let x = 0; x < 6; x++) {
        const index = (((x + 3) % 8) + ((y + 7) % 8) * 8) * 4
        assert.deepEqual(
          tile.planes[k].slice((x + y * 6) * 4, (x + y * 6) * 4 + 4),
          full.planes[k].slice(index, index + 4),
        )
      }
  assert.notDeepEqual(tile, bakeMaterialPage(material, setup, page))
  assert.deepEqual(
    bakeMaterialPage(material, { ...setup, mipFilter: 'exact' }, page),
    bakeMaterialPage(material, setup, page),
  )
  assert.throws(() => materialPageLayout({ ...setup, mipFilter: 'bad' as 'exact' }))
})
