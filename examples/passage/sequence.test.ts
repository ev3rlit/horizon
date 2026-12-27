import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { duration, sample, shots } from './sequence'

test('the actual stereo master ends on the final cut', () => {
  const wav = readFileSync(new URL('./audio/here-for-a-moment.wav', import.meta.url))
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  const chunks = new Map<string, Buffer>()
  for (let i = 12; i + 8 <= wav.length;) {
    const size = wav.readUInt32LE(i + 4)
    chunks.set(wav.toString('ascii', i, i + 4), wav.subarray(i + 8, i + 8 + size))
    i += 8 + size + (size % 2)
  }
  const fmt = chunks.get('fmt ')!
  assert.equal(fmt.readUInt16LE(2), 2)
  assert.equal(fmt.readUInt32LE(4), 48000)
  assert.equal(chunks.get('data')!.length / fmt.readUInt32LE(8), duration)
  assert.equal(duration, 120)
})

test('each musical cue owns its first sample, including after a rewind', () => {
  const cues = [0, 25, 40, 45, 55, 65, 85, 108]
  assert.deepEqual(
    shots.map(([start]) => start),
    cues,
  )
  for (const [index, t] of cues.entries()) {
    assert.equal(sample(t).index, index)
    if (index > 0) assert.equal(sample(t - 1 / 48000).index, index - 1)
    assert.deepEqual(sample(t).position, shots[index][1])
  }
  assert.deepEqual(sample(-1), sample(0))
  assert.deepEqual(sample(121), sample(120))
  const path = [96, 0, 119.999, 60, 32.5, 18, 55, 108, 70]
  const frames = path.map((t) => sample(t))
  assert.deepEqual(
    path.toReversed().map((t) => sample(t)),
    frames.toReversed(),
  )
})

test('the final note continues the same camera move', () => {
  const before = sample(108 - 1 / 48000)
  const after = sample(108)
  for (const field of ['position', 'target'] as const) {
    for (let i = 0; i < 3; i++) assert.ok(Math.abs(before[field][i] - after[field][i]) < 0.0001)
  }
  assert.equal(before.fov, after.fov)
})

test('every lens is finite, above water and has a well-defined horizontal heading', () => {
  for (let frame = 0; frame <= duration * 60; frame++) {
    const { position, target, fov } = sample(frame / 60)
    assert.ok([...position, ...target, fov].every(Number.isFinite))
    assert.ok(fov > 0 && fov < Math.PI / 2)
    assert.ok(position[1] > 0)
    assert.ok(Math.hypot(position[0] - target[0], position[2] - target[2]) > 1)
  }
})
