type Vector = readonly [number, number, number]

// The dolly follows the dry western bank, then sweeps right to line up with
// the broken arch. The knots are a second apart, with one on either side.
const bankPath = [-41, -52, -63, -56, -47, -36, -29, -40, -53, -61, -58, -53, -45, -34, -21, -3, 24, 56]
const metresPerSecond = 30.2

// Uniform cubic B-spline with analytic velocity. The bike
// follows the tangent and banks into bends, including when the score is scrubbed.
function curve(knots: readonly number[], seconds: number) {
  const i = Math.min(knots.length - 4, Math.floor(seconds))
  const u = seconds - i
  const [a, b, c, d] = [knots[i], knots[i + 1], knots[i + 2], knots[i + 3]]
  const v = (c - a) / 2
  const w = a - 2 * b + c
  const j = d - 3 * c + 3 * b - a
  return {
    value: (a + 4 * b + c) / 6 + u * (v + u * (w / 2 + (u * j) / 6)),
    velocity: v + u * (w + (u * j) / 2),
  }
}

function centre(seconds: number) {
  const t = Math.min(15, Math.max(0, seconds - 40))
  const cross = curve(bankPath, t)
  // Average the turn over half a second. Rolling the camera by the instantaneous
  // acceleration would put a visible kink in its angular speed at each knot.
  const before = Math.max(0, t - 0.25)
  const after = Math.min(15, t + 0.25)
  const acceleration =
    (curve(bankPath, after).velocity - curve(bankPath, before).velocity) / (after - before)
  return {
    x: cross.value,
    z: 300 - metresPerSecond * t,
    yaw: Math.atan2(cross.velocity, metresPerSecond),
    bank: 0.31 * Math.tanh(acceleration * 0.093),
  }
}

// Survey both the boom and twin float rails on the same heightfield as the
// walking controller. An upper envelope lets the pilot anticipate a rise
// and skim over small rocks instead of tracking every bump in the sand.
function altitude(ground: (x: number, z: number) => number) {
  const route = Array.from({ length: 301 }, (_, i) => {
    const t = i / 20
    const { x, z, yaw } = centre(40 + t)
    const c = Math.cos(yaw)
    const s = Math.sin(yaw)
    const height = Math.max(
      0,
      ground(x, z),
      ground(x + c, z + s),
      ground(x - c, z - s),
      ground(x - 1.5 * c - 3.5 * s, z + 3.5 * c - 1.5 * s) - 0.42,
    )
    return { t, height }
  })
  return Array.from({ length: 63 }, (_, i) => {
    const now = (i - 1) / 4
    let crest = 0
    for (const { t, height } of route) {
      crest = Math.max(crest, height - 2.7 * (now - t) ** 2)
    }
    return 0.76 + crest
  })
}

export function createRide(ground: (x: number, z: number) => number) {
  const flightHeight = altitude(ground)
  function bikePose(seconds: number) {
    const t = Math.min(15, Math.max(0, seconds - 40))
    const lift = curve(flightHeight, 4 * t)
    return {
      ...centre(seconds),
      y: lift.value + 0.037 * Math.sin(5.1 * t) + 0.012 * Math.sin(12.7 * t),
    }
  }

  // Both lenses are rigidly attached. The first looks across the handlebars
  // at the scarf and visor, the second looks forward from the left rear boom.
  function ride(seconds: number) {
    const { x, y, z, yaw, bank } = bikePose(seconds)
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)
    const cb = Math.cos(bank)
    const sb = Math.sin(bank)
    const mount = (right: number, height: number, back: number): Vector => {
      const across = right * cb + height * sb
      return [x + across * cy - back * sy, y + height * cb - right * sb, z + back * cy + across * sy]
    }
    const close = seconds < 45
    return {
      position: close ? mount(-1.47, 0.73, -1.4) : mount(-1.5, 1.02, 3.5),
      target: close ? mount(0, 0.77, -0.17) : mount(-0.17, 0.3, -4.2),
      up: [sb * cy, cb, sb * sy] as Vector,
      fov: ((close ? 39 : 53) * Math.PI) / 180,
    }
  }
  return { bikePose, ride }
}

// For sampling the route without a GPU survey.
export const { bikePose, ride } = createRide(() => 0)
