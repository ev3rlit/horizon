import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { jitterOffset, jitterPhases } from '../../../packages/rendering/src/scene/camera'
import type { ModelFrame } from '../../../packages/engine/src/modeling'
import { verifyGlassSamples } from '../../../packages/rendering/tests/gpu/glass.scene'
import { fingerprint } from './binding'
import { schedule, comparisons, retainComparison, dimensions, type ShotFrame } from './shots'
import { verifyApi } from './measurement'
import type { Submission, Variant } from './page'
import type { Stage } from './photography'
import sources from './lighting/sources.json'
import { motion } from './camera'
import { base } from './parts'

type Sample = { frame: number; cut: boolean; jitter: number[]; token?: ModelFrame; probes: number }
type Photo = ShotFrame &
  Submission & {
    width: number
    height: number
    first?: Sample
    samples?: Sample[]
    initial?: string
    sha256?: string
  }
type Api = 'webgl2' | 'webgpu'
type Log = {
  api: Api
  build: string
  variant: Variant
  lightingStage: Stage
  stage: string
  browser: string
  adapter: string
  compare: boolean
  optics: Parameters<typeof verifyGlassSamples>[0]
  frames: Photo[]
  preparations: { trajectory: string; frames: { frame: number; faces: number }[] }[]
  resources: {
    allocated: number
    released: number
    remaining: number
    peakVehicleBytes: number
    sharedBytes: number
  }[]
}

export function submissionCheck(variant: Variant, stage: Stage) {
  let group = '',
    frame = 0,
    generation = 0,
    serial = 0,
    submissions = 0,
    firstShots = 0,
    groups = 0
  return {
    append(f: Photo, job: ShotFrame, index: number) {
      const style = job.style ?? 'studio'
      const moving = variant.endsWith('R1') && job.motion !== undefined
      const view = [style, ...dimensions(job), moving ? String(job.full) : ''].join('/')
      const start = group !== view
      if (start) {
        group = view
        frame = moving ? 6 : 0
        groups++
      }
      assert.equal(f.frame, frame, 'Frame gap at ' + job.name)
      assert.equal(f.revision, index + 1)
      const steady = job.motion === undefined && job.sweep === undefined && !job.audit
      const n = stage === 'photo' && variant.endsWith('R1') && steady ? 32 : 1
      const cut =
        start ||
        (job.motion === undefined && job.sweep === undefined) ||
        job.motion === 0 ||
        job.sweep === 0
      if (variant.endsWith('R1')) {
        const samples = f.samples ?? (f.first ? [f.first] : [])
        assert.equal(samples.length, n, 'Sample count at ' + job.name)
        assert.deepEqual(samples[0], f.first)
        for (const [j, s] of samples.entries()) {
          assert.equal(s.frame, frame + j)
          assert.equal(s.cut, j === 0 && cut, 'History at ' + job.name)
          assert.deepEqual(
            s.jitter,
            stage === 'photo' ? jitterOffset(s.frame, jitterPhases(f.height, f.height)) : [0, 0],
          )
          assert.ok(s.probes === 0 || (style === 'studio' && s.probes === 2))
          if (job.motion === 0) assert.equal(s.probes, 0, 'Cold probe at ' + job.name)
          if (variant === 'M1R1' && !job.control) {
            const token = s.token
            assert.ok(token, 'Missing selection token at ' + job.name)
            assert.equal(token.view, 'rally')
            assert.equal(token.scope.id, 'Rally07')
            if (token.scope.generation !== generation) {
              assert.ok(token.scope.generation > generation, 'Stale evaluation owner')
              serial = 0
              generation = token.scope.generation
            }
            assert.equal(token.serial, ++serial)
            assert.equal(token.device, 1)
            assert.equal(token.tick, f.revision)
            assert.equal(token.displayRevision, f.revision)
            assert.equal(token.quality, job.preview ? 'preview' : 'detail')
            assert.equal(token.frame, s.frame)
          } else assert.equal(s.token, undefined)
        }
      }
      if (n === 32) {
        assert.ok(f.initial)
        firstShots++
      } else assert.equal(f.initial, undefined)
      frame += n
      submissions += n
    },
    summary: () => ({ submissions, groups, firstShots }),
  }
}

function imageHash(path: string, w: number, h: number) {
  const bytes = readFileSync(path)
  assert.equal(bytes.readUInt32BE(0), 0x89504e47)
  assert.equal(bytes.readUInt32BE(16), w)
  assert.equal(bytes.readUInt32BE(20), h)
  assert.equal(bytes.toString('ascii', bytes.length - 8, bytes.length - 4), 'IEND')
  return createHash('sha256').update(bytes).digest('hex')
}

export async function checkPhotos(
  folder: string,
  build: string,
  api: Api,
  variant: Variant = 'M1R1',
  stage: Stage = 'photo',
  compare = false,
) {
  const directory = compare ? folder : join(folder, api)
  const raw = readFileSync(join(directory, 'report.json'))
  const log: Log = JSON.parse(raw.toString())
  assert.equal(log.build, build)
  assert.equal(log.api, api)
  assert.equal(log.variant, variant)
  assert.equal(log.lightingStage, stage)
  assert.equal(log.compare, compare)
  assert.equal(log.stage, 'complete')
  assert.ok(log.browser && log.adapter && !/software|swiftshader|llvmpipe/i.test(log.adapter))
  const sha256 = createHash('sha256').update(raw).digest('hex')
  if (!compare) assert.equal(verifyApi(folder, build, api).sha256, sha256)
  else verifyGlassSamples(log.optics)
  const digests = await Promise.all(
    [sources.studio, sources.outdoor].map((spec) => fingerprint({ spec, rotation: spec.rotation })),
  )
  const jobs = compare ? comparisons() : schedule()
  assert.equal(log.frames.length, jobs.length)
  const preparations = jobs
    .filter((j) => variant.endsWith('R1') && j.motion === 0)
    .map((j) => ({
      trajectory: j.name,
      frames: Array.from({ length: 6 }, (_, frame) => ({ frame, faces: 2 })),
    }))
  assert.deepEqual(
    log.preparations,
    preparations,
    'Motion captures must start with the same warmed environment',
  )
  if (!compare) {
    const starts = log.frames.filter((f) => f.motion === 0)
    assert.equal(starts.length, 2)
    assert.equal(starts[0].first?.probes, 0)
    assert.equal(starts[1].first?.probes, 0)
    assert.deepEqual(starts[0].first?.jitter, starts[1].first?.jitter)
  }
  const sequence = submissionCheck(variant, stage)
  let photos = 0
  for (const [i, job] of jobs.entries()) {
    const f = log.frames[i]
    const [w, h] = dimensions(job)
    const { state, ...identity } = job
    for (const [k, v] of Object.entries(identity)) assert.equal(f[k as keyof Photo], v)
    assert.deepEqual([f.width, f.height], [w, h])
    if (compare) {
      const input = {
        ...base,
        ...(job.motion === undefined ? {} : motion(job.motion).state),
        ...state,
        revision: i + 1,
      }
      for (const [k, v] of Object.entries(input)) {
        const actual = f.state[k as keyof typeof input]
        if (typeof v === 'number') assert.ok(typeof actual === 'number' && Math.abs(v - actual) < 1e-8)
        else assert.equal(actual, v)
      }
    }
    if (variant.endsWith('R1')) assert.equal(f.environment, digests[job.style === 'outdoor' ? 1 : 0])
    sequence.append(f, job, i)
    if (!compare || retainComparison(job)) {
      photos++
      if (compare) assert.equal(imageHash(join(directory, job.name + '.png'), w, h), f.sha256)
      if (f.initial) assert.equal(imageHash(join(directory, job.name + '-first.png'), w, h), f.initial)
    } else assert.equal(f.sha256, undefined)
  }
  const counts = sequence.summary()
  assert.equal(counts.groups, log.resources.length)
  for (const r of log.resources)
    assert.ok(r.allocated > 0 && r.remaining === 0 && r.allocated === r.released)
  return {
    api,
    build,
    variant,
    stage,
    adapter: log.adapter,
    browser: log.browser,
    sha256,
    photos,
    frames: jobs.length,
    ...counts,
    preparationFrames: preparations.length * 6,
    peakVehicleBytes: Math.max(...log.resources.map((r) => r.peakVehicleBytes)),
    sharedBytes: Math.max(...log.resources.map((r) => r.sharedBytes)),
  }
}
