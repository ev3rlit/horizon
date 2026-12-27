// Descriptive screen-code checks on the fixed camera. Neither the spatial
// nor temporal difference has a known target in a moving cloud field.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { quantiles } from '../verify/clock.mjs'
import { sha } from '../verify/records.mjs'
import { rgb } from './pixels.mjs'
import { openSky } from './sky-check.mjs'

const summarize = (values) => ({
  ...quantiles(values),
  mean: values.reduce((x, y) => x + y, 0) / values.length,
  overSix: values.filter((x) => x > 6).length,
})
const brightness = (screen, i) => (screen[3 * i] + 2 * screen[3 * i + 1] + screen[3 * i + 2]) / 4

/** Compare each right and bottom neighbour once. Compare consecutive
 * exposures at the same coordinates, isolating the single resize transition. */
export function variation(screens) {
  assert.equal(screens.length, 19)
  assert(screens.every((s) => s.length === 320 * 180 * 3))
  const spatial = [],
    temporal = [],
    resize = [],
    transient = []
  let peak = { gap: 0 }
  for (let i = 1; i < screens.length; i++) {
    const s = screens[i]
    for (let y = 3; y < 45; y++)
      for (let x = 95; x < 225; x++) {
        const k = x + 320 * y
        const v = brightness(s, k)
        if (x < 224) spatial.push(Math.abs(v - brightness(s, k + 1)))
        if (y < 44) spatial.push(Math.abs(v - brightness(s, k + 320)))
        const delta = Math.abs(v - brightness(screens[i - 1], k))
        if (i === 1) resize.push(delta)
        else {
          temporal.push(delta)
          if (i < screens.length - 1) {
            const before = brightness(screens[i - 1], k),
              after = brightness(screens[i + 1], k)
            const gap = Math.max(0, v - Math.max(before, after), Math.min(before, after) - v)
            transient.push(gap)
            if (gap > peak.gap) peak = { gap, seq: i + 29, x, y, before, center: v, after }
          }
        }
      }
  }
  assert.equal(spatial.length, 18 * (42 * 129 + 41 * 130))
  assert.equal(temporal.length, 17 * 42 * 130)
  assert.equal(resize.length, 42 * 130)
  assert.equal(transient.length, 16 * 42 * 130)
  return {
    spatial: summarize(spatial),
    resize: summarize(resize),
    temporal: summarize(temporal),
    transient: summarize(transient),
    peak,
  }
}

export function residualSky(api, local = false) {
  const result = {}
  for (const name of ['sky', 'skyGeometry', 'skyLimited']) {
    const { data } = openSky(api, name, local)
    const frames = data.rows.slice(29, 48).map((r, i) => {
      assert.equal(r.seq, 29 + i)
      assert.deepEqual(r.inner, i === 0 ? [160, 90] : [189, 106])
      assert.equal(sha(Buffer.from(r.rgb, 'base64')), r.digest)
      return rgb(r.rgb, 320, 180)
    })
    result[name] = variation(frames)
  }
  return result
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  for (const api of ['webgpu', 'webgl2'])
    console.log(JSON.stringify({ api, ...residualSky(api, process.argv.includes('--local')) }))
