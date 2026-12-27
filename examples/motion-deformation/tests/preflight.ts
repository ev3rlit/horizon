/** Shared physical/wide gates for a single sample run, independent of motion-04 performance sweeps. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { within } from '../../../packages/rendering/tools/gpu-guard'
import { withGpuPage } from '../../../packages/rendering/tools/gpu-page'

const path = (file: string) => fileURLToPath(new URL(file, import.meta.url))
const entry = path('../../rendering/execution/measure/page.ts')
const tsconfig = path('../../rendering/tsconfig.joint.json')
const runs = [
  ['base', 1, 320, 180],
  ['base', 7, 320, 180],
  ['half', 31, 160, 90],
  ['base', 31, 320, 180],
  ['base720', 1, 1280, 720],
] as const

interface Field {
  cpu: number
}
interface Sky {
  evaluations: number
  frames: { completed: number }[]
}
type DeviceInfo = { isolated: boolean; adapter: { fallback: boolean; name: string }; features: string[] }
type Frame = {
  seq: number
  tick: number
  revision: number
  renderSize: number[]
  outputSize: number[]
  submissions: number[]
  idleMs: number
}
function checkField(probe: Field[]) {
  assert.deepEqual(
    probe.map((row) => row.cpu),
    [0.2, 0.8],
  )
}
function checkSky(probe: Sky) {
  assert.equal(probe.evaluations, 61)
  assert.deepEqual(
    probe.frames.map((r) => r.completed),
    [1, 1, 1, 1, 5, 5],
  )
}

/** Validate the browser bundle and both recording-device paths before attempting hardware. */
export async function recordPreflight() {
  await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    tsconfig,
    target: 'es2023',
  })
  const directory = path('../../../artifacts/motion-world/record-' + randomUUID() + '/')
  function run(name: string, mode: string, ...args: string[]) {
    const file = directory + name + '.json'
    execFileSync(
      process.execPath,
      ['--import', 'tsx', path('../../rendering/execution/measure/run.ts'), mode, file, ...args],
      {
        cwd: path('../../../'),
        env: { ...process.env, TSX_TSCONFIG_PATH: tsconfig },
        timeout: 55000,
      },
    )
    return JSON.parse(readFileSync(file, 'utf8'))
  }
  const { probes } = run('probes', 'record')
  assert.deepEqual(
    probes.map((p: { compute: boolean }) => p.compute),
    [true, false],
  )
  for (const probe of probes) {
    checkField(probe.field)
    checkSky(probe.sky)
  }
  assert.equal(run('cells', 'cells').data.samples, 16)
  for (const name of ['compute', 'fallback']) {
    const mock = run(name, 'mock', 'base', '1', name)
    assert.equal(mock.compute, name === 'compute')
    assert.deepEqual(
      mock.runs.map((r: { sequence: unknown[] }) => r.sequence.length),
      [31, 31],
    )
  }
  return directory
}

let recorded: Promise<string> | undefined
/** One guarded browser, one hardware adapter, one active scene. Never retry failed probes. */
export async function preflight(api: 'webgpu' | 'webgl2') {
  const record = await (recorded ??= recordPreflight())
  return withGpuPage(
    entry,
    async (page, { browser }) => {
      const call = <T>(name: string, args: unknown = null, ms = 15000) =>
        within(name, ms, () => page.evaluate<T>('globalThis.' + name + '(' + JSON.stringify(args) + ')'))
      const device = await call<DeviceInfo>('openMeter', [api, randomUUID()], 25000)
      assert(!device.adapter.fallback && device.isolated)
      console.log(api, device.adapter.name, browser.version())
      const field = await call<Field[]>('probe', 'field', 25000)
      checkField(field)
      const sky = await call<Sky>('probe', 'sky', 25000)
      checkSky(sky)
      const cells = await call<{ passed: boolean; samples: number }>('probe', 'cells', 25000)
      assert.equal(cells.passed, true)
      assert.equal(cells.samples, 16)
      const day = []
      for (const [name, count, width, height] of runs) {
        await within('viewport', 15000, () => page.setViewportSize({ width, height }))
        const viewport = await within('size', 15000, () =>
          page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]),
        )
        assert.deepEqual(viewport, [width, height, 1])
        const readyMs = await call<number>('startDay', [name, false], 55000)
        const timings = []
        for (let i = 0; i < count; i++) {
          const last = i === count - 1
          const { data, pixels } = await call<{ data: Frame; pixels?: string }>('advanceDay', [
            last,
            last,
          ])
          assert.deepEqual([data.seq, data.tick, data.revision], [i, 2 * i, 2 * i + 1])
          assert.deepEqual(data.renderSize, [width, height])
          assert.deepEqual(data.outputSize, [width, height])
          if (last) assert.equal(Buffer.from(pixels!, 'base64').byteLength, width * height * 4)
          timings.push({ submissions: data.submissions, idleMs: data.idleMs })
        }
        const samples = await call<{ missing?: string }[]>('frameTimings', timings)
        const stats = await call<Record<string, number>>('endDay')
        for (const key of ['textures', 'buffers', 'framebuffers', 'programs', 'vertexArrays']) {
          if (key in stats) assert.equal(stats[key], 0, key)
        }
        day.push({
          name,
          count,
          viewport,
          readyMs,
          stats,
          missing: samples.filter((s) => s.missing).length,
          timingSamples: samples,
        })
        console.log(api, name, count, 'passed')
      }
      const finished = await call('finishMeter')
      return { api, browser: browser.version(), device, record, field, sky, cells, day, finished }
    },
    { gpu: 'profile', viewport: { width: 320, height: 180 }, tsconfig },
  )
}
