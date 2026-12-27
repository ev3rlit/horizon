import assert from 'node:assert/strict'
import test from 'node:test'
import { verifyAVCapture } from '../../scripts/cinematic/verify-avsync.js'

// Synthetic sensor inputs only. This tests the reader, not a physical display or speaker.
function sensors(skew: number, offsets = [0, 24000, 48000, 96000]) {
  const samples = Buffer.alloc(4 * 120_000)
  for (const offset of offsets) {
    const onset = offset + 8000
    samples.writeInt16LE(-2000, onset * 4 + 2)
    samples.writeInt16LE(2000, (onset + 100) * 4 + 2)
    for (let i = 0; i < 3000; i++) samples.writeInt16LE(5000, (onset + skew + i) * 4)
  }
  return samples
}

test('P4-B · external capture reader measures both signs, includes both endpoints and rejects corrupt inputs', () => {
  for (const skew of [-2000, -1, 0, 1, 2000]) {
    const { timings } = verifyAVCapture(sensors(skew), 3000, 1500)
    assert.deepEqual(
      timings.map((t) => t.id),
      ['start', 'mouth', 'contact', 'end'],
    )
    assert.ok(timings.every((t) => t.skewMs === skew / 48))
  }
  for (const skew of [-2001, 2001]) {
    assert.throws(() => verifyAVCapture(sensors(skew), 3000, 1500), /exceeds one film frame/)
  }
  const verify = (bytes: Uint8Array) => verifyAVCapture(bytes, 3000, 1500)
  assert.throws(() => verify(sensors(0).subarray(0, -1)), /Incomplete/)
  assert.throws(() => verify(sensors(0, [0, 24000, 96000])), /four bursts/)
  assert.throws(() => verify(sensors(0, [0, 24000, 48000, 72000, 96000])), /four bursts/)
  assert.throws(() => verify(sensors(0, [0, 24000, 48000, 93000])), /spacing/)
  assert.throws(() => verify(sensors(0).subarray(4 * 7000)), /quiet margins/)
  const clipped = sensors(0)
  clipped.writeInt16LE(32767, 8000 * 4 + 2)
  assert.throws(() => verify(clipped), /Clipped/)
  assert.throws(() => verifyAVCapture(sensors(0), 0, 10), /thresholds/)
})
