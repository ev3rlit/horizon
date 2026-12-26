import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { withGpuPage, type Page } from './harness'
import type { WebGPUTests } from './webgpu.entry'

const entry = fileURLToPath(new URL('webgpu.entry.ts', import.meta.url))
const near = (actual: readonly number[], expected: readonly number[], tolerance = 1e-3) => {
  assert.equal(actual.length, expected.length, `${actual} should be ${expected}`)
  actual.forEach((value, i) =>
    assert.ok(Math.abs(value - expected[i]) <= tolerance, `${actual} should be ${expected}`),
  )
}
const call = <K extends keyof WebGPUTests>(page: Page, name: K, input?: string) =>
  page.evaluate(
    ([key, value]) =>
      (globalThis as unknown as { tests: Record<string, (input?: string) => unknown> }).tests[key!](
        value,
      ),
    [name as string, input],
  ) as ReturnType<WebGPUTests[K]>

test('The WebGPU device', { timeout: 240_000 }, async (t) => {
  await withGpuPage(entry, async (page) => {
    // The second round is what the weakest conforming GPU offers.
    for (const features of ['all', 'core'] as const)
      await t.test(`with ${features} features`, async (t) => {
        await call(page, 'use', features)
        await t.test('reports what every format can really do', async () => {
          const report = await call(page, 'capabilities')
          assert.deepEqual(report.wrong, [])
          assert.ok(
            ['compute', 'indirect', 'reversedDepth'].every((name) =>
              report.supports.includes(name as never),
            ),
          )
          if (features === 'core') {
            assert.ok(
              !report.supports.includes('timestamps') && !report.supports.includes('floatFilter'),
            )
            assert.deepEqual([report.limits.textureSize, report.limits.colorBytes], [8192, 32])
          }
        })

        await t.test('writes volumes and arrays from compute and filters a volume', async () => {
          const { slice, layer, shown } = await call(page, 'compute')
          assert.deepEqual(slice, [3, 3, 2, 1])
          assert.deepEqual(layer, [1, 2, 1, 1, 2, 2, 1, 1])
          near(shown, [1.5, 1.5, 1.5, 1, 0, 0, 0, 1], 0.02)
        })

        await t.test(
          'takes workgroup counts and draw arguments from a buffer the GPU wrote',
          async () => {
            assert.deepEqual(await call(page, 'indirectCompute'), { sum: [5], color: [1, 2, 3, 4] })
          },
        )

        await t.test('draws indexed instances with reversed depth, rows from the top', async () => {
          const { color, depth, part, blends } = await call(page, 'drawing')
          assert.deepEqual(color, [1, 0, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1])
          assert.deepEqual(depth, [0.75, 0.25, 0.25, 0.25])
          assert.deepEqual(part, { width: 1, height: 1, channels: 1, data: [0.25] })
          // Source (0.5, 2, 0, 0.5) onto (1, 1, 1, 0.25).
          assert.deepEqual(blends, {
            add: [1.5, 3, 1, 0.75],
            over: [0.75, 1.5, 0.5, 0.625],
            premultiplied: [1, 2.5, 0.5, 0.625],
            multiply: [0.5, 2, 0, 0.125],
            min: [0.5, 1, 0, 0.25],
            max: [1, 2, 1, 0.5],
          })
        })

        await t.test('gives every record of an indirect draw its own index', async () => {
          // Records 5 to 604 lie in three blocks of 256 indices.
          assert.deepEqual(await call(page, 'indirect'), { wrong: [], groups: 3 })
        })

        await t.test('keeps the order of passes, uploads and releases within a frame', async () => {
          const { wrong, seen, texture, submissions, timing } = await call(page, 'ordering')
          assert.deepEqual(wrong, [])
          assert.deepEqual(seen, [10, 20])
          assert.deepEqual(texture, [20, 1])
          // One for each upload that commands were waiting to see the old content of.
          assert.equal(submissions, 3)
          assert.deepEqual(timing, ['draw t1', 'draw t2', 'draw t3'])
        })

        await t.test('renders to and reads from single mips, faces and slices', async () => {
          const { second, last, faces, slice, copied } = await call(page, 'subresources')
          assert.deepEqual(
            second.flatMap((value, i) => (value === 3 ? [i] : [])),
            [(2 * 4 + 3) * 4],
          )
          assert.deepEqual(last.slice(0, 1), [3])
          assert.deepEqual(faces, [2, 5])
          assert.equal(slice, 3)
          assert.deepEqual(copied, [0, 3, 5, 0])
        })

        await t.test('reads a part of every format back as a shader would see it', async () => {
          const { formats, idle } = await call(page, 'readback')
          const color = {
            r8unorm: [0.25, 0, 0, 1],
            rg8unorm: [0.25, 0.5, 0, 1],
            r16float: [0.25, 0, 0, 1],
            rg16float: [0.25, 0.5, 0, 1],
            r32float: [0.25, 0, 0, 1],
            rg32float: [0.25, 0.5, 0, 1],
            r32uint: [1, 0, 0, 1],
            rg32uint: [1, 2, 0, 1],
            rgba32uint: [1, 2, 3, 200],
            rgba8uint: [1, 2, 3, 200],
            depth32float: [0.25],
            depth16unorm: [0.25],
          } as Record<string, number[]>
          assert.equal(Object.keys(formats).length, 17)
          for (const [format, [width, height, channels, ...values]] of Object.entries(formats)) {
            assert.deepEqual(
              [width, height, channels],
              [2, 1, format.startsWith('depth') ? 1 : 4],
              format,
            )
            near(values, color[format] ?? [0.25, 0.5, 1, 0.75], format === 'rgb10a2unorm' ? 0.09 : 0.004)
          }
          // Depth is copied as a whole and needs a larger buffer than one row of colour.
          assert.equal(idle, 2)
        })

        await t.test('reuses bind groups and drops them with their resources', async () => {
          const { steady, used, after, released } = await call(page, 'caches')
          assert.deepEqual(steady.slice(2), Array(18).fill(3))
          assert.deepEqual([used.textures, used.buffers, used.layouts], [2, 0, 2])
          assert.equal(after, 1)
          assert.equal(released, 'render.released')
        })

        await t.test('keeps earlier parts of a target and samples the depth it tests', async () => {
          const { parts, compared } = await call(page, 'parts')
          assert.deepEqual(parts, [1, 2])
          assert.deepEqual(compared, [1, 0, 0, 1])
        })
      })

    await t.test('names the module and line of a mistake and reports GPU errors', async () => {
      const faults = await call(page, 'faults')
      assert.equal(faults.compile.code, 'render.program')
      assert.deepEqual(faults.compile.path, ['material.sand', 42])
      assert.match(faults.compile.message, /colour/)
      assert.equal(faults.unlisted.code, 'render.pipeline')
      assert.deepEqual(faults.unlisted.path, ['unlisted'])
      assert.equal(faults.missingEntry.code, 'render.programEntry')
      assert.equal(faults.healthy.code, 'nothing', faults.healthy.message)
      assert.equal(faults.late.code, 'render.gpu')
      assert.match(faults.late.message, /draw target/)
      assert.equal(faults.cleared.code, 'nothing')
      assert.equal(faults.same.code, 'render.textureSize')
      assert.equal(faults.uncaught.code, 'render.gpu')
    })

    await t.test('ends pending work when it is lost or disposed', async () => {
      assert.deepEqual(await call(page, 'loss'), {
        pending: 'render.deviceLost',
        reason: 'Device was destroyed.',
        begin: 'render.deviceLost',
        dropped: 'render.deviceLost',
        disposed: 'disposed',
        closed: 'render.deviceLost',
        again: true,
      })
    })

    await t.test('shows display encoded values on the canvas, opaque and upright', async () => {
      const { same, scaled, timing } = await call(page, 'present')
      const corners = [
        [0, 0, 51, 255],
        [128, 0, 51, 255],
        [0, 255, 51, 255],
        [128, 255, 51, 255],
      ]
      same.forEach((color, i) => near(color, corners[i], 1))
      scaled.forEach((color, i) => near(color, corners[i], 1))
      assert.deepEqual(timing, ['draw target', 'present'])
      const shot = PNG.sync.read(await page.screenshot({ clip: { x: 0, y: 0, width: 64, height: 32 } }))
      near([...shot.data.subarray(0, 4)], corners[0], 2)
      near([...shot.data.subarray((31 * 64 + 63) * 4, (31 * 64 + 63) * 4 + 4)], corners[3], 2)
    })

    await t.test('leaves times empty instead of guessing them without a GPU clock', async () => {
      await call(page, 'use', 'core')
      const { last, newest } = await call(page, 'timing')
      assert.equal(last.gpu, null)
      assert.deepEqual(
        last.passes.map((pass) => pass.milliseconds),
        [null, null],
      )
      assert.equal(newest, 19)
      await call(page, 'use', 'all')
    })

    await t.test('measures passes with the GPU clock', async (t) => {
      const { samples, last, newest, rejected } = await call(page, 'timing')
      t.diagnostic(JSON.stringify({ samples, last, newest, rejected }))
      assert.deepEqual(
        last.passes.map((pass) => pass.label),
        ['cheap', 'heavy'],
      )
      assert.ok(last.gpu! > 0)
      for (const { gpu, wall } of samples) assert.ok(gpu === null || gpu <= wall + 0.35)
      assert.ok(last.gpu! <= last.passes.reduce((sum, pass) => sum + pass.milliseconds!, 0) + 1e-6)
      assert.ok(newest! >= 8)
    })
  })
})
