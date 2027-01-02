import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { receiverPass } from '../../src/radiance/device-receiver'
import { withGpuPage } from './harness'
import { observe, wall, hit, type Scope } from './radiance-receiver.entry'
const entry = fileURLToPath(new URL('./radiance-receiver.entry.ts', import.meta.url))
test('Reject missing GI surface, stale and foreign shares, double ownership and expired producers', () => {
  const a = observe(0),
    b = observe(1)
  assert.throws(() => receiverPass(a.frame, wall, a.input, { maxBytes: 1 }))
  assert.throws(() => receiverPass(a.frame, wall, { ...a.target, bounce: { window: -1 } }))
  assert.throws(() => receiverPass(a.frame, wall, { ...a.target, hit: { ...hit, face: 5 } }))
  assert.throws(() => receiverPass(a.frame, wall, { ...a.target, gi: a.gi }))
  assert.throws(() => receiverPass(a.frame, { ...wall, normal: [1, 0, 0] }, a.target))
  assert.throws(() => receiverPass(a.frame, wall, { gi: { ...a.gi } }))
  const foreign = a.table.publish({
    version: a.frame.version,
    band: 'other',
    path: 'indirect.diffuse',
    unit: 'W/m^2',
    cells: {},
  })
  assert.throws(() => receiverPass(a.frame, wall, { gi: foreign }))
  const pass = receiverPass(a.frame, wall, a.target)
  assert.throws(() => pass.update(b.frame, { gi: a.gi }))
  pass.guard(a.frame)
  pass.update(b.frame, { gi: b.gi })
  assert.throws(() => pass.guard(a.frame))
  const next = a.open()
  const second = receiverPass(next, wall, { gi: a.gi })
  a.frame.release()
  assert.throws(() => second.guard(next))
  assert.throws(() => second.rasters['radiance.receiver.shares']())
  b.grant.revoke()
  assert.throws(() => pass.guard(b.frame))
  next.release()
  b.frame.release()
})
for (const backend of ['webgpu', 'webgl2'] as const)
  test('G03 real GI v1 addresses and GPU one-bounce irradiance on ' + backend, async (t) => {
    const report = await withGpuPage(entry, (page) =>
      page.evaluate((api) => (globalThis as unknown as Scope).receive(api), backend),
    )
    t.diagnostic(JSON.stringify(report))
    const near = (a: number, b: number) => assert(Math.abs(a - b) < 1e-6, a + ' != ' + b)
    for (const { addresses, gpu, cpu } of report.frames) {
      assert.equal(addresses, 4)
      gpu.forEach((x, i) => near(x, cpu[i]))
      near(gpu[0], gpu[1] + gpu[2])
    }
    const f = report.frames.map((x) => x.gpu)
    assert(f[0][2] > 0)
    near(f[1][2], f[0][2] / 2)
    near(f[2][2], f[0][2])
    assert(f[3][1] > 0)
    assert.equal(f[3][1], f[4][1])
    assert.equal(f[4][2], 0)
    assert.equal(f[4][3], 0)
    assert.deepEqual(f[5], f[3])
    assert.deepEqual(f[6], [0, 0, 0, 1])
    assert.deepEqual(f[7], f[3])
    near(f[8][2], 9.875)
    near(f[8][3], 0.75)
    near(f[9][2], 2)
    near(f[9][3], 0)
    assert.deepEqual(f[10], f[0])
  })
