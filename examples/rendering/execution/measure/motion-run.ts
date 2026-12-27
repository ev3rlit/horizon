import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { gardenFrames, type GardenFrames } from './motion-garden'
import { build } from 'esbuild'
import { createRecordingDevice } from '@everlight/rendering/device'
import { withGpuPage } from '../../../../packages/rendering/tools/gpu-page'
import { within } from '../../../../packages/rendering/tools/gpu-guard'
import { sequence, motionScene } from './motion-scene'
import { splitScene, splitTicks } from './motion-shadow'
import { scenes, type Day, type Frame } from './day'
import { nativeFrame } from './resolution'
import type { DeviceInfo } from './page'
const entry = fileURLToPath(new URL('./motion-page.ts', import.meta.url))
const tsconfig = fileURLToPath(new URL('../../tsconfig.joint.json', import.meta.url))
const directory = 'artifacts/motion-03/'
const api = process.argv[2]
const configurations = [
  ['cpu', false],
  ['vertex', false],
  ['cpu', true],
  ['vertex', true],
] as const
const receipt = (key: string) => directory + 'motion-' + key + '.json'
async function record() {
  await build({
    entryPoints: [entry],
    tsconfig,
    bundle: true,
    format: 'esm',
    target: 'es2023',
    write: false,
  })
  for (const compute of [true, false])
    for (const [path, cut] of configurations) {
      const device = createRecordingDevice({ compute })
      const scene = await motionScene(device, path, cut)
      try {
        await scene.open()
        for (const [tick, id] of sequence) await scene.step(tick, id, false)
        for (const label of ['geometry.draw', 'motion.read', 'shadow.cascade0', 'geometry.depth'])
          assert(
            device.commands.some((c) => 'label' in c && c.label?.startsWith(label)),
            label,
          )
      } finally {
        scene.close()
      }
      assert.deepEqual(device.live, [])
      console.log({ compute, path, cut, commands: device.commands.length })
    }
  for (const compute of [true, false])
    for (const path of ['cpu', 'vertex'] as const) {
      const device = createRecordingDevice({ compute })
      const scene = splitScene(device, path)
      try {
        await scene.open()
        for (let tick = 1; tick <= splitTicks; tick++) await scene.step(tick, false)
      } finally {
        scene.close()
      }
      assert.deepEqual(device.live, [])
      console.log({ compute, path, splitTicks })
    }
  const garden: GardenFrames = JSON.parse(
    execFileSync(process.execPath, ['--import', 'tsx', 'examples/motion/garden-capture.ts'], {
      encoding: 'utf8',
      env: { ...process.env, TSX_TSCONFIG_PATH: 'tsconfig.json' },
    }),
  )
  for (const compute of [true, false]) {
    const device = createRecordingDevice({ compute })
    await gardenFrames(device, garden, false)
    assert.deepEqual(device.live, [])
    console.log({ compute, garden: garden.length })
  }
  writeFileSync(
    receipt('record'),
    JSON.stringify({ passed: true, configurations, sequence, splitTicks, garden }),
  )
}
async function run(api: 'webgpu' | 'webgl2') {
  const recorded = JSON.parse(readFileSync(receipt('record'), 'utf8'))
  assert(recorded.passed && recorded.splitTicks === splitTicks && recorded.garden?.length === 6)
  if (api === 'webgl2') assert.equal(JSON.parse(readFileSync(receipt('webgpu'), 'utf8')).passed, true)
  const day: unknown[] = [],
    motion: unknown[] = [],
    splits: unknown[] = [],
    probes: unknown[] = []
  const run = randomUUID()
  const evidence: Record<string, unknown> = {
    api,
    run,
    started: new Date().toISOString(),
    passed: false,
    probes,
    day,
    motion,
    splits,
  }
  const save = () => writeFileSync(receipt(api), JSON.stringify(evidence, null, 2) + '\n')
  try {
    await withGpuPage(
      entry,
      async (page, { browser }) => {
        evidence.browser = browser.version()
        const request = async <T>(name: string, arg: unknown = null, ms = 15000) => {
          evidence.pending = [name, name === 'frameTimings' || name === 'gardenFrames' ? null : arg]
          save()
          const value = await within(name, ms, () =>
            page.evaluate<T>('globalThis.' + name + '(' + JSON.stringify(arg) + ')'),
          )
          evidence.last = evidence.pending
          delete evidence.pending
          return value
        }
        const info = await request<DeviceInfo>('openMeter', [api, run], 25000)
        evidence.device = info
        console.log(info.adapter)
        for (const name of ['field', 'sky', 'cells']) {
          const result = await request<{ passed?: boolean }>('probe', name, 25000)
          if (name === 'cells') assert.equal(result.passed, true)
          probes.push({ name, result })
          evidence.resources = await request('resources')
          console.log(name, 'passed')
        }
        for (const [name, count] of [
          ['base', 1],
          ['base', 7],
          ['half', 31],
          ['base', 31],
          ['base720', 1],
        ] as const) {
          const { width, height } = scenes[name]
          await within('viewport', 15000, () => page.setViewportSize({ width, height }))
          const viewport = await page.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
            dpr: devicePixelRatio,
          }))
          const readyMs = await request<number>('startDay', [name, false], 55000)
          const frames: Frame[] = []
          for (let i = 0; i < count; i++) {
            const last = i === count - 1
            const { data, pixels } = await request<Awaited<ReturnType<Day['next']>>>('advanceDay', [
              last,
              last,
            ])
            nativeFrame(scenes[name], viewport, data)
            assert.equal(data.seq, i)
            assert.equal(data.tick, 2 * i)
            assert.equal(data.revision, 2 * i + 1)
            if (last) assert.equal(Buffer.from(pixels!, 'base64').byteLength, width * height * 4)
            frames.push(data)
            evidence.resources = await request('resources')
          }
          const timings = await request(
            'frameTimings',
            frames.map(({ submissions, idleMs }) => ({ submissions, idleMs })),
          )
          const released = await request('endDay')
          day.push({ name, count, viewport, readyMs, frames, timings, released })
          console.log(name, count, 'passed')
        }
        await within('viewport', 15000, () => page.setViewportSize({ width: 160, height: 90 }))
        for (const [path, cut] of configurations) {
          const frames: unknown[] = []
          motion.push({ path, cut, frames })
          await request('startMotion', [path, cut], 55000)
          for (const frame of sequence) {
            frames.push(await request('motionFrame', frame))
            evidence.resources = await request('resources')
          }
          evidence.resources = await request('endMotion')
          console.log(path, cut ? 'cut' : 'opaque', 'passed')
        }
        for (const path of ['cpu', 'vertex']) {
          const frames: unknown[] = []
          const trace: Record<string, unknown> = { path, frames }
          splits.push(trace)
          await request('startSplits', path, 55000)
          for (let tick = 1; tick <= splitTicks; tick++) frames.push(await request('splitStep', tick))
          trace.released = await request('endSplits')
          console.log(path, 'split shadows passed')
        }
        evidence.garden = await request('gardenFrames', recorded.garden, 15000)
        if (api === 'webgl2') evidence.control = await request('timerControl')
        evidence.finished = await request('finishMeter')
      },
      { gpu: 'profile', viewport: { width: 320, height: 180 }, tsconfig },
    )
    evidence.passed = true
  } catch (error) {
    evidence.error = String(error)
    throw error
  } finally {
    save()
  }
}
mkdirSync(directory, { recursive: true })
if (api === 'record') await record()
else if (api === 'webgpu' || api === 'webgl2') await run(api)
else throw Error('Choose record, webgpu or webgl2')
