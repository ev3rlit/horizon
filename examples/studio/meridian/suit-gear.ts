import type { V } from './world'
type Rod = (a: V, b: V, r: number, m: number) => void
type Box = (
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  m: number,
  r: number,
) => void
const textile = 12,
  binding = 13,
  alloy = 3,
  rubber = 2,
  trim = 1
const pi = Math.PI
const pow = (x: number, p: number) => Math.sign(x) * Math.abs(x) ** p

// Structured patches share normals along a limb or shoe. Centre a finite
// difference across a seam, and use a one-sided tangent at each open end.
export function protectiveGear(points: number[], faces: number[], rod: Rod, box: Box) {
  function patch(
    rows: number,
    cols: number,
    closed: boolean,
    m: number,
    sample: (j: number, i: number) => V,
    flip = false,
  ) {
    const first = points.length / 7
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const p = sample(j, i)
        points.push(p[0], p[1], p[2], 0, 0, 0, m)
        if (j > 0 && (closed || i + 1 < cols)) {
          const a = first + j * cols + i,
            b = first + j * cols + ((i + 1) % cols)
          faces.push(a - cols, b - cols, b, a - cols, b, a)
        }
      }
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const k = 7 * (first + j * cols + i)
        const left = i > 0 ? k - 7 : closed ? k + 7 * (cols - 1) : k
        const right = i + 1 < cols ? k + 7 : closed ? k - 7 * (cols - 1) : k
        const low = j > 0 ? k - cols * 7 : k
        const high = j + 1 < rows ? k + cols * 7 : k
        const ux = points[right] - points[left],
          uy = points[right + 1] - points[left + 1],
          uz = points[right + 2] - points[left + 2]
        const vx = points[high] - points[low],
          vy = points[high + 1] - points[low + 1],
          vz = points[high + 2] - points[low + 2]
        const x = uy * vz - uz * vy,
          y = uz * vx - ux * vz,
          z = ux * vy - uy * vx
        const inv = (flip ? -1 : 1) / Math.hypot(x, y, z)
        points[k + 3] = x * inv
        points[k + 4] = y * inv
        points[k + 5] = z * inv
      }
  }

  // The heel, waist, ball and toe box have different widths. Sections
  // are measured in millimetres relative to the ankle, pointing down -Z.
  function boot(x: number, z: number, side: number) {
    type Last = [height: number, toe: number, heel: number, halfWidth: number]
    const pt = (u: number, y: number, w: number): V => [x + u * 0.001, y * 0.001, z + w * 0.001]
    function contour(section: Last, angle: number): V {
      const [height, toe, heel, width] = section
      const c = pow(Math.cos(angle), 0.745),
        s = pow(Math.sin(angle), 0.764)
      const front = 0.5 - 0.5 * c
      const arch = Math.exp(-((c - 0.245) ** 2) * 11)
      const load = 1 - 0.12 * arch * (1 - 0.6 * s * side) + 0.06 * front
      const u = width * s * load - 8.5 * side * front ** 2
      const w = heel + (toe - heel) * front
      const lift = 12 * front ** 9 + 3 * (1 - front) ** 8
      return pt(u, height + lift, w)
    }
    const last = (m: number, profile: Last[]) =>
      patch(profile.length, 40, true, m, (j, i) => contour(profile[j], (i * pi) / 20))
    // The turned-up toe, recessed shank and split transverse lugs remain
    // visible from the sides, where the salt has not packed into the tread.
    last(rubber, [
      [9, -222, 98, 84],
      [14, -238, 109, 91],
      [28, -241, 112, 92],
      [35, -237, 110, 89],
    ])
    last(binding, [
      [29, -236, 107, 88],
      [32, -242, 113, 93],
      [40, -242, 113, 93],
      [43, -239, 111, 92],
      [54, -237, 108, 91],
      [58, -233, 107, 89],
    ])
    last(alloy, [
      [39, -240, 111, 91],
      [41, -243, 114, 93.6],
      [44, -241, 113, 93],
      [45, -237, 110, 91],
    ])
    for (let j = 0; j < 9; j++) {
      const w = -210 + j * 36,
        toe = j === 0,
        wide = [67, 84, 91, 94, 89, 77, 80, 83, 75][j]
      for (const sign of [-1, 1])
        box(
          x + (sign * wide * 0.52 - 8.5 * side * (1 - j / 9) ** 2) * 0.001,
          0.0095 + (toe ? 0.006 : 0),
          z + w * 0.001,
          wide * 0.00098,
          0.023,
          0.029,
          rubber,
          0.006,
        )
    }
    // Soft overboot pulled into a stiff outsole and around the locking
    // cuff. A separate impact-resistant layer covers the tip and heel.
    last(textile, [
      [44, -229, 107, 86],
      [64, -231, 108, 88],
      [87, -220, 102, 87],
      [109, -194, 97, 84],
      [129, -151, 93, 86],
      [155, -109, 94, 88],
      [181, -83, 91, 88],
      [193, -77, 87, 84],
    ])
    last(binding, [
      [46, -236, 111, 91],
      [64, -235, 109, 91],
      [76, -231, 106, 89],
      [80, -227, 103, 87],
      [81, -218, 99, 84],
    ])
    const cap: Last[] = [
      [57, -237, 111, 92],
      [77, -235, 108, 92],
      [99, -224, 104, 90],
      [110, -209, 103, 88],
      [116, -186, 103, 85],
      [117, -161, 98, 81],
    ]
    patch(cap.length, 29, false, rubber, (j, i) => {
      const theta = pi + (i - 14) * (0.124 - 0.009 * j)
      const p = contour(cap[j], theta)
      p[1] -= Math.abs(i - 14) ** 2 * j * 0.000042
      return p
    })
    const lip = (i: number) => {
      const p = contour(cap[5], pi + (i - 14) * 0.079)
      p[1] -= Math.abs(i - 14) ** 2 * 0.00021
      return p
    }
    for (let i = 0; i < 28; i++) rod(lip(i), lip(i + 1), 0.0021, binding)
    for (const sign of [-1, 1]) {
      const a = pt(85 * sign, 68, -115),
        b = pt(82 * sign, 125, -65),
        c = pt(81 * sign, 161, -19)
      rod(a, b, 0.009, binding)
      rod(b, c, 0.009, binding)
      rod(pt(78 * sign, 75, 43), c, 0.013, binding)
      rod(pt(81 * sign, 117, -20), pt(79 * sign, 148, 24), 0.006, trim)
    }
    // Wrap each strap over the instep. A short lever and two pivots retain
    // the end on the outside, avoiding a floating bar across an empty toe.
    for (let k = 0; k < 2; k++) {
      const w = -130 + 42 * k
      const at = (t: number, offset: number, depth: number): V => {
        const a = t * 1.47
        return pt(
          (90 + depth) * Math.sin(a) - side * 4.8,
          74 + (86 + 31 * k + depth) * Math.cos(a) + offset * 0.53,
          w + offset - 3 * Math.cos(a),
        )
      }
      patch(
        5,
        25,
        false,
        binding,
        (j, i) => at(i / 12 - 1, (j - 2) * 6, 1.5 - Math.abs(j - 2) * 1.2),
        true,
      )
      for (const offset of [-9, 9])
        for (let i = -12; i < 12; i++)
          rod(at(i / 12, offset, 1.4), at((i + 1) / 12, offset, 1.4), 0.00145, alloy)
      const pin = at(side * 0.55, 0, 3)
      box(pin[0], pin[1], pin[2], 0.026, 0.025, 0.033, alloy, 0.006)
      box(pin[0] + side * 0.006, pin[1] + 0.008, pin[2], 0.016, 0.013, 0.021, rubber, 0.004)
      box(pin[0] + side * 0.006, pin[1] + 0.014, pin[2], 0.009, 0.003, 0.011, trim, 0.001)
    }
  }
  // Each digit curls over a different part of the rim. Work in a frame
  // whose positive U points outwards at either side of the instrument.
  function glove(side: number, hand: number) {
    const edge = -0.012 + side * 0.126
    const point = (u: number, h: number, w: number): V => [
      edge + side * 0.001 * u,
      hand + 0.001 * h,
      0.001 * w,
    ]
    for (let digit = 0; digit < 4; digit++) {
      const y = (digit - 1.5) * 24
      const reach = [42, 57, 65, 58][digit]
      const size = [0.89, 0.984, 1.038, 0.979][digit]
      const offset = [-2.3, 0, 1.2, 4.1][digit]
      // Cubic sweep of knuckle, proximal and distal phalanges. The distal
      // pad flattens against the recorder. Leave the joints flexible.
      function curve(t: number) {
        const f = 1 - t
        const u = 20 * f ** 3 + 3 * 21 * f * f * t - 3 * 11 * f * t * t - reach * t ** 3
        const w = -389 * f ** 3 - 3 * 447 * f * f * t - 3 * 449 * f * t * t - 431 * t ** 3
        const h =
          y +
          offset * t +
          side * (6.8 * t - 2.7) * Math.sin(digit * 0.53 + 1.09) +
          2.1 * Math.sin(t * pi)
        return { u, w, h }
      }
      const ring = (t: number, angle: number, pad: number): V => {
        const c = curve(t),
          a = curve(t - 0.001),
          b = curve(t + 0.001)
        const u = b.u - a.u,
          w = b.w - a.w
        const len = Math.hypot(u, w)
        const joint = (p: number) => Math.exp(-(((t - p) * 28) ** 2))
        const flex =
          1 - 0.106 * joint(0.427) - 0.091 * joint(0.726) + 0.054 * joint(0.375) + 0.04 * joint(0.674)
        const end = t < 0.9 ? 1 : Math.sqrt(Math.max(0.0025, 1 - ((t - 0.9) * 10) ** 2))
        const r = (14.7 - 3.4 * t) * flex * end * size + pad
        const breadth = (r * Math.cos(angle)) / len
        return point(c.u - w * breadth, c.h + 0.967 * r * pow(Math.sin(angle), 0.887), c.w + u * breadth)
      }
      patch(37, 16, true, binding, (j, i) => ring(j / 36, (2 * pi * i) / 16, 0), side > 0)
      // Insulating cloth over the back of the glove and a rubber fingertip.
      // Both layers roll into the flex grooves rather than ending as tubes.
      patch(
        26,
        13,
        false,
        textile,
        (j, i) => {
          const a = (i - 6) * 0.239
          const t = 0.019 + ((0.727 - 0.065 * (i / 6 - 1) ** 2) * j) / 25
          const taper = Math.min(1, j * 0.9, (25 - j) * 0.76, i * 0.82, (12 - i) * 0.82)
          return ring(t, a, taper * 2.06 - 0.73)
        },
        side > 0,
      )
      patch(
        11,
        16,
        true,
        rubber,
        (j, i) =>
          ring(0.736 + (0.264 * j) / 10, (2 * pi * i) / 16, Math.min(1, j / 2, (10 - j) * 0.5) * 1.09),
        side > 0,
      )
    }
    // Reinforced palm rolls around the edge into the thumb. Relief at the
    // outer seam provides a visual break between the cuff and the fingers.
    const cover = (t: number, a: number, extra: number): V =>
      point(
        12 + (26 + extra) * Math.cos(a) * (1 - 0.14 * t),
        47 * Math.sin(a) * (1 - 0.13 * t),
        -365 - 47 * t - 1.6 * Math.cos(a),
      )
    patch(
      14,
      16,
      false,
      textile,
      (j, i) => cover(j / 13, (i - 7.5) * 0.214, 2 * Math.sin((j * pi) / 13)),
      side > 0,
    )
    for (let j = 0; j < 13; j++)
      rod(cover(0.29, -1.4 + j * 0.21, 2.3), cover(0.29, -1.4 + (j + 1) * 0.21, 2.3), 0.0018, binding)
  }
  // Fit the gasket to the actual intersection of the lens and socket.
  // An ellipse in a plane would sink into the housing above the temples.
  function visorSeal() {
    const count = 112
    function surface(a: number, b: number, shell: number): V {
      const r = Math.sin(b)
      return [
        0.008 + (0.165 + shell) * Math.sin(a) * r,
        1.639 + (0.141 + shell) * Math.cos(a) * r,
        -0.145 - (0.155 + shell) * Math.cos(b),
      ]
    }
    const contact = Array.from({ length: count }, (_, i) => {
      const a = i * ((2 * pi) / count)
      let lo = 0,
        hi = 0.56 * pi
      for (let n = 0; n < 22; n++) {
        const b = 0.5 * (lo + hi)
        const [x, y, z] = surface(a, b, 0)
        const d = ((x - 0.008) / 0.178) ** 2 + ((y - 1.645) / 0.161) ** 2 + ((z + 0.109) / 0.171) ** 2
        if (d > 1) lo = b
        else hi = b
      }
      return [a, 0.5 * (lo + hi)]
    })
    function rim(m: number, profile: number[][]) {
      patch(
        profile.length,
        count,
        true,
        m,
        (j, i) => surface(contact[i][0], contact[i][1] + profile[j][0], profile[j][1]),
        true,
      )
    }
    rim(rubber, [
      [-0.055, -0.001],
      [-0.051, 0.003],
      [-0.041, 0.004],
      [0.056, 0.005],
      [0.079, 0.003],
      [0.084, -0.002],
    ])
    rim(alloy, [
      [-0.023, 0.003],
      [-0.019, 0.005],
      [0.033, 0.0065],
      [0.041, 0.0035],
    ])
    rim(binding, [
      [0.045, 0.004],
      [0.05, 0.007],
      [0.069, 0.007],
      [0.073, 0.005],
    ])
    for (let k = 0; k < count; k += 7) {
      const [a, b] = contact[k]
      const p = surface(a, b + 0.011, 0.0063)
      const q = surface(a, b + 0.011, 0.0078)
      rod(p, q, 0.0026, rubber)
      box(q[0], q[1], q[2], 0.0028, 0.0028, 0.0028, alloy, 0.0012)
    }
  }
  function webbing(side: number) {
    // The load-bearing belts run from the chest couplings over the
    // insulated shoulder to the pack. Sewn edges roll with the webbing.
    const path = [
      [1.111, -0.177, 0.107],
      [1.162, -0.195, 0.116],
      [1.281, -0.194, 0.125],
      [1.361, -0.192, 0.137],
      [1.403, -0.181, 0.147],
      [1.448, -0.124, 0.166],
      [1.466, -0.072, 0.17],
      [1.471, -0.017, 0.172],
      [1.46, 0.045, 0.169],
      [1.435, 0.098, 0.151],
      [1.398, 0.151, 0.149],
    ]
    function strap(j: number, t: number, h: number): V {
      const [y, z, u] = path[j],
        [y0, z0] = path[Math.max(0, j - 1)],
        [y1, z1] = path[Math.min(j + 1, path.length - 1)]
      const d = Math.hypot(y1 - y0, z1 - z0)
      const o = h - 0.006 * t * t - 0.008 * t
      return [side * (u + 0.026 * t), y + (o * (z1 - z0)) / d, z - (o * (y1 - y0)) / d]
    }
    patch(path.length, 9, false, binding, (j, i) => strap(j, i * 0.25 - 1, 0.003), side > 0)
    for (const t of [-0.89, 0.89]) {
      for (let j = 0; j + 1 < path.length; j++)
        rod(strap(j, t, 0.003), strap(j + 1, t, 0.003), 0.0017, alloy)
    }
  }
  return { boot, glove, visorSeal, webbing }
}
