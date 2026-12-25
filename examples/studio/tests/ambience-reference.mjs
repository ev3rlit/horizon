import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { browserTest } from './browser.mjs'

// Keep the independent, directly wired signal path used by the original
// Player as an audio reference. Both paths decode the same local recordings
// and render offline, with no microphone, speakers or device clock.
const root = process.env.OUT ?? 'artifacts/ambience'
await mkdir(root, { recursive: true })
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.goto(url + '/examples/studio/tests/bench.html')
  const results = []
  for (const [rate, water] of [
    [44100, false],
    [48000, true],
    [44100, true],
    [48000, false],
  ]) {
    const comparison = await page.evaluate(
      async ({ rate, water }) => {
        const { makeAmbience } = await import('/examples/studio/player/ambience.ts')
        const { wrapSamples } = await import('/examples/studio/player/sound-field.ts')
        const length = Math.round(52.5 * rate)
        const start = 0.25,
          fade = 52,
          tail = 0.16
        const paths = await (await fetch('/examples/studio/assets/field-audio/sources.json')).json()
        const changes = Array.from({ length: 510 }, (_, i) => ({
          at: start + i / 10,
          wind: 0.37 + 0.23 * Math.sin(i * 0.171),
          high: 6900 + 3400 * Math.cos(i * 0.071),
          water: 0.39 + 0.27 * Math.sin(i * 0.12),
          cutoff: 4300 + 3450 * Math.sin(i * 0.093),
          pan: 0.78 * Math.cos(i * 0.061),
        }))
        async function direct() {
          const ctx = new OfflineAudioContext(2, length, rate)
          const mix = ctx.createGain()
          mix.gain.value = 0
          mix.connect(ctx.destination)
          for (const key of water ? ['wind', 'water'] : ['wind']) {
            const bytes = await (
              await fetch('/examples/studio/assets/field-audio/' + key + '.ogg')
            ).arrayBuffer()
            const raw = await ctx.decodeAudioData(bytes)
            const cut = paths.find((row) => row.key === key).crossfade
            const loop = ctx.createBuffer(2, raw.length - Math.round(cut * rate), rate)
            for (let c = 0; c < 2; c++) wrapSamples(raw.getChannelData(c), loop.getChannelData(c))
            const source = ctx.createBufferSource()
            source.buffer = loop
            source.loop = true
            const filter = ctx.createBiquadFilter()
            filter.type = 'lowpass'
            filter.Q.value = -3
            const stereo = ctx.createStereoPanner()
            const level = ctx.createGain()
            source.connect(filter).connect(stereo).connect(level).connect(mix)
            for (const [i, row] of changes.entries()) {
              function write(target, value, seconds) {
                if (i) target.setTargetAtTime(value, row.at, seconds)
                else target.setValueAtTime(value, row.at)
              }
              if (key === 'wind') {
                write(level.gain, row.wind, 0.19)
                write(filter.frequency, row.high, 0.21)
              } else {
                write(level.gain, row.water, 0.21)
                write(filter.frequency, row.cutoff, 0.25)
                write(stereo.pan, row.pan, 0.12)
              }
            }
            source.start(start)
            source.stop(fade + tail)
          }
          mix.gain.setValueAtTime(0, start).linearRampToValueAtTime(0.84, start + 0.6)
          mix.gain.cancelAndHoldAtTime(fade)
          mix.gain.linearRampToValueAtTime(0, fade + tail)
          return ctx.startRendering()
        }
        const expected = await direct()
        const ctx = new OfflineAudioContext(2, length, rate)
        const graph = await makeAmbience(ctx, water)
        for (const [i, row] of changes.entries()) {
          const { at, ...update } = row
          if (i) graph.update(update, at)
          else graph.start(update, at)
        }
        graph.fade(fade, tail)
        const actual = await ctx.startRendering()
        let max = 0,
          square = 0,
          peak = 0,
          mismatch = 0,
          head = 0,
          tailPeak = 0,
          first = null
        const hashes = []
        for (let c = 0; c < 2; c++) {
          const x = actual.getChannelData(c),
            y = expected.getChannelData(c)
          for (let i = 0; i < length; i++) {
            const diff = Math.abs(x[i] - y[i])
            if (diff !== 0) {
              mismatch++
              first ??= { channel: c, frame: i, actual: x[i], expected: y[i] }
            }
            if (i < start * rate) head = Math.max(head, Math.abs(x[i]))
            if (i >= (fade + tail + 0.01) * rate) tailPeak = Math.max(tailPeak, Math.abs(x[i]))
            max = Math.max(max, diff)
            square += x[i] * x[i]
            peak = Math.max(peak, Math.abs(x[i]))
          }
          const digest = await crypto.subtle.digest('SHA-256', x)
          hashes.push([...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join(''))
        }
        return {
          rate,
          water,
          length,
          changes: changes.length,
          max,
          peak,
          rms: Math.sqrt(square / (2 * length)),
          mismatch,
          head,
          tailPeak,
          first,
          hashes,
        }
      },
      { rate, water },
    )
    results.push(comparison)
    await writeFile(join(root, 'comparison.json'), JSON.stringify(results, null, 2) + '\n')
    assert.equal(comparison.head, 0)
    assert.ok(comparison.tailPeak < 1e-7)
    assert.ok(comparison.rms > 0.0008 && comparison.peak < 1)
    assert.equal(comparison.mismatch, 0, JSON.stringify(comparison))
    console.log(
      'PASS',
      rate,
      water ? 'wind + river' : 'wind',
      comparison.length * 2,
      'samples · max',
      comparison.max,
    )
  }
  assert.deepEqual(errors, [])
  await page.close()
})
