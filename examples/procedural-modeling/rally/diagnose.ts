import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from '../../../packages/rendering/tools/gpu-page'
import { within, type Api } from '../measure-evidence'
import { checkGpuProcesses } from '../verify-processes'
import { buildId } from './evidence'
import { schedule } from './shots'

type Readings = { sky: number[][]; mirror: number[][]; steps: number[][] }
type Pane = {
  name: string
  width: number
  height: number
  counts: number[]
  ties: number
  overflows: number
}
export function verifyScale(a: number[][], b: number[][]) {
  for (const steps of [a, b]) {
    assert.equal(steps.length, 16)
    for (const [i, [value, linear, display, encoded]] of steps.entries()) {
      assert.equal(value, i ? 2 ** i : 0)
      assert.ok(Number.isFinite(linear) && Number.isFinite(display) && Number.isFinite(encoded))
      if (i) assert.ok(encoded >= steps[i - 1][3] && linear > steps[i - 1][1])
      else assert.equal(linear, 0)
      const c = Math.min(Math.max(display, 0), 1)
      const once = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055
      assert.ok(Math.abs(encoded - once) < 0.001, 'Incorrect sRGB transfer at ' + i)
    }
  }
  for (const [i, [, linear]] of a.entries())
    assert.ok(Math.abs(2 * linear - b[i][1]) < 1e-5, 'Exposure at ' + i)
}

function validate(kind: string, a: Readings, b: Readings) {
  const marker = kind === 'rotated' ? 0 : 2
  for (let i = 0; i < 6; i++) {
    const expected = kind === 'constant' ? [4, 4, 4] : marker === i ? [4, 1, 2] : [1, 2, 4]
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(a.sky[i][c] - expected[c]) < 0.01, 'Axis readback ' + kind + ' ' + i)
      assert.ok(Math.abs(a.mirror[i][c] - expected[c]) < 0.1, 'Filtered axis ' + kind + ' ' + i)
    }
  }
  verifyScale(a.steps, b.steps)
}
export async function diagnose(dir: string, api: Api, sweepOnly = false) {
  if (!['webgl2', 'webgpu'].includes(api)) throw Error('Choose a single device API')
  checkGpuProcesses()
  mkdirSync(dir)
  const save = (key: string, x: unknown) =>
    writeFileSync(join(dir, key + '.json'), JSON.stringify(x, null, 2) + '\n', { flag: 'wx' })
  const build = buildId()
  await withGpuPage(
    fileURLToPath(new URL('./diagnostic-page.ts', import.meta.url)),
    async (page, { browser }) => {
      await page.route('**/lighting/studio.rgba16f.gz', (route) =>
        route.fulfill({
          path: fileURLToPath(new URL('./lighting/studio.rgba16f.gz', import.meta.url)),
          contentType: 'application/octet-stream',
        }),
      )
      const call = <T>(name: string, arg?: unknown) =>
        within(name, name === 'probe' ? 25000 : name === 'start' ? 55000 : 15000, () =>
          page.evaluate<T>('globalThis.' + name + '(' + JSON.stringify(arg ?? null) + ')'),
        )
      const adapter = await call<string>('probe', api)
      assert.ok(adapter && !/software|swiftshader|llvmpipe/i.test(adapter))
      save('device', { build, api, adapter, browser: browser.version() })
      if (sweepOnly) {
        await page.setViewportSize({ width: 1920, height: 1080 })
        for (const kind of ['normal', 'single']) {
          await call('start', kind)
          const frames = []
          for (const job of schedule().filter((j) => j.sweep !== undefined)) {
            const proof = await call<{ frame: number; kind: string }>('check', job)
            const bytes = await page.screenshot({
              path: join(dir, kind + '-' + job.name + '.png'),
              timeout: 15000,
            })
            assert.equal(bytes.readUInt32BE(16), 1920)
            assert.equal(bytes.readUInt32BE(20), 1080)
            frames.push({ ...proof, sha256: createHash('sha256').update(bytes).digest('hex') })
          }
          assert.equal(frames.length, 120)
          save(kind, frames)
          await call('stop')
        }
        await call('release')
        return
      }
      for (const kind of ['constant', 'axes', 'rotated', 'targets']) {
        await call('start', kind)
        const a = await call<Readings>('check')
        if (kind === 'targets') await page.screenshot({ path: join(dir, 'targets.png'), timeout: 15000 })
        const b = await call<Readings>('check')
        await call('stop')
        save(kind, { a, b })
        if (kind !== 'targets') validate(kind, a, b)
        else verifyScale(a.steps, b.steps)
        console.log(kind, a.sky[0])
      }
      await page.setViewportSize({ width: 1920, height: 1080 })
      await call('start', 'vehicle')
      const panes = []
      for (const job of schedule().filter((s) => s.name.startsWith('E'))) {
        const proof = await call<Pane>('check', job)
        save(job.name, proof)
        assert.equal(
          proof.counts.reduce((a, b) => a + b, 0),
          proof.width * proof.height,
        )
        assert.ok(proof.counts[0] < proof.width * proof.height)
        panes.push(proof)
        console.log(proof.name, proof.counts, proof.ties, proof.overflows)
      }
      await call('stop')
      await call('release')
      assert.equal(panes.length, 6)
      assert.ok(
        panes.every((p) => p.ties === 0 && p.overflows === 0),
        'Ambiguous or overflowing glazing',
      )
      save('checked', { api, build, panes })
    },
    { viewport: { width: 960, height: 540 } },
  )
}
if (import.meta.main)
  await diagnose(process.argv[2], process.argv[3] as Api, process.argv[4] === '--sweep')
