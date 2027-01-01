import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import type { Scope } from './radiance-recovery.entry'

const entry = fileURLToPath(new URL('./radiance-recovery.entry.ts', import.meta.url))
for (const api of ['webgpu', 'webgl2'] as const)
  test(
    'T09 invalidates old readbacks, rebuilds GI and mirror and retains blackout edits on ' + api,
    { timeout: 45000 },
    async (t) => {
      const report = await withGpuPage(
        entry,
        (page) =>
          page.evaluate((backend) => (globalThis as unknown as Scope).recoverField(backend), api),
        { allow: /CONTEXT_LOST_WEBGL|context lost/i },
      )
      t.diagnostic(JSON.stringify(report))
      const { gi, mirror, cpu, loss, secondLoss, mirrorLoss } = report
      for (const record of [loss, mirrorLoss, secondLoss]) {
        assert.equal(
          record.native,
          api === 'webgpu' ? 'destroyed' : 'webglcontextlost/webglcontextrestored',
        )
        assert(record.reason)
        assert(record.replaced && record.renewed)
        assert.equal(record.next, record.previous + 1)
        assert.equal(record.callbacks, record.previous)
      }
      assert.equal(report.prior, 'render.deviceLost')
      assert.equal(report.staleMirror, 'render.deviceLost')
      assert.equal(report.rejectedRead, 'render.deviceLost')
      assert.match(report.staleEdit, /Stale band submission/)
      assert.deepEqual(
        gi.map((v) => v.generation),
        [1, 2, 3, 3],
      )
      assert.deepEqual(
        mirror.map((v) => v.generation),
        [1, 1, 2, 2, 2],
      )
      assert(gi[0].upload > 0 && mirror[0].upload > 0)
      assert.equal(gi[1].upload, gi[0].upload)
      assert.equal(gi[2].upload, gi[0].upload)
      assert.equal(mirror[1].upload, 0)
      assert.equal(gi[0].at, gi[1].at)
      assert.equal(mirror[0].at, mirror[2].at)
      assert.deepEqual(gi[0].gpu, gi[1].gpu)
      assert.deepEqual(gi[2].gpu, [0, 0, 0, 1])
      assert.deepEqual(gi[0].gpu, gi[3].gpu)
      assert.deepEqual(
        mirror.map((row) => row.gpu[0]),
        [3, 3, 3, 0, 3],
      )
      assert.equal(report.retry.generation, 2)
      assert.equal(report.retry.upload, mirror[0].upload)
      assert.deepEqual(report.retry.gpu, mirror[0].gpu)
      for (const [i, row] of [gi[0], gi[2], gi[3]].entries()) {
        row.gpu.forEach((v, j) => assert(Math.abs(v - cpu[i].gi[j]) < 1e-6))
        assert.equal(mirror[[0, 3, 4][i]].gpu[0], cpu[i].mirror)
      }
    },
  )

for (const api of ['webgpu', 'webgl2'] as const)
  test(
    'T09 recover every FHD surface channel before and during a power edit on ' + api,
    { timeout: 45000 },
    async (t) => {
      const result = await withGpuPage(
        entry,
        (page) => page.evaluate((api) => (globalThis as unknown as Scope).recoverScreen(api), api),
        { allow: /CONTEXT_LOST_WEBGL|context lost/i },
      )
      t.diagnostic(JSON.stringify(result))
      assert.equal(result.invalid, 'render.deviceLost')
      assert.equal(result.max, 0)
      assert.equal(result.leaks, 0)
      assert(result.sample.every((x) => x > 0))
      assert.deepEqual(result.bytes, [526776, 526776, 526776, 32])
      for (const loss of [result.first, result.second]) {
        assert(loss.replaced && loss.renewed)
        assert.equal(loss.next, loss.previous + 1)
      }
    },
  )
