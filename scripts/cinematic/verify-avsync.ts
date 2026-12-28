/**
 * Inspect an external two-channel 48 kHz signed 16-bit LE sensor recording.
 * The first channel is a DC photodiode on the lower-left patch, the second a microphone.
 * Feed them into the same ADC, recording quiet margins before and after the four clicks.
 * @module
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const rate = 48_000
const tolerance = rate / 24
const events = ['start', 'mouth', 'contact', 'end'] as const
const offsets = [0, 24_000, 48_000, 96_000]

/** Measure optical and acoustic onsets from the same capture clock, never browser timestamps. */
export function verifyAVCapture(raw: Uint8Array, opticalThreshold: number, micThreshold: number) {
  const thresholds = [opticalThreshold, micThreshold]
  if (!thresholds.every((n) => Number.isInteger(n) && n > 0 && n < 32_767))
    throw Error('Expected positive s16 thresholds below full scale')
  if (!raw.length || raw.length % 4) throw Error('Incomplete stereo frame')
  const data = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  const onsets: number[][] = [[], []]
  const quiet = rate / 20
  for (const channel of [0, 1]) {
    let last = -Infinity
    for (let frame = 0; frame < raw.length / 4; frame++) {
      const sample = data.getInt16(frame * 4 + channel * 2, true)
      if (Math.abs(sample) >= 32_767) throw Error('Clipped sensor input')
      const level = channel === 0 ? sample : Math.abs(sample)
      if (level < thresholds[channel]) continue
      // Ringing after a click and refresh flicker belong to the same burst.
      if (frame - last > quiet) onsets[channel].push(frame)
      last = frame
    }
    const indices = onsets[channel]
    if (indices.length !== events.length) throw Error('Expected four bursts on channel ' + channel)
    if (indices[0] < quiet || raw.length / 4 - last <= quiet) throw Error('Missing quiet margins')
    if (indices.some((n, i) => Math.abs(n - indices[0] - offsets[i]) > tolerance))
      throw Error('Incorrect event spacing on channel ' + channel)
  }
  const timings = events.map((id, i) => {
    const light = onsets[0][i]
    const audio = onsets[1][i]
    const skew = light - audio
    if (Math.abs(skew) > tolerance) throw Error(id + ' exceeds one film frame')
    return { id, light, audio, skewMs: (skew * 1000) / rate }
  })
  return {
    rate,
    thresholds,
    sampleFrames: raw.length / 4,
    timings,
    sha256: createHash('sha256').update(raw).digest('hex'),
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , capture, light, sound] = process.argv
  if (!capture || !light || !sound)
    throw Error('Usage: verify-avsync.ts capture.s16le lightThreshold micThreshold')
  console.log(
    JSON.stringify(verifyAVCapture(readFileSync(capture), Number(light), Number(sound)), null, 2),
  )
}
