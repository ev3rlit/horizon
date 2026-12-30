import { fail } from '../../ir/fault'

export type FilmDisplay = Readonly<{
  curve?: 'agx' | 'linear'
  bloom?: number
  spread?: number
  levels?: number
  /** Homogeneous depth composite in linear light. A sky miss (depth zero) stays untouched. */
  haze?: Readonly<{ extinctionPerM: number; radiance: readonly [number, number, number] }>
}>

export function displaySettings({
  curve = 'agx',
  bloom = 0.105,
  spread = 0.81,
  levels = 6,
  haze,
}: FilmDisplay = {}) {
  return { curve, bloom, spread, levels, haze }
}

type RGB = Float32Array | Float64Array
type Image = { width: number; height: number; data: RGB }
const clamp = (v: number) => Math.min(1, Math.max(0, v))
const srgb = (v: number) =>
  Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055))

// CPU evaluation of the rendering/features/post/tone.ts AgX curve. Rec. 709 -> Rec. 2020,
// inset, log encoding, contrast fit, outset, linear light, then back to Rec. 709.
function contrast(x: number) {
  const t = clamp((Math.log2(Math.max(x, 1e-10)) + 12.47393) / (4.026069 + 12.47393))
  return (((((15.5 * t - 40.14) * t + 31.96) * t - 6.868) * t + 0.4298) * t + 0.1191) * t - 0.00232
}
function agx(rgb: Uint8Array, i: number, r: number, g: number, b: number) {
  const x = 0.6274 * r + 0.3293 * g + 0.0433 * b
  const y = 0.0691 * r + 0.9195 * g + 0.0113 * b
  const z = 0.0164 * r + 0.088 * g + 0.8956 * b
  const a = contrast(0.856627153315983 * x + 0.0951212405381588 * y + 0.0482516061458583 * z)
  const c = contrast(0.137318972929847 * x + 0.761241990602591 * y + 0.101439036467562 * z)
  const d = contrast(0.11189821299995 * x + 0.0767994186031903 * y + 0.811302368396859 * z)
  const u =
    Math.max(0, 1.1271005818144368 * a - 0.11060664309660323 * c - 0.016493938717834573 * d) ** 2.2
  const v =
    Math.max(0, -0.1413297634984383 * a + 1.157823702216272 * c - 0.016493938717834257 * d) ** 2.2
  const w =
    Math.max(0, -0.14132976349843826 * a - 0.11060664309660294 * c + 1.2519364065950405 * d) ** 2.2
  rgb[i] = srgb(clamp(1.6605 * u - 0.5876 * v - 0.0728 * w))
  rgb[i + 1] = srgb(clamp(-0.1246 * u + 1.1329 * v - 0.0083 * w))
  rgb[i + 2] = srgb(clamp(-0.0182 * u - 0.1006 * v + 1.1187 * w))
}

// Same 13 bilinear taps and reconstruction tent as bloom({steady:false}).
const down = [
  [0, 0, 4],
  [-2, -2, 1],
  [0, -2, 2],
  [2, -2, 1],
  [-2, 0, 2],
  [2, 0, 2],
  [-2, 2, 1],
  [0, 2, 2],
  [2, 2, 1],
  [-1, -1, 4],
  [1, -1, 4],
  [-1, 1, 4],
  [1, 1, 4],
]
const up = Array.from({ length: 9 }, (_, i) => {
  const x = (i % 3) - 1,
    y = Math.floor(i / 3) - 1
  return [x, y, (2 - Math.abs(x)) * (2 - Math.abs(y)) * 2]
})

function resample(
  image: Image,
  width: number,
  height: number,
  taps: number[][],
  own?: RGB,
  amount = 1,
): Image {
  const data = new Float64Array(width * height * 3)
  const src = image.data,
    w = image.width,
    h = image.height
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const cx = ((x + 0.5) * w) / width - 0.5,
        cy = ((y + 0.5) * h) / height - 0.5
      const k = (y * width + x) * 3
      for (const tap of taps) {
        const u = Math.min(w - 1, Math.max(0, cx + tap[0])),
          v = Math.min(h - 1, Math.max(0, cy + tap[1]))
        const ix = Math.floor(u),
          iy = Math.floor(v),
          tx = u - ix,
          ty = v - iy
        const a = 3 * (iy * w + ix),
          b = ix + 1 === w ? a : a + 3,
          d = iy + 1 === h ? 0 : w * 3
        for (let c = 0; c < 3; c++)
          data[k + c] +=
            (tap[2] / 32) *
            ((src[a + c] * (1 - tx) + src[b + c] * tx) * (1 - ty) +
              (src[a + d + c] * (1 - tx) + src[b + d + c] * tx) * ty)
      }
      if (own) for (let c = 0; c < 3; c++) data[k + c] = data[k + c] * amount + own[k + c] * (1 - amount)
    }
  return { width, height, data }
}
function pyramidScatter(source: Image, intensity: number, spread: number, levels: number) {
  const mips: Image[] = []
  let image = source
  for (let i = 0; i < levels && (image.width > 1 || image.height > 1); i++) {
    image = resample(image, Math.max(1, image.width >> 1), Math.max(1, image.height >> 1), down)
    mips.push(image)
  }
  for (let i = mips.length - 2; i >= 0; i--) {
    const mip = mips[i]
    image = resample(image, mip.width, mip.height, up, mip.data, spread)
  }
  return resample(image, source.width, source.height, up, source.data, intensity).data
}

/** CPU counterpart of the live display's dilated 3×3 tent. Every level uses
 * the original grid. Cache horizontal rows until their last vertical use so
 * the next level can reuse the same full-size working image. */
export function nativeScatter(
  { width, height, data }: Image,
  intensity: number,
  spread: number,
  levels: number,
) {
  if (!spread || !intensity) return data
  const result = new Float64Array(data)
  const stride = width * 3
  const horizontal = new Float64Array(stride * Math.min(height, (1 << levels) + 1))
  for (let level = 0; level < levels; level++) {
    const step = 1 << level
    const rows = Math.min(height, 2 * step + 1)
    const last = level + 1 === levels
    let next = 0
    for (let y = 0; y < height; y++) {
      const bottom = Math.min(height - 1, y + step)
      // Populate the lookahead before overwriting row y. The clamped top
      // and bottom taps share a cached row, including on a one-row fixture.
      while (next <= bottom) {
        const start = next * stride
        let out = (next % rows) * stride
        for (let x = 0; x < width; x++) {
          const left = start + Math.max(0, x - step) * 3
          const middle = start + x * 3
          const right = start + Math.min(width - 1, x + step) * 3
          for (let c = 0; c < 3; c++)
            horizontal[out++] =
              result[left + c] * 0.25 + result[middle + c] * 0.5 + result[right + c] * 0.25
        }
        next++
      }
      const a = (Math.max(0, y - step) % rows) * stride
      const b = (y % rows) * stride
      const d = (bottom % rows) * stride
      const start = y * stride
      for (let j = 0; j < stride; j++) {
        const k = start + j
        const tent = horizontal[a + j] * 0.25 + horizontal[b + j] * 0.5 + horizontal[d + j] * 0.25
        const v = result[k] + spread * (tent - result[k])
        result[k] = last ? data[k] + intensity * (v - data[k]) : v
      }
    }
  }
  return result
}

/** A pure display transform. Linear averages and every checkpoint stay untouched. */
export function displayFilm(
  film: { width: number; height: number; radiance: RGB; depth?: RGB },
  exposure: number,
  display?: FilmDisplay,
): Uint8Array {
  const { curve, bloom, spread, levels, haze } = displaySettings(display)
  const { width, height, radiance } = film
  if (
    !Number.isFinite(exposure) ||
    exposure < 0 ||
    !Number.isInteger(width) ||
    width <= 0 ||
    !Number.isInteger(height) ||
    height <= 0 ||
    ![bloom, spread].every((v) => v >= 0 && v <= 1) ||
    !Number.isInteger(levels) ||
    levels < 2 ||
    levels > 8 ||
    !['linear', 'agx'].includes(curve) ||
    radiance.length !== width * height * 3
  )
    fail('film.display', ['display'], 'Invalid display transform or film dimensions')
  if (
    haze !== undefined &&
    (!haze ||
      !Number.isFinite(haze.extinctionPerM) ||
      haze.extinctionPerM < 0 ||
      !Array.isArray(haze.radiance) ||
      haze.radiance.length !== 3 ||
      !haze.radiance.every((x) => Number.isFinite(x) && x >= 0) ||
      film.depth?.length !== width * height)
  )
    fail(
      'film.display',
      ['display', 'haze'],
      'Expected one central depth per pixel, nonnegative radiance and extinction per metre',
    )
  const rgb = new Uint8Array(radiance.length)
  const exposed = new Float64Array(radiance.length)
  for (let i = 0; i < exposed.length; i++) {
    const value = radiance[i] * exposure
    if (!Number.isFinite(value)) fail('film.invalid', ['radiance', i], 'Invalid scene-linear radiance')
    exposed[i] = Math.max(value, 0)
  }
  if (haze) {
    const depths = film.depth!
    for (let i = 0; i < depths.length; i++) {
      const distance = depths[i]
      if (!(distance >= 0 && Number.isFinite(distance)))
        fail('film.invalid', ['depth', i], 'Expected a finite ray distance')
      if (!distance) continue
      const contribution = -Math.expm1(-haze.extinctionPerM * distance)
      for (let c = 0; c < 3; c++) {
        const pixel = 3 * i + c
        const value = exposed[pixel] * (1 - contribution) + exposure * haze.radiance[c] * contribution
        if (!Number.isFinite(value))
          fail('film.display', ['display', 'haze'], 'Invalid exposed luminance')
        exposed[pixel] = value
      }
    }
  }
  // Preserve the original pyramid for reduced fixtures. A native view and
  // its file output share the same per-level spacing and boundary policy.
  const scatter =
    Math.min(width, height) >= 1080 && Math.max(width, height) >= 1920 ? nativeScatter : pyramidScatter
  const linear = bloom > 0 ? scatter({ width, height, data: exposed }, bloom, spread, levels) : exposed
  if (curve === 'agx') {
    for (let i = 0; i < linear.length; i += 3) agx(rgb, i, linear[i], linear[i + 1], linear[i + 2])
  } else for (let i = 0; i < linear.length; i++) rgb[i] = srgb(clamp(linear[i]))
  return rgb
}
