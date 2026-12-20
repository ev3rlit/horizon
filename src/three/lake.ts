import type * as T from 'three/webgpu'
import { dot, float, fwidth, mix, smoothstep, texture, vec2 } from 'three/tsl'

type V2 = T.Node<'vec2'>
type Scalar = T.Node<'float'>

// Gravity waves driven by the same wind as the cloud field. The sky drifts
// towards (-1, -.3). A changing fetch changes the peak wavelength, while
// short ripples ride on the longer waves. Filter each band in phase space
// so distant, nearly edge-on ripples do not sparkle at the pixel rate.
export function lakeWaves(
  noise: T.Texture,
  xz: V2,
  time: Scalar,
  wind: Scalar,
  chop: Scalar,
  fetch: number,
  depth: Scalar,
) {
  const down = vec2(-0.957826, -0.287348)
  const normal = vec2(0.287348, -0.957826)
  const q = vec2(dot(xz, down), dot(xz, normal))
  const drift = time.mul(wind)
  const gust = texture(noise, q.sub(vec2(drift, 0)).mul(vec2(0.00027, 0.00089)))
  const fetchScale = Math.min(2.6, Math.max(0.38, Math.sqrt(fetch / 1700)))
  const patch = texture(
    noise,
    q
      .sub(vec2(drift.mul(0.48), 0))
      .mul(vec2(0.0022, 0.0012))
      .add(gust.rr.mul(0.031)),
  )
  const force = smoothstep(0, 9, wind.abs())
    .mul(chop)
    .mul(gust.r.mul(0.85).add(0.79))
    .mul(smoothstep(0.01, 0.86, depth).mul(0.67).add(0.33))
  const t = time.mul(wind.sign())
  const phaseOffset = patch.rg.sub(0.5).mul(vec2(8.7, 3.4))
  function train(angle: number, period: number, steepness: number) {
    const direction = vec2(Math.cos(angle), Math.sin(angle))
    const k = (Math.PI * 2) / (period * fetchScale)
    const phase = dot(q, direction)
      .mul(k)
      .sub(t.mul(Math.sqrt(9.81 * k)))
      .add(dot(direction, phaseOffset))
    const clarity = smoothstep(0.86, 3.13, fwidth(phase)).oneMinus()
    return direction.mul(phase.cos().mul(clarity).mul(steepness))
  }
  const swell = train(0.11, 4.83, 0.019)
    .add(train(-0.35, 2.51, 0.024))
    .add(train(0.64, 1.33, 0.021))
    .add(train(-0.53, 0.694, 0.026))
    .add(train(0.043, 0.416, 0.033))
    .add(train(-0.79, 0.231, 0.017))
    .add(train(0.29, 0.127, 0.021))
    .add(train(1.09, 0.089, 0.012))
  const sheet = texture(
    noise,
    q
      .sub(vec2(drift.mul(0.127), 0))
      .mul(vec2(0.047, 0.011))
      .add(patch.rg.mul(0.004)),
  )
  const rough = sheet.gb.sub(0.5).mul(vec2(0.113, 0.079))
  // The wind is not uniform over the basin. Gusts leave long slicks
  // separated by broad rough patches, visible from the high trail.
  const rows = texture(
    noise,
    q
      .sub(vec2(drift.mul(0.33), 0))
      .mul(vec2(0.00066, 0.00019))
      .add(gust.rr.mul(0.017)),
  )
  const shoals = texture(noise, q.mul(vec2(0.000087, 0.000064)).add(rows.rr.mul(0.0027)))
  // Cross-fade between stationary octave pairs around the water-plane
  // pixel footprint. These are packets of unresolved short waves, with
  // long, narrow fronts and less energy towards the horizon.
  const footprint = fwidth(q.x).max(fwidth(q.y)).max(0.025)
  const transverse = q.dFdx().length().max(0.027)
  const octave = footprint.mul(transverse).sqrt().log2().clamp(-3, 5)
  const period = octave.floor().exp2()
  const packet = (span: Scalar) => {
    const wake = q.sub(vec2(drift.mul(0.21), 0)).div(span.mul(vec2(124, 211)))
    return texture(noise, wake.add(gust.rr.mul(0.009)))
      .level(float(0))
      .gb.sub(0.5)
  }
  const streak = mix(packet(period), packet(period.mul(2)), octave.fract()).mul(
    smoothstep(52, 167, footprint).oneMinus(),
  )
  const lines = rows.gb.add(gust.gb).sub(1)
  const slopes = swell
    .add(rough)
    .add(lines.mul(vec2(0.017, 0.008)))
    .add(streak.mul(vec2(0.086, 0.073)))
    .mul(force)
  const slope = down.mul(slopes.x).add(normal.mul(slopes.y))
  const fine = smoothstep(0.045, 2.63, fwidth(q.x))
  const variance = force.mul(fine).mul(0.118)
  // At a steep downward view even the reflected snowline can move by
  // several pixels inside one unresolved wave. At water level the
  // footprint instead grows along the grazing ray. Avoid double filtering it.
  const spread = smoothstep(0.48, 4.5, transverse)
  const blur = fine
    .mul(1.73)
    .add(0.31)
    .add(spread.mul(3.95))
    .mul(force)
    .mul(rows.g.mul(0.45).add(0.8))
    .min(5.1)
  const colour = float(0.93)
    .add(gust.r.mul(0.18))
    .add(patch.r.sub(0.5).mul(0.26))
    .add(shoals.b.sub(0.5).mul(0.16))
    .add(rows.g.sub(0.5).mul(0.16))
    .add(streak.y.mul(0.42).mul(force))
  return { slope, variance, colour, blur }
}
