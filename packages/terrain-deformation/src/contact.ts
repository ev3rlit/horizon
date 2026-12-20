export type Brush = 'ellipse' | 'boot' | 'tire'

/** A single contact, or a straight sweep from the previous centre to (x, z). */
export type SurfaceContact = {
  x: number
  z: number
  /** Full contact extents, in metres. */
  width: number
  length: number
  /** Seconds under load, for the entire sweep when from is supplied. */
  duration: number
  /** Radians from +Z towards +X. Defaults to the sweep heading or zero. */
  yaw?: number
  brush?: Brush
  /** Mirror the outside of a boot and its arch. Defaults to the right sole. */
  foot?: 'left' | 'right'
  from?: { x: number; z: number }
  /** Signed longitudinal slip in [-1, 1]. Positive pushes material towards the toe. */
  slip?: number
} & ({ normalForce: number; pressurePa?: never } | { pressurePa: number; normalForce?: never })

/** @internal */
interface Patch {
  x: number
  z: number
  stride: number
  weights: Float32Array
  exposure?: Float32Array
  pressure: number
  duration: number
  rimWeight: number
}

function roundedBox(x: number, z: number, w: number, l: number, r: number) {
  const u = Math.abs(x) - w + r,
    v = Math.abs(z) - l + r
  return (u > 0 && v > 0 ? Math.sqrt(u * u + v * v) : Math.max(u, v)) - r
}

function smooth(x: number) {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

function blendEdges(a: number, b: number, width: number) {
  const h = Math.max(0, width - Math.abs(a - b))
  return Math.min(a, b) - (h * h) / (4 * width)
}

// Integral from zero to b of the tire's longitudinal pressure profile:
// flat over the centre and smoothstep over the last "edge" metres.
function tireIntegral(b: number, reach: number, edge: number) {
  if (Math.abs(b) <= reach - edge) return b
  const q = Math.max(0, (reach - Math.abs(b)) / edge)
  return Math.sign(b) * (reach - edge * (0.5 + q * q * q * (1 - 0.5 * q)))
}

/** @internal Keep world coordinates safely in the signed grid index range. */
export function checkPosition(x: number, z: number, cell: number) {
  if (!Number.isFinite(x) || !Number.isFinite(z) || Math.max(Math.abs(x), Math.abs(z)) / cell >= 2 ** 29)
    throw new RangeError('Position outside the deformation grid')
}

// Positive weights distribute the normal force. The negative band carries
// displaced material only. Its integral is normalised separately for each pose.
/** @internal */
export function rasterize(c: SurfaceContact, cell: number, visit: (patch: Patch) => void) {
  const { x, z, width, length, duration, brush = 'ellipse', slip = 0, from } = c
  checkPosition(x, z, cell)
  if (from) checkPosition(from.x, from.z, cell)
  const dx = from ? x - from.x : 0,
    dz = from ? z - from.z : 0
  const yaw = c.yaw ?? Math.atan2(dx, dz)
  const load = c.normalForce ?? c.pressurePa
  if (
    !['boot', 'tire', 'ellipse'].includes(brush) ||
    (c.foot !== undefined && c.foot !== 'left' && c.foot !== 'right') ||
    ![width, length, duration, load, yaw, slip].every(Number.isFinite) ||
    (c.normalForce === undefined) === (c.pressurePa === undefined) ||
    Math.min(width, length) < 3 * cell ||
    load < 0 ||
    duration < 0 ||
    Math.abs(slip) > 1
  )
    throw new RangeError('Invalid surface contact, each extent must cover at least three grid cells')
  if (!load || !duration) return

  const w = width / 2,
    l = length / 2,
    radius = Math.min(w, l)
  const sn = Math.sin(yaw),
    cs = Math.cos(yaw)
  const outside = c.foot === 'left' ? -1 : 1
  const rim = Math.max(2.5 * cell, radius * 0.76)
  const distance = Math.hypot(dx, dz)
  // An aligned wheel sees each column of the contact patch exactly once.
  // Integrate dwell time analytically. Sideways slip still needs substeps.
  const rolling = brush === 'tire' && distance > 1e-7 && Math.abs(dx * cs - dz * sn) < 1e-7
  const halfTravel = rolling ? distance * 0.5 : 0
  const rx = Math.ceil((Math.abs(cs) * w + Math.abs(sn) * (l + halfTravel) + rim) / cell)
  const rz = Math.ceil((Math.abs(sn) * w + Math.abs(cs) * (l + halfTravel) + rim) / cell)
  const steps = rolling ? 1 : Math.max(1, Math.ceil(distance / (radius * 0.38)))
  const stride = 2 * rx + 1
  const count = stride * (2 * rz + 1)
  if (count * steps > 2 ** 21) throw new RangeError('Split large surface contacts into shorter sweeps')
  const weights = new Float32Array(count)
  const exposure = rolling ? new Float32Array(count) : undefined
  const edgeWidth = Math.max(cell, radius * (brush === 'boot' ? 0.32 : 0.21))
  const patch: Patch = {
    x: 0,
    z: 0,
    stride,
    weights,
    exposure,
    pressure: 0,
    duration: duration / steps,
    rimWeight: 0,
  }
  for (let step = 0; step < steps; step++) {
    // Midpoint quadrature keeps the total impulse independent of sweep length.
    const t = (step + 0.5) / steps
    const cx = x - dx * (1 - t),
      cz = z - dz * (1 - t)
    patch.x = Math.round(cx / cell) - rx
    patch.z = Math.round(cz / cell) - rz
    let area = 0,
      outer = 0
    for (let k = 0; k < count; k++) {
      const vx = (patch.x + (k % stride)) * cell - cx
      const vz = (patch.z + Math.floor(k / stride)) * cell - cz
      const a = vx * cs - vz * sn,
        b = vx * sn + vz * cs
      const u = a / w,
        v = b / l
      let d: number,
        pressure = 1
      if (brush === 'boot') {
        // The ball is wider than the heel. The instep unloads on the
        // inside while the outside edge remains in contact through the arch.
        const lateral = outside * a
        const toeWidth = w * (0.75 + 0.25 * smooth((v + 0.19) / 0.52) - 0.13 * smooth((v - 0.54) / 0.45))
        const toeAxis = w * (0.13 - 0.24 * smooth((v + 0.1) / 0.94))
        const toe = roundedBox(
          lateral - toeAxis,
          b - 0.412 * l,
          toeWidth,
          0.588 * l,
          Math.min(0.78 * radius, 0.49 * l),
        )
        const heel = roundedBox(
          lateral - 0.035 * w,
          b + 0.67 * l,
          w * 0.786,
          0.33 * l,
          Math.min(0.58 * radius, 0.32 * l),
        )
        const arch = roundedBox(lateral - 0.26 * w, b + 0.2 * l, 0.485 * w, 0.31 * l, 0.25 * radius)
        d = blendEdges(blendEdges(toe, arch, 0.21 * radius), heel, 0.22 * radius)
        const ribs = Math.sin(27 * v + 3.5 * Math.abs(u) + 0.44 * u * outside)
        const tread = smooth((ribs + 0.42) * 1.12)
        const edge = smooth((Math.abs(u) - 0.52) * 7)
        const lugs = smooth((Math.cos(36 * v - 0.08) + 0.32) * 1.6)
        // Blend into the arch. A hard branch at v=0 makes a 90° rotation
        // flip the pressure of a whole row because cos(π/2) is not exactly 0.
        const pad = 1.16 - 0.72 * smooth((v + 0.48) / 0.18) + 0.56 * smooth((v + 0.1) / 0.2)
        pressure = pad * (0.64 + 0.36 * (tread * (1 - edge) + lugs * edge))
      } else if (brush === 'tire') {
        const corner = 0.38 * radius
        d = roundedBox(a, b, w, l + halfTravel, corner)
        if (d < 0) {
          // Anchor tread phase to the world, so adjacent substeps don't erase the lugs.
          const along = (cx * sn + cz * cs + b) / width
          const lug = smooth((Math.cos(18 * along - 4.4 * Math.abs(u)) + 0.15) * 2.4)
          const groove = smooth((Math.abs(Math.abs(u) - 0.46) - 0.025) * 12)
          pressure = 0.4 + 0.6 * groove * (0.24 + 0.76 * lug)
          if (exposure) {
            const end = Math.max(0, Math.abs(a) - w + corner)
            const reach = l - corner + Math.sqrt(Math.max(0, corner * corner - end * end))
            const fade = Math.min(edgeWidth, reach)
            const dwell =
              tireIntegral(b + halfTravel, reach, fade) - tireIntegral(b - halfTravel, reach, fade)
            exposure[k] = Math.max(0, Math.min(1, dwell / distance))
            weights[k] = pressure * smooth((w - Math.abs(a)) / edgeWidth)
            area += weights[k] * exposure[k]
            continue
          }
        }
      } else {
        // Approximate signed distance using the gradient of the ellipse.
        // Keep rim width in metres even when the footprint is elongated.
        const r = Math.hypot(u, v)
        d = r ? ((r - 1) * r) / Math.hypot(u / w, v / l) : -radius
      }
      if (d < 0) {
        weights[k] = pressure * smooth(-d / edgeWidth)
        area += weights[k]
      } else {
        const r = Math.min(1, d / rim)
        // The bank has a steeper inside face and a longer outer apron.
        weights[k] = -r * r * (1 - r) ** 3 * (1 + slip * Math.max(-1, Math.min(1, v)) * 0.92)
        outer -= weights[k]
      }
    }
    patch.pressure = c.normalForce === undefined ? c.pressurePa : c.normalForce / (area * cell * cell)
    patch.rimWeight = outer
    visit(patch)
  }
}
