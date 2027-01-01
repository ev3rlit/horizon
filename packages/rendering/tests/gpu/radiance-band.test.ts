import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import type { Scope } from './radiance-band.entry'
import { bandPass } from '../../src/radiance/device'
import { observe, queries } from '../../../../examples/rendering/radiance-band/scene'

const entry = fileURLToPath(new URL('./radiance-band.entry.ts', import.meta.url))
test('F01 band passes reject invalid and stale observations before publishing', () => {
  const edit = { left: 10, right: 0, blocked: false }
  const first = observe(edit, 1)
  assert.throws(() => bandPass(first, queries, { maxBytes: 1 }))
  const pass = bandPass(first, queries)
  assert.throws(() => pass.update(observe(edit, 2, 2)))
  const second = observe(edit, 2)
  pass.update(second)
  assert.throws(() => pass.update(first))
  assert.throws(() => pass.guard(first))
  second.release()
  assert.throws(() => pass.guard(second))
  first.release()
})
for (const backend of ['webgpu', 'webgl2'] as const)
  test('Field emission and CPU/device parity on ' + backend, async (t) => {
    const frames = await withGpuPage(entry, (page) =>
      page.evaluate((api) => (globalThis as unknown as Scope).radianceBand(api), backend),
    )
    const error = Math.max(...frames.flatMap((row) => row.gpu.map((v, i) => Math.abs(v - row.cpu[i]))))
    t.diagnostic(JSON.stringify({ backend, error, frames }))
    for (const row of frames) assert.deepEqual(row.size, [1920, 1080])
    assert(error < 1e-5)
    assert.deepEqual(frames[0].units, ['W/(m^2*sr)', 'W/(m^2*sr)', 'W/(m^2*sr)', 'W/m^2', 'W/(m^2*sr)'])
    assert.deepEqual(
      frames.map((row) => row.gpu[4]),
      [10, 0, 0, 0, 6.25, 6.25, 10],
    )
    assert.deepEqual(
      frames.map((row) => row.gpu[2]),
      [5, 5, 0, 0, 3.125, 3.125, 5],
    )
    assert.equal(frames[2].gpu[3], 0)
    assert.equal(frames[3].gpu[3], 0)
    assert.deepEqual(frames.at(-1)?.gpu, frames[0].gpu)
    assert(frames[0].upload > frames[1].upload)
    assert.equal(frames[5].upload, 0)
  })
