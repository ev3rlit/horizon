/** Default is silent. --emit-calibration shows the sensor patch and plays four brief test clicks. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import { within } from '../../packages/rendering/tools/gpu-guard'
import type { AVMeasurement } from './avsync.entry.js'

const calibrate = process.argv.includes('--emit-calibration')
const measurement = await withGpuPage(
  resolve(import.meta.dirname, 'avsync.entry.ts'),
  async (page, { browser }) => {
    const button = page.getByRole('button', { name: 'Start calibration' })
    if (calibrate) await button.evaluate((b) => b.setAttribute('data-emit', 'yes'))
    await button.click()
    const result = await within('Audio and canvas capture', 15000, () =>
      page.evaluate(() =>
        (globalThis as typeof globalThis & { measureAV: () => Promise<AVMeasurement> }).measureAV(),
      ),
    )
    return { ...result, browser: browser.version() }
  },
  { headless: !calibrate },
)

// This oracle uses the game and film clocks directly. It does not ask the
// director which samples were scheduled or when the visual state changed.
const { first, origin, rate, pulses, edges, delivery } = measurement
const frameMs = 1000 / 24
const expected = [
  { id: 'start', offset: 0, left: 0.125, right: -0.25 },
  { id: 'mouth', offset: 24000, left: 0.375, right: 0.0625 },
  { id: 'contact', offset: 48000, left: -0.3125, right: 0.4375 },
  { id: 'end', offset: 96000, left: 0.5, right: -0.1875 },
]
const timings = expected.map(({ id, offset }) => {
  const pulse = pulses.find((p) => p.frame === first + offset)
  const edge = edges.find((e) => e.name === id && e.on)
  if (!pulse || !edge) return { id, offset, missing: true } as const
  const audioMs = edge.anchor.performanceTime + (pulse.frame / rate - edge.anchor.contextTime) * 1000
  return {
    id,
    offset,
    sourceSample: origin + offset,
    audioMs,
    capturedMs: edge.receivedMs,
    videoUs: edge.videoUs,
    skewMs: edge.receivedMs - audioMs,
    anchorAgeMs: edge.receivedMs - edge.anchor.performanceTime,
  }
})
const report = {
  scope:
    'Pre-gain stereo PCM in a real-time AudioWorklet and decoded canvas-stream pixels on the browser performance clock.',
  limits:
    'Audio output time is estimated by AudioContext.getOutputTimestamp. Pixel time is receipt of a VideoFrame. Physical output, compositor presentation, display latency and loudspeaker delay are unmeasured.',
  frameMs,
  timings,
  ...measurement,
}
const json = JSON.stringify(report, null, 2) + '\n'
const output = process.argv.find((v) => v.startsWith('--out='))?.slice(6)
if (output) writeFileSync(resolve(output), json)
process.stdout.write(json)

assert.equal(rate, 48000)
assert.equal(origin + 48000, (6481 * rate) / 60)
assert.equal(measurement.gain, calibrate ? 0.25 : 0)
assert.ok(measurement.frames > 0)
assert.equal(delivery.scheduled, 1)
assert.deepEqual([delivery.accepted, delivery.overlap, delivery.retry], [true, false, false])
assert.equal(delivery.views, 2)
assert.deepEqual(
  pulses,
  expected.map(({ offset, left, right }) => ({ frame: first + offset, left, right })),
  'Missing, repeated, swapped, clipped or displaced PCM sample',
)
for (const [i, level] of [0.3, 0.5, 0.5].entries()) {
  assert.ok(Math.abs(delivery.linear[i] - level) < 1e-6)
  assert.ok(
    measurement.swatch && Math.abs(measurement.swatch[i] / 255 - level) < 0.03,
    'Dissolve pixels differ',
  )
}
for (const name of ['start', 'mouth', 'contact', 'end', 'subtitle', 'gaze', 'prop']) {
  const row = edges.filter((e) => e.name === name)
  assert.deepEqual(
    row.map((e) => e.on),
    [true, false],
    `${name} must open and close once`,
  )
  assert.ok(row[1].videoUs > row[0].videoUs)
  for (const edge of row) {
    assert.ok(edge.anchor.contextTime > 0 && edge.anchor.performanceTime > 0)
    assert.ok(
      Math.abs(edge.receivedMs - edge.anchor.performanceTime) < 100,
      'Stale browser audio timestamp',
    )
  }
}
for (const timing of timings) {
  assert.ok(!('missing' in timing), `Missing ${timing.id}`)
  assert.ok(
    Math.abs(timing.skewMs) <= frameMs,
    `${timing.id}: ${timing.skewMs} ms outside one film frame`,
  )
}
for (const [name, reference] of [
  ['subtitle', 'mouth'],
  ['gaze', 'mouth'],
  ['prop', 'contact'],
]) {
  const marker = edges.find((e) => e.name === name && e.on)!
  const timing = timings.find((t) => t.id === reference)!
  assert.ok(
    !('missing' in timing) && Math.abs(marker.receivedMs - timing.audioMs) <= frameMs,
    `${name} sync`,
  )
}
