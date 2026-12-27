import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import {
  capture,
  resume,
  verify,
  outputInputs,
  type OutputJob,
  type OutputPorts,
} from '@everlight/cinematic-production/node'
import { lensDelta, render, shutter, warmupStart } from '@everlight/cinematic-production'
import type { Result } from 'everlight-engine/result'

function value<T>(r: Result<T>): T {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
function reject(r: Result<unknown>, code: string) {
  assert.equal(!r.ok && r.error.code, 'cine.' + code)
}
function work(t: import('node:test').TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'cinematic-p5-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  return root
}
const configured = (destination: string): OutputJob => ({
  schema: 'cinematic.job.1',
  scene: 'testScene',
  source: 'take7',
  revision: '7',
  view: 'main',
  api: 'reference',
  frameRange: [2568, 2616],
  width: 4,
  height: 2,
  cuts: [0, 240, 1080, 1800],
  samples: 4,
  destination,
  auxiliary: true,
})

test('P5-B: exposure boundaries, center samples and marked permissions are independent of audio', async (t) => {
  const job = configured(work(t))
  assert.deepEqual(
    shutter(1080, 4, job.cuts).map((x) => x.weight),
    [0.5, 0.5],
  )
  assert.deepEqual(
    shutter(2592, 4, job.cuts)
      .map((x) => (x.time - 108) * 384)
      .map(Math.round),
    [-3, -1, 1, 3],
  )
  assert.equal(warmupStart(2592, job), 2568)
  assert.equal(warmupStart(2568, job), 2544)
  assert.equal(lensDelta(2592, job.frameRange, 4), 4)
  assert.equal(lensDelta(2616, job.frameRange, 4), 0)
  let audio = 0,
    center = 0,
    calls = 0
  const ports = {
    authorize: () => true,
    sample: (sec: number) => {
      calls++
      return new Float32Array(24).fill(sec < 108 ? 0 : 1)
    },
    center: (sec: number) => {
      assert.equal(sec, 108)
      center++
      return { depth: new Float32Array(8).fill(2), ids: new Uint32Array(8).fill(42) }
    },
    audio: (a: number, b: number) => {
      assert.deepEqual([a, b], [5184000, 5186000])
      audio++
      return new Int16Array(4000).fill(9)
    },
  }
  const one = value(await render({ ...job, samples: 1 }, 2592, ports))
  const four = value(await render(job, 2592, ports))
  assert.equal(one.rgb[0], 255)
  assert.equal(four.rgb[0], 188)
  assert.equal(four.linear![0], 0.5)
  assert.deepEqual(one.pcm, four.pcm)
  assert.deepEqual([audio, center, calls], [2, 2, 5])
  reject(await render(job, 2592, { ...ports, authorize: () => false }), 'authority')
  reject(await render(job, 2592, { ...ports, center: undefined }), 'missing')
  reject(await render(job, 20, ports), 'range')
})
test('P1-D/P5-C: cancel at a boundary, reopen all channels and reject changed inputs or damaged bytes', async (t) => {
  const root = work(t),
    job = configured(root)
  const frame = (n: number) => ({
    rgb: new Uint8Array(24).fill(n % 256),
    pcm: new Int16Array(4000).fill(n),
    linear: new Float32Array(24).fill(0.1),
    depth: new Float32Array(8).fill(1),
    ids: new Uint32Array(8).fill(2),
  })
  const ports = {
    authorize: () => true,
    frame,
    inputs: outputInputs({
      source: job.source,
      edit: null,
      plan: job.scene,
      assets: [],
      renderer: 'frame-index-rgb-aux-v1',
    }),
  }
  reject(await capture(job, { ...ports, authorize: () => false }), 'authority')
  assert.deepEqual(readdirSync(root), [])
  reject(await capture(job, { ...ports, frame: (n) => ({ ...frame(n), ids: undefined }) }), 'missing')
  assert.ok(!existsSync(join(root, 'result.json')))
  const abort = new AbortController()
  reject(
    await capture(job, {
      ...ports,
      signal: abort.signal,
      frame: (n) => {
        if (n === 2592) abort.abort()
        return frame(n)
      },
    }),
    'cancelled',
  )
  let checkpoint
  const output = value(
    await resume(job, {
      ...ports,
      warmup: (c) => {
        checkpoint = c
      },
    }),
  )
  assert.deepEqual([checkpoint, output.written, output.reused], [2568, 24, 24])
  assert.equal(value(await verify(output.manifest)).frames, 48)
  assert.equal(value(await capture(job, ports)).written, 0)
  reject(await resume({ ...job, revision: '8' }, ports), 'conflict')
  reject(await capture(job, { ...ports, frame: (n) => frame(n + 1) }), 'conflict')
  const bad = join(root, 'frames', '2593.aux')
  writeFileSync(bad, 'truncated')
  reject(await verify(output.manifest), 'corrupt')
  reject(await resume(job, ports), 'corrupt')
  const redrawn: number[] = []
  value(
    await resume(
      job,
      {
        ...ports,
        frame: (n) => {
          redrawn.push(n)
          return frame(n)
        },
      },
      { repair: true },
    ),
  )
  assert.deepEqual(redrawn, [2593])
  assert.equal(value(await verify(output.manifest)).samplesPerChannel, 96000)
})
test('P5-C refuses missing or changed input fingerprints before combining old and new receipts', async (t) => {
  const root = work(t)
  const job: OutputJob = { ...configured(root), auxiliary: false, frameRange: [0, 2] }
  const source = {
    source: 'take7@7',
    edit: null,
    plan: ['track'],
    assets: ['mesh@1'],
    renderer: { pcm: 3 },
  }
  const inputs = outputInputs(source)
  const frame = (n: number) => ({ rgb: new Uint8Array(24), pcm: new Int16Array(4000).fill(n) })
  const ports = { authorize: () => true, frame: () => frame(3), inputs }
  reject(await capture(job, { ...ports, inputs: undefined } as unknown as OutputPorts), 'missing')
  const edit = { track: 'foreground', revision: 7, document: 'cuts', digest: inputs.source }
  reject(await capture({ ...job, edit }, ports), 'conflict')
  assert.deepEqual(readdirSync(root), [])
  const abort = new AbortController()
  reject(
    await capture(job, {
      ...ports,
      signal: abort.signal,
      frame(n) {
        if (n === 1) abort.abort()
        return frame(3)
      },
    }),
    'cancelled',
  )
  const pcm = (n: number) => join(root, 'frames', n.toString().padStart(4, '0') + '.pcm')
  assert.equal(readFileSync(pcm(0)).readInt16LE(), 3)
  let calls = 0
  for (const key of Object.keys(source)) {
    const changed = {
      ...ports,
      inputs: outputInputs({ ...source, [key]: { pcm: 42 } }),
      frame() {
        calls++
        return frame(42)
      },
    }
    reject(await resume(job, changed), 'conflict')
    reject(await resume({ ...job, inputs }, changed, { repair: true }), 'conflict')
  }
  assert.equal(calls, 0)
  assert.ok(!existsSync(pcm(1)) && !existsSync(join(root, 'result.json')))
  const drifting = {
    ...ports,
    frame() {
      drifting.inputs = outputInputs({ ...source, renderer: { pcm: 42 } })
      return frame(42)
    },
  }
  reject(await resume(job, drifting), 'conflict')
  assert.ok(!existsSync(pcm(1)))
  const output = value(await resume(job, ports))
  assert.deepEqual([output.reused, output.written], [1, 1])
  assert.equal(readFileSync(pcm(1)).readInt16LE(), 3)
  assert.deepEqual(JSON.parse(readFileSync(output.manifest, 'utf8')).job.inputs, inputs)
  assert.equal(value(await verify(output.manifest)).frames, 2)
})
test('P5-C: kill midway through 2592, finish in a new process, independently decode all 2880 images and PCM', (t) => {
  const root = work(t)
  const full = join(root, 'full'),
    again = join(root, 'resume')
  const run = (dest: string, mode: string) => {
    const worker = join(import.meta.dirname, 'production-output.worker.ts')
    const r = spawnSync(process.execPath, ['--import', 'tsx', worker, dest, mode], { encoding: 'utf8' })
    assert.equal(r.status, mode === 'interrupt' ? 73 : 0, r.stderr)
    if (r.status === 0) return JSON.parse(r.stdout)
  }
  run(again, 'interrupt')
  assert.ok(existsSync(join(again, 'frames/2592.png')) && !existsSync(join(again, 'frames/2592.json')))
  assert.ok(!existsSync(join(again, 'result.json')))
  const result = run(again, 'resume')
  assert.deepEqual(
    [result.first, result.checkpoint, result.reused, result.written],
    [2592, 2568, 2592, 288],
  )
  assert.equal(run(full, 'full').written, 2880)
  const decode = (args: string[]) => {
    const result = spawnSync('ffmpeg', ['-loglevel', 'error', ...args, 'pipe:1'], {
      maxBuffer: 32000000,
    })
    assert.equal(result.status, 0, result.stderr.toString())
    return result.stdout
  }
  const frames = decode([
    '-framerate',
    '24',
    '-i',
    join(full, 'frames/%04d.png'),
    '-pix_fmt',
    'rgb24',
    '-f',
    'rawvideo',
  ])
  const pcm = readFileSync(join(full, 'audio.wav')).subarray(44)
  assert.equal(frames.length, 24 * 12 * 3 * 2880)
  assert.equal(pcm.length, 5760000 * 2 * 2)
  for (let i = 0; i < 2880; i++) {
    assert.equal(frames.readUInt16LE(i * 24 * 12 * 3), i)
    assert.equal(pcm.readInt16LE(i * 8000), i + 1)
    assert.equal(pcm.readInt16LE((i + 1) * 8000 - 2), -i - 1)
  }
  for (const folder of [full, again]) {
    const file = join(folder, 'review.mkv')
    assert.ok(decode(['-i', file, '-map', '0:v', '-pix_fmt', 'rgb24', '-f', 'rawvideo']).equals(frames))
    assert.ok(decode(['-i', file, '-map', '0:a', '-f', 's16le']).equals(pcm))
  }
  assert.ok(
    decode([
      '-framerate',
      '24',
      '-i',
      join(again, 'frames/%04d.png'),
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
    ]).equals(frames),
  )
})
