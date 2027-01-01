import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { planeScreenPass } from '../../src/radiance/device-screen'
import { analytic, compare } from '../../tools/radiance-film'
import { withGpuPage } from './harness'
import { lab, pose, type ScreenHost } from './radiance-screen.entry'

const entry = fileURLToPath(new URL('./radiance-screen.entry.ts', import.meta.url))
test('Plane screen binds its receiver and rejects stale, oversized, or unsupported submissions', () => {
  const { screen, tiles, source, grant } = lab()
  try {
    for (const options of [
      { maxBytes: 1 },
      { depth: NaN },
      { channel: 'unknown' },
      { band: 'other' },
      { width: 0 },
      { halfBlocker: 0.2 },
      { hits: screen.hits.toReversed() },
    ])
      assert.throws(() => planeScreenPass(source, tiles, { ...screen, ...options }))
    const pass = planeScreenPass(source, tiles, screen)
    const first = pass.expose(pose(0))
    assert.equal(pass.addresses, 45)
    assert.throws(() => pass.expose(first))
    assert.throws(() => pass.expose({ ...pose(1), gain: -1 }))
    assert.throws(() => pass.expose({ ...pose(1), shift: 2 }))
    assert.throws(() => pass.expose({ ...pose(1), shutterDepth: 6 }))
    pass.guard(first)
    const last = pass.expose(pose(1))
    assert.throws(() => pass.guard(first))
    assert.throws(() => pass.guard({ ...last }))
    pass.guard(last)
    grant.revoke()
    assert.throws(() => pass.guard(last))
    assert.throws(() => pass.expose(pose(2)))
  } finally {
    source.release()
  }
})

type Host = ScreenHost & { session: Awaited<ReturnType<ScreenHost['openScreen']>> }
const base = { shift: 0.1713, shutter: -0.6703, gain: 1, gi: true, reverse: false }
const changes = [{}, { gi: false }, { reverse: true }, { shutter: 0.3871 }, { gain: 0 }, {}]
const ids = Array.from(
  { length: 3600 },
  (_, i) => (24 * Math.floor(i / 80) + 12) * 1920 + 24 * (i % 80) + 12,
)
for (const api of ['webgpu', 'webgl2'] as const)
  test('Integrate FHD directional planes, GI, shutter and blackout on ' + api, async (t) => {
    await withGpuPage(entry, async (page) => {
      await page.evaluate(async (api) => {
        const host = globalThis as unknown as Host
        host.session = await host.openScreen(api, true)
      }, api)
      try {
        const records = []
        for (const [tick, change] of changes.entries()) {
          const result = await page.evaluate(
            async ({ tick, override, ids }) => {
              const { session } = globalThis as unknown as Host
              const perf = session.draw(tick, override)
              return { perf, ...(await session.capture(ids)) }
            },
            { tick, override: { ...base, ...change }, ids },
          )
          const { input, pixels, sums, error, perf } = result
          if (!tick && process.env.EVERLIGHT_SCREEN_DIR) {
            const folder = process.env.EVERLIGHT_SCREEN_DIR
            await mkdir(folder, { recursive: true })
            const buffers = []
            for (let start = 0; start < 1920 * 1080 * 16; start += 1024 * 1024) {
              const data = await page.evaluate(
                (start) => (globalThis as unknown as Host).session.chunk(start),
                start,
              )
              buffers.push(Buffer.from(data, 'base64'))
            }
            const image = Buffer.concat(buffers)
            assert.equal(image.length, 1920 * 1080 * 16)
            await writeFile(join(folder, api + '.f32'), image)
            await writeFile(join(folder, api + '.json'), JSON.stringify(input))
          }
          const ref = analytic(input, 1920, 1080, ids)
          const check = compare(ref, new Float32Array(pixels), 1920, 1080, ids)
          t.diagnostic(
            JSON.stringify({
              tick,
              sums,
              error,
              perf,
              max: check.total.max,
              over: [check.direct, check.indirect, check.specular, check.total].map(
                (x) => x.overTolerance,
              ),
            }),
          )
          assert.equal(result.addresses, 45)
          assert(error < 1e-6)
          assert(tick ? perf.uploadBytes === 32 : perf.uploadBytes >= 131072 * 4)
          for (const layer of [check.direct, check.indirect, check.specular, check.total])
            assert.equal(layer.overTolerance, 0)
          records.push(result)
        }
        const [a, off, reverse, moved, black, last] = records
        assert(a.sums[1] > 0)
        assert.equal(off.sums[1], 0)
        assert.equal(a.sums[0], off.sums[0])
        assert.equal(a.sums[2], off.sums[2])
        assert.equal(a.sums[2], reverse.sums[2])
        assert(a.pixels.some((x, i) => i % 4 === 2 && x !== reverse.pixels[i]))
        assert.notEqual(a.sums[0], moved.sums[0])
        assert.deepEqual(black.sums, [0, 0, 0, 0])
        assert.deepEqual(a.sums, last.sums)
        assert.deepEqual(a.pixels, last.pixels)
        const probe = await page.evaluate(
          async ({ api, base, ids }) => {
            const host = globalThis as unknown as Host
            const points = [960 + 540 * 1920, 480 + 540 * 1920]
            host.session.draw(6, { ...base, shift: 0, shutter: 0, shutterDepth: 0.4 })
            const closed = await host.session.capture(points)
            host.session.draw(7, { ...base, shift: 0, shutter: -5, shutterDepth: 0.4 })
            const open = await host.session.capture(points)
            host.session.dispose()
            host.session = await host.openScreen(api, true, 'summaries')
            const perf = host.session.draw(0, base)
            const compact = await host.session.capture(ids)
            return { closed: closed.pixels, open: open.pixels, perf, compact }
          },
          { api, base, ids },
        )
        assert.deepEqual(probe.closed.slice(0, 4), [0, 0, 0, 0])
        assert(probe.open.slice(0, 4).every((x) => x > 0))
        assert.deepEqual(probe.closed.slice(4), probe.open.slice(4))
        assert.deepEqual(probe.compact.pixels, a.pixels)
        assert.deepEqual(probe.compact.sums, a.sums)
        assert.equal(a.perf.uploadBytes - probe.perf.uploadBytes, 4 * (131072 - 64))
        t.diagnostic(JSON.stringify({ closed: probe.closed, open: probe.open, compact: probe.perf }))
      } finally {
        await page.evaluate(() => (globalThis as unknown as Host).session.dispose())
      }
    })
  })

test('Unsupported blockers, GI paths and nonuniform mirror pages must refine or fail', () => {
  for (const options of [{ lampDepth: 2 }, { blocked: true }, { nonuniform: true }]) {
    const { source, tiles, screen, grant } = lab(options)
    try {
      assert.throws(
        () => planeScreenPass(source, tiles, screen),
        /GI panel|static occluder|nonuniform mirror/,
      )
    } finally {
      source.release()
      grant.revoke()
    }
  }
})
