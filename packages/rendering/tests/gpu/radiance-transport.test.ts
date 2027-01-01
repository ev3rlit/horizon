import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { transportPass } from '../../src/radiance/device-transport'
import { withGpuPage } from './harness'
import { observe, queries, type Scope } from './radiance-transport.entry'

const entry = fileURLToPath(new URL('./radiance-transport.entry.ts', import.meta.url))
test('Transport rejects mixed rays, bad optics, insufficient memory and stale paths', () => {
  const a = observe(0),
    b = observe(1)
  assert.throws(() => transportPass(a.frame, queries, a.settings, { maxBytes: 1 }))
  assert.throws(() =>
    transportPass(a.frame, [{ kind: 'wall', position: [0, 0, 0], normal: [0, 0, 1] }], a.settings),
  )
  assert.throws(() =>
    transportPass(
      a.frame,
      [
        {
          kind: 'pixel',
          position: [0, 0, 0],
          samples: [
            { direction: [0, 0, 1], weight: 1 },
            { direction: [1, 0, 1], weight: 1 },
          ],
        },
      ],
      a.settings,
    ),
  )
  const pass = transportPass(a.frame, queries, a.settings)
  assert.throws(() => pass.update(b.frame, { transmission: { glass: 2 } }))
  assert.throws(() => pass.update(b.frame, { medium: { ...b.settings.medium, source: 'absent' } }))
  pass.guard(a.frame)
  pass.update(b.frame, b.settings)
  assert.throws(() => pass.guard(a.frame))
  a.frame.release()
  b.frame.release()
  assert.throws(() => pass.guard(b.frame))
})
for (const backend of ['webgpu', 'webgl2'] as const)
  test('F04 ordered glass and medium transfer on ' + backend, async (t) => {
    const report = await withGpuPage(entry, (page) =>
      page.evaluate((api) => (globalThis as unknown as Scope).transfer(api), backend),
    )
    t.diagnostic(JSON.stringify(report))
    const near = (a: number, b: number) => assert(Math.abs(a - b) < 1e-6, a + ' != ' + b)
    const { frames } = report
    for (const { cpu, gpu } of frames) {
      for (const [i, row] of gpu.entries()) row.forEach((v, j) => near(v, cpu[i][j]))
    }
    for (let i = 0; i < 2; i++) {
      near(frames[0].gpu[i][0], 6)
      near(frames[1].gpu[i][0], 1.25)
      near(frames[2].gpu[i][0], 1.25 + 2 * (1 - Math.SQRT1_2) * (1 + 0.25 * Math.SQRT1_2))
      near(frames[3].gpu[i][0], 2 * (1 - Math.SQRT1_2))
      near(frames[4].gpu[i][0], 2 * (1 - 2 ** -0.25))
      assert.deepEqual(frames[5].gpu[i], [0, 0, 0])
      near(frames[6].gpu[i][0], 5 + Math.SQRT2)
      assert.deepEqual(frames[7].gpu[i], frames[0].gpu[i])
    }
  })
