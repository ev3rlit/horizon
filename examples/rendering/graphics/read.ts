import type { Pixels } from '@everlight/rendering/device'
import type { RenderView } from '@everlight/rendering/host'
import type { DepthPoint, Mask } from './masks'
import { route } from './route'

function checked(pixels: Pixels, size: readonly number[], channels: number) {
  const { width, height, data } = pixels
  if (
    width !== size[0] ||
    height !== size[1] ||
    pixels.channels !== channels ||
    data.length !== width * height * channels
  )
    throw Error(
      'Capture dimensions differ ' + JSON.stringify({ width, height, channels: pixels.channels, size }),
    )
  return data
}

/** All RGB channels of all frames are compared on the host. Linear samples are taken
 * before the grade, curve and display conversion at fixed coordinates only. */
export async function sample(view: RenderView, mask: Mask, points: DepthPoint[]) {
  const { outputSize, renderSize } = view.inspect()
  const linear = checked(await view.capture('scene.resolved'), outputSize, 4)
  const depth = checked(await view.capture('scene.depth'), renderSize, 1)
  const display = checked(await view.capture('display.color'), outputSize, 4)
  const rgb = new Uint8Array((display.length / 4) * 3)
  let lo = 255,
    hi = 0
  for (let i = 0, j = 0; i < display.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = display[i + c]
      if (!(v >= 0 && v <= 1 && Number.isFinite(linear[i + c])))
        throw Error('Invalid colour at ' + i / 4)
      const b = (rgb[j++] = Math.round(v * 255))
      lo = Math.min(lo, b)
      hi = Math.max(hi, b)
    }
  }
  if (hi === lo) throw Error('Empty frame')
  function luminance(i: number) {
    return 0.2126 * linear[4 * i] + 0.7152 * linear[4 * i + 1] + 0.0722 * linear[4 * i + 2]
  }
  const layers = points.map(([index]) => {
    const d = depth[index]
    if (!(d >= 0 && d <= 1)) throw Error('Invalid depth ' + index)
    return d
  })
  return {
    rgb: rgb.toBase64(),
    values: {
      edges: mask.edges.map(([i]) => luminance(i)),
      still: mask.still.map(luminance),
      reveals: mask.reveals.map(([i]) => luminance(i)),
      layers,
    },
  }
}

export type Values = Awaited<ReturnType<typeof sample>>['values']

export function distances(values: Values, points: DepthPoint[]) {
  if (values.layers.length !== points.length) throw Error('Depth mask mismatch')
  let mismatches = 0,
    maxContact = 0,
    contacts = 0,
    maxRelative = 0
  let first: { pixel: number; id: string; expected: number; actual: number } | null = null
  for (const [i, [pixel, id, expected, vertical]] of points.entries()) {
    const actual = values.layers[i]
    if (!Number.isFinite(actual)) throw Error('Missing depth')
    const relative = Math.abs(actual / expected - 1)
    maxRelative = Math.max(maxRelative, relative)
    // The visibility decision and the millimetre contact test are separate.
    if (relative > 0.001) {
      mismatches++
      first ??= { pixel, id, expected, actual }
    }
    if (id === 'bed' || id === 'raised') {
      contacts++
      const height = route.eye - (vertical * route.near) / Math.max(actual, 1e-12)
      maxContact = Math.max(maxContact, Math.abs(height - (id === 'bed' ? 0 : 1 / 16)))
    }
  }
  if (!contacts) throw Error('Missing contact plane')
  return { mismatches, maxContact, maxRelative, contacts, first }
}
