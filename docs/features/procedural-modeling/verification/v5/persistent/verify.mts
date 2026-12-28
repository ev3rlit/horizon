// Record with --record <name> <run-directory> <version...> or verify archived
// reports, native input traces, observer frames and CSVs with no device access.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync, gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'
import {
  evaluateGestures,
  schedule,
  type Gesture,
} from '../../../../../../examples/procedural-modeling/pickup/comparison-v5.ts'
import { visibleRevision } from '../../../../../../examples/procedural-modeling/rally/observation.ts'
import { percentile } from '../../../../../../examples/procedural-modeling/pickup/results.ts'

const here = fileURLToPath(new URL('.', import.meta.url))
const file = (name: string) => join(here, 'data', name)
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const read = (name: string) => JSON.parse(readFileSync(name, 'utf8'))
const unpack = (name: string) => JSON.parse(gunzipSync(readFileSync(file(name + '.json.gz'))).toString())
const [action, label, directory, ...versions] = process.argv.slice(2)
const log = action === '--check' ? console.error : console.log
const names = ['example-webgl2', 'editor-webgl2', 'example-webgpu', 'editor-webgpu']
const initial = {
  v4: '6493ad430d8f03e27d0adde7c145d78fe14283d5',
  v5: '5b5f454d9a917a0a8ad2fed89d6eb849b14ddcdc',
}

function released(memory: { handles: number; live: Record<string, number> }) {
  assert.equal(memory.handles, 0)
  assert.ok(Object.values(memory.live).length && Object.values(memory.live).every((n) => n === 0))
}

const observer = read(join(here, 'observer', 'report.json'))
assert.equal(observer.phase, 'complete')
assert.equal(observer.info.head, initial.v5)
released(observer.resources)
assert.equal(observer.frames.length, 4)
for (const [i, row] of observer.frames.entries()) {
  const other = observer.frames[i - (i % 2)].data
  assert.equal(row.samples.length, 32)
  assert.ok(row.data.matte)
  assert.equal(row.data.name, ['side', 'side-clay-long', 'rear', 'rear-clay-long'][i])
  assert.deepEqual(row.data.cam, other.cam)
  assert.deepEqual(row.data.input, { ...other.input, bedLength: i % 2 ? 2080 : 1580 })
  assert.equal(digest(readFileSync(join(here, 'observer', row.data.name + '.png'))), row.sha256)
}
const calibration = unpack('calibration')
const pilot: Gesture[] = calibration.flatMap((r: any) => r.trace)
assert.equal(pilot.length, 48)
assert.equal(pilot.filter((r) => r.inputs.at(-1)!.at > r.up).length, 32)
for (const { report } of calibration) {
  assert.equal(report.phase, 'complete')
  released(report.released)
}

function collect(version: string) {
  const root = join(directory, version)
  const profile = read(join(root, 'profile.json'))
  const runs = names.map((name) => {
    const dir = join(root, name)
    const report = read(join(dir, 'report.json'))
    const trace: Gesture[] = read(join(dir, 'trace.json'))
    for (const key of ['preview', 'detail', 'extended', 'restored']) {
      const bytes = readFileSync(join(dir, key + '.png'))
      assert.equal(digest(bytes), report[key].sha256)
      if (key === 'preview' || key === 'detail')
        assert.equal(visibleRevision(PNG.sync.read(bytes)), report[key].revision)
    }
    return { report, trace }
  })
  return { version, profile, runs }
}
type Version = ReturnType<typeof collect>
function verify(batch: Version[], base: Version) {
  const header =
    'started,build,host,api,drag,mm,inputs,previews,p95_ms,all_p95_ms,release_ms,first_second,wait_p95,build_p95,submit_p95,boundary_p95,release_wait,release_build,release_submit,release_boundary,pointer_ms,dispatch_jitter_ms,meshes,handles,live_bytes,peak_vehicle_bytes,peak_shared_bytes,pass'
  const rows: string[] = []
  const baseline = base.runs[0]
  const model = (batch.find((v) => v.version === 'v5') ?? unpack('initial')[1]).profile
  const slots = new Set()
  const first = baseline.report
  const reference = first['warm-1580']
  assert.equal(base.version, 'v4')
  assert.equal(base.profile.revision, initial.v4)
  assert.notEqual(first['warm-2080'].hash, reference.hash)
  assert.equal(first.fixture.dpr, 1)
  assert.equal(first.fixture.hidden, false)
  assert.deepEqual([first.fixture.width, first.fixture.height], [1198, 854])
  for (const { version, profile: cpu, runs } of batch) {
    assert.ok(!slots.has(version))
    slots.add(version)
    assert.equal(runs.length, names.length)
    assert.equal(cpu.portable, version !== 'v4')
    assert.equal(cpu.node, base.profile.node)
    if (cpu.portable) {
      assert.equal(cpu.sha256, model.sha256)
      assert.equal(cpu.bytes, model.bytes)
    }
    if (version === 'v4' || version === 'v5') assert.equal(cpu.revision, initial[version])
    assert.equal(cpu.times.preview.length, 300)
    assert.equal(cpu.times.detail.length, 6)
    const requests = Array.from({ length: 6 }, (_, i) =>
      schedule(i % 2 ? 2080 : 1580, i % 2 ? 1580 : 2080).slice(1),
    ).flat()
    assert.equal(cpu.requests.length, requests.length)
    for (const [i, request] of requests.entries()) {
      const r = cpu.requests[i]
      assert.equal(r.preview, request.type === 'mouseMoved')
      assert.equal(r.value, request.value)
      assert.ok(Array.isArray(r.rebuilt))
    }
    log(
      version,
      cpu.revision.slice(0, 8),
      cpu.bytes,
      'bytes, CPU preview p95',
      percentile(cpu.times.preview).toFixed(1),
    )
    for (const [j, { report: r, trace }] of runs.entries()) {
      assert.equal(r.host + '-' + r.api, names[j])
      assert.equal(r.revision, cpu.revision)
      assert.ok(r.measure)
      assert.equal(r.phase, 'complete')
      assert.equal(r.ready.api, r.api === 'webgpu' ? 'WebGPU' : 'WebGL 2')
      assert.equal(r.ready.adapter, base.runs[j].report.ready.adapter)
      assert.ok(!/swiftshader|llvmpipe|software/i.test(r.ready.adapter))
      assert.deepEqual(r.build, runs[j % 2].report.build)
      assert.equal(r.chrome, first.chrome)
      assert.deepEqual(r.fixture, first.fixture)
      assert.equal(r.initial.digest, observer.env)
      assert.equal(r.initial.hash, reference.hash)
      for (const goal of [1580, 2080]) assert.equal(r['warm-' + goal].hash, first['warm-' + goal].hash)
      assert.ok(r.preview.revision > 0 && r.detail.revision > r.preview.revision)
      assert.equal(r.extended.state.bed, '2080')
      assert.equal(r.restored.state.bed, '1580')
      released(r.released)
      const { stats, stable, passed, worst } = evaluateGestures(trace)
      assert.ok(stable)
      for (const [i, s] of stats.entries()) {
        const warm = r['warm-' + s.bed],
          end = r['result-' + i]
        assert.equal(end.hash, warm.hash)
        assert.equal(end.digest, observer.env)
        assert.deepEqual(end.memory.live, warm.memory.live)
        assert.equal(end.memory.handles, warm.memory.handles)
        assert.equal(s.handles, warm.memory.handles)
        assert.equal(
          s.bytes,
          Object.values<number>(warm.memory.live).reduce((a, b) => a + b, 0),
        )
        for (const frame of trace[i].display) {
          assert.equal(frame.meshes, 107)
          assert.equal(frame.handles, s.handles)
          assert.equal(frame.bytes, s.bytes)
          assert.deepEqual(frame.camera, baseline.trace[0].display[0].camera)
          assert.deepEqual(frame.size, [r.fixture.width, r.fixture.height])
          assert.deepEqual(frame.input.values, {
            ...observer.frames[0].data.input,
            bedLength: frame.input.values.bedLength,
          })
        }
        const round = (n: unknown) => (typeof n === 'number' && !Number.isInteger(n) ? n.toFixed(3) : n)
        rows.push(
          [
            r.started,
            version,
            r.host,
            r.api,
            i + 1,
            s.bed,
            s.inputs,
            s.shown,
            s.p95,
            s.allP95,
            s.release,
            s.firstSecond,
            ...(s.breakdown ? Object.values(s.breakdown) : [null, null, null, null]),
            ...Object.values(s.detail),
            s.pointerMs,
            s.jitter,
            s.meshes,
            s.handles,
            s.bytes,
            r.released.peakVehicleBytes,
            r.released.sharedBytes,
            s.passed,
          ]
            .map(round)
            .join(','),
        )
      }
      // The first visible preview can have a different cost from a drag's
      // p95. Missing previews are never substitutes for zero-cost builds.
      const assembly = trace.map((g) => {
        const f = g.display.find((frame) => frame.input.preview)
        return f && f.built - f.started
      })
      function worstMs(values: (number | undefined)[]) {
        return values.every((v) => v !== undefined) ? Math.max(...values).toFixed(1) : 'n/a'
      }
      log(
        ' ',
        names[j],
        passed ? 'PASS' : 'FAIL',
        stats.filter((s) => s.passed).length + '/6',
        ...Object.values(worst).map((v) => (v === null ? 'n/a' : v.toFixed(1))),
        'first build',
        worstMs(assembly),
        'build p95',
        worstMs(stats.map((s) => s.breakdown?.build)),
      )
    }
  }
  return [header, ...rows.sort(), ''].join('\n')
}
if (action) {
  assert.ok(['--record', '--check'].includes(action) && /^[a-z0-9-]+$/.test(label))
  assert.deepEqual(versions, label === 'initial' ? ['v4', 'v5'] : [label])
  const batch = versions.map(collect)
  const csv = verify(batch, label === 'initial' ? batch[0] : unpack('initial')[0])
  if (action === '--check') {
    process.stdout.write(csv)
  } else {
    writeFileSync(file(label + '.json.gz'), gzipSync(JSON.stringify(batch), { level: 9 }), {
      flag: 'wx',
    })
    writeFileSync(file(label + '.csv'), csv, { flag: 'wx' })
  }
} else {
  const base = unpack('initial')[0]
  for (const f of readdirSync(file('')).filter(
    (f) => f.endsWith('.json.gz') && f !== 'calibration.json.gz',
  )) {
    const key = f.slice(0, -8)
    const batch = unpack(key)
    assert.deepEqual(
      batch.map((v: Version) => v.version),
      key === 'initial' ? ['v4', 'v5'] : [key],
    )
    assert.equal(verify(batch, base), readFileSync(file(key + '.csv'), 'utf8'))
    if (key === 'b3') {
      for (const [host, frame] of [
        ['editor-webgl2', 'extended'],
        ['example-webgpu', 'restored'],
      ]) {
        const png = readFileSync(file(key + '-' + host + '-' + frame + '.png'))
        assert.equal(digest(png), batch[0].runs[names.indexOf(host)].report[frame].sha256)
      }
    }
  }
}
