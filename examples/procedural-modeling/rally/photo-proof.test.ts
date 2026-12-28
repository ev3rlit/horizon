import assert from 'node:assert/strict'
import test from 'node:test'
import { jitterOffset, jitterPhases } from '../../../packages/rendering/src/scene/camera'
import { submissionCheck } from './photo-proof'
import { schedule, comparisons, retainComparison } from './shots'
import { runV4 } from './verify-v4'

test('Only the four prescribed motion frames are retained, after drawing all 600', () => {
  const jobs = comparisons()
  assert.deepEqual(
    jobs.filter((j) => j.motion !== undefined).map((j) => j.motion),
    Array.from({ length: 600 }, (_, i) => i),
  )
  assert.deepEqual(
    jobs.filter((j) => j.sweep !== undefined).map((j) => j.sweep),
    Array.from({ length: 44 }, (_, i) => i),
  )
  assert.equal(jobs.filter(retainComparison).length, 15)
  assert.equal(schedule().length, 1359)
})

test('One missing sample, wrong history, stale pose or stale acknowledgement invalidates a still', () => {
  const job = schedule()[0]
  const samples = Array.from({ length: 32 }, (_, frame) => ({
    frame,
    cut: frame === 0,
    jitter: jitterOffset(frame, jitterPhases(2160, 2160)),
    probes: 0,
    token: {
      view: 'rally',
      scope: { id: 'Rally07', generation: 1 },
      tick: 1,
      displayRevision: 1,
      quality: 'detail',
      serial: frame + 1,
      device: 1,
      frame,
    },
  }))
  const check = (frames: typeof samples) => {
    const proof = submissionCheck('M1R1', 'photo')
    const frame = {
      ...job,
      frame: 0,
      width: 3840,
      height: 2160,
      first: frames[0],
      samples: frames,
      revision: 1,
      initial: 'first',
    } as unknown as Parameters<typeof proof.append>[0]
    proof.append(frame, job, 0)
    assert.equal(proof.summary().submissions, 32)
  }
  check(samples)
  assert.throws(() => check(samples.slice(1)))
  for (const change of [
    { cut: true },
    { jitter: [0, 0] as const },
    { frame: 2 },
    { token: { ...samples[8].token, tick: 0 } },
    { token: { ...samples[8].token, serial: 1 } },
  ]) {
    const bad = samples.slice()
    bad[8] = { ...bad[8], ...change }
    assert.throws(() => check(bad))
  }
})
test('Bad API, comparison and unrecognized measurement mode stop before hardware', async () => {
  for (const args of [
    ['--functional', 'x', 'cpu'],
    ['--control', 'x', 'webgl2', 'M1R0', 'grain'],
    ['--measure', 'x', 'webgpu'],
  ])
    await assert.rejects(runV4(args))
})

test('Motion starts only after a complete local reflection capture, also after a change of LOD mode', () => {
  const jobs = schedule().filter((job) => job.motion === 0)
  const check = (frame: number, probes: number) => {
    const proof = submissionCheck('M0R1', 'photo')
    for (const [i, job] of jobs.entries()) {
      const event = {
        ...job,
        frame,
        width: 1920,
        height: 1080,
        first: { frame, cut: true, jitter: jitterOffset(frame, jitterPhases(1080, 1080)), probes },
        revision: i + 1,
      } as unknown as Parameters<typeof proof.append>[0]
      proof.append(event, job, i)
    }
    assert.deepEqual(proof.summary(), { submissions: 2, groups: 2, firstShots: 0 })
  }
  check(6, 0)
  assert.throws(() => check(0, 2))
  assert.throws(() => check(6, 2), /Cold probe/)
})
