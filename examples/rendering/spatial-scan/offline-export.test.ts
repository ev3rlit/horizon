import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { test, type TestContext } from 'node:test'
import { render } from '@everlight/rendering'
import { digest } from 'everlight-engine/cinematic/data'
import { freezeFrame } from '@everlight/rendering/offline'
import { verify } from '@everlight/cinematic-production/node'
import { amberPrint, printLook } from './print-look'
import { exportScan, type ScanExport } from './offline-export'

function testOutput(t: TestContext): ScanExport {
  const destination = mkdtempSync(join(tmpdir(), 'everlight-scan-'))
  t.after(() => rmSync(destination, { recursive: true, force: true }))
  return { destination, mode: 'still', view: 'desert', size: [2, 1], spp: 1 }
}
type Source = NonNullable<Parameters<typeof exportScan>[1]>
const sky: Source = (_shot, { time, frame, shutter, size }) =>
  freezeFrame(
    {
      document: render.define('uniform'),
      world: {
        id: 'constant',
        revision: 1,
        meshes: [],
        surfaces: [],
        instances: [],
        textures: [],
        lights: [],
        environment: {},
      },
      camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.01, fov: 0.6 },
    },
    { time, frame, shutter, size, sky: { horizon: [128, 64, 32], zenith: [128, 64, 32] } },
  )
test('a still keeps the linear photographic exposure and RGB preview without creating a movie or audio', async (t) => {
  const options = { ...testOutput(t), checkpoint: true }
  const result = await exportScan(options, (shot, observation) => {
    assert.equal(observation.time, 7.68)
    assert.equal(observation.travel, 0)
    return sky(shot, observation)
  })
  assert.equal(result.paths, 2)
  assert.ok('image' in result && result.image)
  assert.equal(readFileSync(result.image).toString('ascii', 1, 4), 'PNG')
  const folder = dirname(result.manifest)
  assert.equal(existsSync(join(folder, 'audio.wav')), false)
  const manifest = JSON.parse(readFileSync(result.manifest, 'utf8'))
  const radiance = manifest.files.find((file: { name: string }) => file.name === 'radiance')
  assert.equal(readFileSync(join(folder, radiance.digest + '.bin')).readDoubleLE(), 128)
  const resumed = await exportScan({ ...options, resume: true, spp: 3 }, sky)
  assert.equal(resumed.paths, 4)
  await assert.rejects(
    exportScan({ ...options, resume: true, spp: 4, seed: 4 }, sky),
    /Incompatible accumulation key/,
  )
})
test('an isolated shutter uses absolute time, clips at a cut, and never resumes with different cuts', async (t) => {
  for (const cut of [false, true]) {
    const opts: ScanExport = {
      ...testOutput(t),
      mode: 'sequence',
      start: 184,
      frames: 1,
      samples: 4,
      review: true,
      cuts: cut ? [184] : [],
    }
    const result = await exportScan(opts, sky)
    const offsets = cut ? [1, 3] : [-3, -1, 1, 3]
    assert.equal(result.paths, 2 * offsets.length)
    const { data } = JSON.parse(
      readFileSync(join(dirname(result.manifest), 'frames', '0184.linear.json'), 'utf8'),
    )
    assert.equal(data.frame, 184)
    assert.equal(data.pcmCalls, 1)
    assert.deepEqual(
      data.samples,
      offsets.map((dt) => ({ time: (184 * 16 + dt) / 384, weight: 1 / offsets.length })),
    )
    assert.equal((await exportScan({ ...opts, resume: true }, sky)).paths, 0)
    await assert.rejects(exportScan({ ...opts, resume: true, cuts: cut ? [] : [184] }, sky))
    assert.equal((await exportScan({ ...opts, resume: true }, sky)).paths, 0)
    for (const fix of [
      { start: 288 },
      { start: -1 },
      { start: 184.1 },
      { frames: 105 },
      { cuts: [184, 184] },
      { cuts: [288] },
    ])
      await assert.rejects(exportScan({ ...opts, ...fix }, sky), /Expected/)
  }
})
test('a production cut and ordinary frame use two and four shutter samples, one audio block each', async (t) => {
  const options: ScanExport = { ...testOutput(t), mode: 'sequence', frames: 2, samples: 4 }
  const times: number[] = []
  const result = await exportScan(options, (shot, observation) => {
    times.push(observation.time)
    assert.equal(observation.travel, Math.sin((Math.PI * observation.time) / 12))
    return sky(shot, observation)
  })
  assert.deepEqual(
    times.map((t) => t * 384),
    [0, 1, 3, 13, 15, 17, 19, 16],
  )
  assert.equal(result.paths, 12)
  assert.equal(result.written, 2)
  const verified = await verify(result.manifest)
  assert.ok(verified.ok)
  assert.equal(verified.value.samplesPerChannel, 4000)
  for (const i of [0, 1]) {
    const dir = join(dirname(result.manifest), 'linear', String(i).padStart(4, '0'))
    const raw = JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8'))
    const counts = raw.files.find((file: { name: string }) => file.name === 'counts')
    assert.equal(readFileSync(join(dir, counts.digest + '.bin')).readUInt32LE(), i === 0 ? 2 : 4)
  }
  const resumed = await exportScan({ ...options, resume: true }, sky)
  assert.equal(resumed.paths, 0)
  assert.equal(resumed.reused, 2)
  await assert.rejects(
    exportScan({ ...options, resume: true, seed: 1307 }, sky),
    /Incompatible sequence receipt/,
  )
  const rawDir = join(dirname(result.manifest), 'linear', '0001')
  const raw = JSON.parse(readFileSync(join(rawDir, 'result.json'), 'utf8'))
  writeFileSync(join(rawDir, raw.files[0].digest + '.bin'), new Uint8Array(3))
  await assert.rejects(exportScan({ ...options, resume: true }, sky), /damaged published film/)
})

test('review documents lossless frames, shutter samples, PCM and layer digests without raw masters', async (t) => {
  const request: ScanExport = { ...testOutput(t), mode: 'sequence', samples: 4, frames: 2, review: true }
  const a = await exportScan(request, sky)
  const dir = dirname(a.manifest)
  assert.equal(a.written, 2)
  assert.equal(existsSync(join(dir, 'linear')), false)
  for (let n = 0; n < 2; n++) {
    const prefix = join(dir, 'frames', '000' + n)
    const { data } = JSON.parse(readFileSync(prefix + '.linear.json', 'utf8'))
    assert.equal(data.pcmCalls, 1)
    assert.equal(data.samples.length, n ? 4 : 2)
    assert.equal(
      data.samples.reduce((a: number, b: { weight: number }) => a + b.weight, 0),
      1,
    )
    assert.equal(Object.keys(data.hashes).length, 9)
    assert.equal(data.maxPassError, 0)
    assert.equal(existsSync(prefix + '.aux'), false)
  }
  const ok = await exportScan({ ...request, resume: true }, sky)
  assert.equal(ok.reused, 2)
  const file = join(dir, 'frames', '0001.linear.json')
  const raw = JSON.parse(readFileSync(file, 'utf8'))
  const changed = structuredClone(raw)
  changed.data.samples[0].time += 1 / 24
  changed.hash = digest(changed.data)
  writeFileSync(file, JSON.stringify(changed))
  await assert.rejects(exportScan({ ...request, resume: true }, sky), /Incompatible review receipt/)
  raw.data.hashes.indirect = raw.data.hashes.radiance
  writeFileSync(file, JSON.stringify(raw))
  await assert.rejects(exportScan({ ...request, resume: true }, sky), /Incompatible review receipt/)
  assert((await verify(a.manifest)).ok)
})

test('native review of an empty world has the same sky as the portable producer', async (t) => {
  const request: ScanExport = {
    ...testOutput(t),
    mode: 'sequence',
    frames: 1,
    review: true,
    view: 'structure',
  }
  const native = await exportScan({ ...request, native: true, proofEv: -4 }, sky)
  const portable = await exportScan({ ...request, view: 'detail' }, sky)
  for (const suffix of ['.png', '.pcm']) {
    const frame = (manifest: string) => readFileSync(join(dirname(manifest), 'frames', '0000' + suffix))
    assert.deepEqual(frame(native.manifest), frame(portable.manifest))
  }
  assert.equal(native.paths, 2)
  const proof = join(dirname(native.manifest), 'frames', '0000.proof.png')
  assert.notDeepEqual(
    readFileSync(proof),
    readFileSync(join(dirname(native.manifest), 'frames', '0000.png')),
  )
  const graded = join(dirname(native.manifest), 'frames', '0000.look.png')
  const original = readFileSync(graded)
  writeFileSync(graded, 'invalid')
  await assert.rejects(
    exportScan({ ...request, native: true, proofEv: -4, resume: true }, sky),
    /Incompatible review receipt/,
  )
  writeFileSync(graded, original)
  writeFileSync(proof, 'invalid')
  await assert.rejects(
    exportScan({ ...request, native: true, proofEv: -4, resume: true }, sky),
    /Incompatible review receipt/,
  )
})
test('an amber viewing print only accents warm emission and leaves the original film intact', () => {
  const film = {
    width: 3,
    height: 1,
    radiance: Float64Array.of(110, 60, 26, 110, 60, 26, 110, 60, 65),
    emission: Float64Array.of(100, 57, 23.8, 0, 0, 0, 110, 60, 65),
  }
  const saved = structuredClone(film)
  const settings = { ...amberPrint, bloom: 0 }
  const base = printLook(film, 1 / 2048, { ...settings, gain: 0 })
  const grade = printLook(film, 1 / 2048, settings)
  assert(grade[0] > base[0])
  assert.deepEqual(grade.subarray(3), base.subarray(3))
  assert.deepEqual(film, saved)
  assert.throws(() => printLook(film, 1, { ...settings, knee: Infinity }), RangeError)
})

test('reject a clock mismatch before tracing a new observation, also for the central shutter pass', async (t) => {
  const options: ScanExport = { ...testOutput(t), mode: 'sequence', samples: 4, frames: 2 }
  await assert.rejects(
    exportScan(options, (index, o) => sky(index, { ...o, time: o.time + 1 / 24 })),
    /changed the observation time/,
  )
  await assert.rejects(
    exportScan(options, (index, o) => sky(index, { ...o, size: o.time === 1 / 24 ? [1, 1] : o.size })),
    /source or resolution changed/,
  )
  await assert.rejects(exportScan({ ...options, focusM: 0 }, sky))
})
