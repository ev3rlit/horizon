/** One serialized browser/API/scene. A partial run is charged before its first request. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, existsSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import { withGpuPage } from '../../../../packages/rendering/tools/gpu-page'
import { within } from '../../../../packages/rendering/tools/gpu-guard'
import { apis, jobs, audit, auditFrame, stages, type Api, type Stage } from './grid-audit'
import { record, root, entry, tsconfig, fingerprint, sha } from './grid-record'
import { authorize, guard, done, issued, raw, once, file, read, json, report } from './grid-ledger'
import { scenes, type Day, type Frame } from './day'
import { nativeFrame } from './resolution'
import { traceControl } from './grid-trace'
import type { GridFrame } from './grid-scene'
import type { DeviceInfo } from './page'
import type { TimingBook } from './timing'
const base = 'artifacts/motion-04/'
function power() {
  const read = (arg: string) =>
    execFileSync('pmset', ['-g', arg], { encoding: 'utf8' }).trim().split('\n')
  const source = read('batt')[0]
  assert(source.includes('AC Power'))
  return { source, mode: read('custom').filter((line) => line.includes('powermode')) }
}
type Sky = { evaluations: number; frames: { completed: number }[] }
function skyCheck(sky: Sky) {
  assert.equal(sky.evaluations, 61)
  assert.deepEqual(
    sky.frames.map((r) => r.completed),
    [1, 1, 1, 1, 5, 5],
  )
}
async function preflight(stage: Stage) {
  const bundle = await fingerprint()
  const proof = json(file('record-' + bundle + '.json'))
  assert(proof.release && proof.fingerprintOf === bundle && proof.shaders.length > 0)
  for (const compute of [true, false]) {
    const cells = proof.results.filter(
      (s: { compute: boolean; config: { path: Stage } }) =>
        s.compute === compute && s.config.path === stage,
    )
    assert.equal(cells.length, 4)
    const probe = json(base + 'record.json').probes.find(
      (p: { compute: boolean }) => p.compute === compute,
    )
    assert.deepEqual(
      probe.field.map((p: { cpu: number }) => p.cpu),
      [0.2, 0.8],
    )
    skyCheck(probe.sky)
    const mock = json(base + (compute ? 'compute' : 'fallback') + '.json')
    assert.equal(mock.compute, compute)
    assert(
      mock.runs.length === 2 &&
        mock.runs.every((r: { sequence: unknown[] }) => r.sequence.length === 31),
    )
  }
  assert.equal(json(base + 'cells.json').data.samples, 16)
  for (const name of ['record-tests', 'grid-tests'])
    assert.match(read(base + name + '.log'), /# fail 0\b/)
  return bundle
}
function released(stats: Record<string, number>) {
  for (const k of ['textures', 'buffers', 'framebuffers', 'programs', 'vertexArrays'])
    if (k in stats) assert.equal(stats[k], 0, k)
}
async function run(api: Api, stage: Stage) {
  const bundle = await preflight(stage)
  const id = randomUUID(),
    path = guard(api, stage)
  const charged = authorize(api, stage)
  if (existsSync(path)) throw Error('session already opened')
  const environment = power()
  const evidence: Record<string, unknown> = {
    api,
    stage,
    bundle,
    id,
    environment,
    started: new Date(),
    charged,
    passed: false,
  }
  let began = false
  const save = () => writeFileSync(path, JSON.stringify(evidence) + '\n')
  try {
    await withGpuPage(
      entry,
      async (page, { browser }) => {
        once(path, evidence)
        began = true
        evidence.browser = browser.version()
        async function request<T>(command: string, arg: unknown = null, ms = 15000) {
          evidence.pending = [command, command === 'frameTimings' ? null : arg]
          save()
          const value = await within(command, ms, () =>
            page.evaluate<T>('globalThis.' + command + '(' + JSON.stringify(arg) + ')'),
          )
          evidence.last = evidence.pending
          delete evidence.pending
          return value
        }
        const device = await request<DeviceInfo>('openMeter', [api, id], 25000)
        evidence.device = device
        assert(!device.adapter.fallback && device.isolated)
        const machine = {
          power: environment,
          browser: browser.version(),
          adapter: device.adapter,
          api,
          features: device.features,
        }
        if (stage === 'cpu') once(file(api + '.machine.json'), machine)
        else assert.deepEqual(machine, json(file(api + '.machine.json')))
        console.log(machine.adapter.name, browser.version())
        const probes = []
        for (const name of ['field', 'sky', 'cells']) {
          const result = await request('probe', name, 25000)
          if (name === 'field')
            assert.deepEqual(
              (result as { cpu: number }[]).map((r) => r.cpu),
              [0.2, 0.8],
            )
          if (name === 'sky') skyCheck(result as Sky)
          if (name === 'cells') assert.equal((result as { passed: boolean }).passed, true)
          probes.push({ name, result })
          evidence.resources = await request('resources')
          console.log(name, 'passed')
        }
        const day = []
        for (const [name, count] of [
          ['base', 1],
          ['base', 7],
          ['half', 31],
          ['base', 31],
          ['base720', 1],
        ] as const) {
          const { width, height } = scenes[name]
          await within('viewport', 15000, () => page.setViewportSize({ width, height }))
          const viewport = await within('size', 15000, () =>
            page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })),
          )
          const readyMs = await request<number>('startDay', [name, false], 55000)
          const frames: Frame[] = []
          for (let i = 0; i < count; i++) {
            const last = i === count - 1
            const { data, pixels } = await request<Awaited<ReturnType<Day['next']>>>('advanceDay', [
              last,
              last,
            ])
            nativeFrame(scenes[name], viewport, data)
            assert.deepEqual([data.seq, data.tick, data.revision], [i, 2 * i, 2 * i + 1])
            if (last) assert.equal(Buffer.from(pixels!, 'base64').byteLength, width * height * 4)
            frames.push(data)
            evidence.day = [name, count, i]
            evidence.resources = await request('resources')
          }
          const timings = await request<ReturnType<TimingBook['frame']>[]>(
            'frameTimings',
            frames.map(({ submissions, idleMs }) => ({ submissions, idleMs })),
          )
          const stats = await request<Record<string, number>>('endDay')
          released(stats)
          day.push({ name, count, viewport, readyMs, frames, timings, stats })
          console.log('day', name, count, 'timed', timings.filter((r) => !r.missing).length)
        }
        const prior = file(api + '-' + stage + '-day.json')
        once(prior, { probes, day })
        evidence.day = prior
        for (const [offset, job] of jobs(api, stage).entries()) {
          assert.deepEqual(power(), environment)
          const generation = charged + offset + 1
          once(issued(job), { job, now: new Date(), bundle, key: device.key, generation })
          evidence.current = job.name
          evidence.used = generation
          const setup = await request('openGrid', [job.config, generation], 55000)
          const records: GridFrame[] = []
          for (let tick = 0; tick <= 240; tick++) {
            const row = await request<GridFrame & { resources: unknown }>('gridFrame', tick)
            appendFileSync(raw(job), JSON.stringify(row) + '\n', { flag: tick ? 'a' : 'wx' })
            evidence.resources = row.resources
            auditFrame(job, row, tick)
            records.push(row)
            if (tick % 60 === 0)
              console.log(
                job.name,
                tick,
                row.ms.toFixed(2),
                row.upload.bytes,
                row.timing.missing ?? 'timed',
              )
          }
          const closed = await request<{ resources: Record<string, number> }>('closeGrid')
          released(closed.resources)
          assert.deepEqual(power(), environment)
          const summary = audit(job, records)
          once(done(job), {
            setup,
            closed,
            summary,
            sha256: sha(readFileSync(raw(job))),
            now: new Date(),
          })
          evidence.completed = job.name
          delete evidence.current
          save()
          console.log('done', job.name, summary.ms, summary.bytes, summary.queries)
        }
        if (api === 'webgl2' && stage === 'cpu') {
          evidence.diagnostic = await traceControl(browser, file('control.trace'), () =>
            request('gridControl'),
          )
        }
        const finish = await request<{
          stats: Record<string, number>
          anomalies: Record<string, number>[]
        }>('finishMeter')
        evidence.finished = finish
        released(finish.stats)
        assert(finish.anomalies.every((a) => Object.values(a).every((n) => n === 0)))
      },
      { gpu: 'profile', viewport: { width: 320, height: 180 }, tsconfig },
    )
    evidence.passed = true
  } catch (error) {
    evidence.error = String(error)
    if (!began) once(file('blocked-' + id + '.json'), evidence)
    throw error
  } finally {
    evidence.ended = new Date()
    if (began) save()
  }
}
mkdirSync(root, { recursive: true })
const action = process.argv[2],
  stage = process.argv[3] as Stage
if (action === 'record') await record(stages)
else if (action === 'report') {
  const data = report()
  writeFileSync(file('report.json'), JSON.stringify(data, null, 2) + '\n')
  console.log({
    used: data.used,
    complete: data.complete,
    partial: data.partial,
    decisions: JSON.stringify(data.decisions),
  })
} else {
  if (!apis.includes(action as Api) || !stages.includes(stage))
    throw Error('record | report | <webgpu|webgl2> <cpu|vertex|indexed>')
  await run(action as Api, stage)
}
