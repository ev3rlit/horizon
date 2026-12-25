import { add, scale, type Vec } from '../../../../packages/reference/src/math'
import { along, east, lerp, Mesh, north, up, type Finish } from './mesh'

// Catenary approximation. Short straight spans all reuse the same unit block.
export function cable(m: Mesh, a: Vec, b: Vec, sag: number, width: number, spans = 6) {
  let p = a
  for (let i = 1; i <= spans; i++) {
    const t = i / spans
    const q = along(lerp(a, b, t), up, -sag * 4 * t * (1 - t))
    m.beam(p, q, width, 'iron')
    p = q
  }
}

export function rail(
  m: Mesh,
  a: Vec,
  b: Vec,
  bays: number,
  height: number,
  width: number,
  tag?: string,
) {
  const raised = (p: Vec, t: number) => along(p, up, height * t)
  for (let i = 0; i <= bays; i++) {
    const p = lerp(a, b, i / bays)
    m.beam(p, raised(p, 1), width * 0.91, 'iron')
    if (width >= 0.04 && width < 0.07)
      m.box(raised(p, 0.1), [width * 1.6, height * 0.2, width * 1.6], 'steel')
  }
  m.beam(raised(a, 1), raised(b, 1), width, 'iron', tag)
  m.beam(raised(a, 0.57), raised(b, 0.57), width * 0.78, 'iron')
  m.beam(
    along(raised(lerp(a, b, 0.0004), 1), up, width * 0.56),
    along(raised(lerp(a, b, 0.9996), 1), up, width * 0.56),
    width * 0.57,
    'frost',
    tag,
  )
}

export function mast(
  m: Mesh,
  foot: Vec,
  h: number,
  base: number,
  cap: number,
  bays: number,
  width: number,
  mat: Finish = 'steel',
) {
  const corners = [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ]
  const point = (i: number, level: number): Vec => {
    const t = level / bays,
      half = 0.5 * (base + (cap - base) * t)
    const [x, z] = corners[i % 4]
    return add(foot, [half * x, h * t, half * z])
  }
  for (let i = 0; i < 4; i++) {
    m.beam(point(i, 0), point(i, bays), width, mat)
    for (let j = 0; j < bays; j++) {
      const a = point(i, j),
        b = point(i + 1, j)
      m.beam(a, b, width * 0.65, mat)
      m.beam(a, point(i + 1, j + 1), width * 0.64, mat)
      if (i < 2 || base >= 4) m.beam(b, point(i, j + 1), width * 0.55, mat)
    }
  }
  m.beam(foot, along(foot, up, h), width * 1.15, 'iron')
}

export function dish(m: Mesh, centre: Vec, axis: Vec, radius: number, tag?: string) {
  m.part('Receiver', centre, axis, [radius, radius, radius], tag)
}

export function aerial(m: Mesh, p: Vec, h: number, width: number) {
  m.beam(along(p, up, h * 0.25), along(p, up, h), width * 0.42, 'iron')
  m.beam(p, along(p, up, h * 0.29), width, 'steel')
  if (width < 0.09) m.beam(along(p, up, h * 0.18), along(p, up, h * 0.29), width * 1.4, 'iron')
}

export function beacon(m: Mesh, p: Vec, size: number, tag?: string) {
  m.box(along(p, up, -size * 0.78), [size, size, size], 'steel')
  m.lamp(p, scale(east, size), scale(up, size * 0.8), [42, 3.8, 1.4], tag)
}

export function deck(m: Mesh) {
  m.group = 'deck'
  m.box([-2.81, -0.23, 26.25], [8.18, 0.46, 51.5], 'snow')
  m.group = 'guard'
  for (const right of [false, true]) {
    const x = right ? 1.248 : -6.88
    const a: Vec = [x, 0, right ? 0.17 : 4.5]
    const b: Vec = [x, 0, right ? 37.67 : 21]
    const height = right ? 1.068 : 0.611
    rail(m, a, b, right ? 25 : 11, height, right ? 0.031 : 0.036, right ? 'starboard-rail' : 'port-rail')
    for (const h of [0.07, 0.23, 0.4]) {
      const start = along(a, up, h * height),
        end = along(b, up, h * height)
      m.beam(start, end, h < 0.1 ? 0.054 : 0.023, 'iron')
      m.beam(along(start, up, 0.019), along(end, up, 0.019), 0.014, 'patch')
    }
    for (let z = a[2]; z < b[2] - 0.01; z += 1.5) {
      const side = right ? -1 : 1
      const start: Vec = [x + side * 0.031, height * 0.5, z]
      cable(m, start, along(start, north, 1.5), 0.047 + 0.033 * Math.sin(z * 3), 0.015, z > 10 ? 2 : 4)
      m.box([x, 0.046, z], [0.14, 0.09, 0.147], 'iron')
      if (right && z < 10) {
        for (const y of [0.26, 0.59, 1.021]) {
          m.box([x, y, z], [0.052, 0.038, 0.061], 'zinc')
          m.disc([x - 0.024, y, z], [-1, 0, 0], 0.012, 0.009, 'steel')
        }
      }
    }
    for (let z = a[2] + 0.75; z < b[2]; z += 1.5) {
      m.beam([x, 0, z], [x, height * 0.58, z], 0.027, 'iron')
    }
  }
  // Retaining clips under the top handrail, modelled only on the
  // walkable side of the first seven bays.
  for (let i = 0; i < 7; i++) {
    const z = 0.17 + i * 1.5
    m.box([1.23, 1.041, z], [0.056, 0.066, 0.079], 'iron')
    m.beam([1.204, 1.047, z - 0.155], [1.204, 1.047, z + 0.151], 0.019, 'zinc')
    m.beam([1.246, 0.079, z], [1.246, 0.237, z + 0.135], 0.026, 'steel')
  }
  // A service gap in the port parapet opens onto the lower loading bay.
  m.box([-7.14, -0.24, 36.5], [0.5, 0.46, 33], 'snow')
  for (const z of [14.65, 18.9, 20.5, 23.5, 24.3, 27.3]) {
    const x = z === 14.65 ? 0.73 : 0.81 + Math.sin(z) * 0.19
    m.disc([x, 0, z], up, 0.218, 0.38, 'oxide', z === 14.65 ? 'drum' : 'cargo')
    for (const y of [0.096, 0.29, 0.38])
      m.disc([x, y, z], up, 0.224, 0.045, y > 0.36 ? 'frost' : 'iron', 'cargo')
  }
  for (const z of [15.31, 19.6, 25.5, 28]) m.box([0.84, 0.18, z], [0.49, 0.36, 0.55], 'steel')
}

export function stairs(m: Mesh) {
  m.group = 'stairs'
  m.box([-10.65, -0.39, 10.2], [7.5, 0.7, 3.7], 'patch')
  m.box([-10.02, 2.34, 14.55], [2.7, 0.3, 1.7], 'iron')
  m.box([-10.02, 2.5, 14.55], [2.74, 0.055, 1.74], 'patch')
  for (const x of [-10.97, -9.39]) {
    const a: Vec = [x + 0.75, 0, 9.51],
      b: Vec = [x, 2.5, 13.75]
    m.beam(a, b, 0.121, 'iron')
    m.beam(along(a, up, 0.077), along(b, up, 0.077), 0.055, 'patch')
    rail(m, a, b, 4, 0.78, 0.036)
    cable(m, add(a, [0, 0.69, 0]), add(b, [0, 0.73, 0]), 0.18, 0.017, 9)
    rail(m, b, along(b, north, 1.23), 1, 0.83, 0.045)
    m.beam([x, 2.25, 13.78], [x, 0.87, 15.25], 0.13, 'iron')
  }
  for (let i = 0; i < 14; i++) {
    const t = (i + 0.5) / 14
    const p: Vec = [-10.18 + 0.75 * (1 - t), (2.5 * (i + 1)) / 14, 9.51 + 4.24 * t]
    m.box(p, [1.63, 0.072, 0.314], 'iron')
    m.box(along(p, up, 0.048), [1.59, 0.032, 0.29], i % 4 === 0 ? 'steel' : 'patch')
    for (const shift of [-0.56, 0.56]) {
      m.box(add(p, [shift, 0.069, 0]), [0.44 + 0.17 * Math.sin(i * 0.87 + shift), 0.023, 0.28], 'frost')
    }
    m.box(add(p, [0, 0.064, 0]), [0.055, 0.019, 0.314], 'steel')
    m.box(add(p, [0, 0.018, -0.154]), [1.65, 0.018, 0.022], 'zinc')
  }
  for (const x of [-11.87, -9.06, -8.54]) {
    m.beam([x, -0.1, 14.95], [x, 2.3, 14.95], 0.15, 'steel')
    m.beam([x, 0.45, 14.9], [x, 0.45, 12.51], 0.073, 'iron')
  }
  rail(m, [-14.3, -0.06, 10.4], [-11.28, -0.06, 10.4], 3, 1, 0.052)
  for (const z of [8.51, 9.27, 11.87]) {
    m.beam([-13.82, 0, z], [-6.91, 0, z], 0.097, 'iron')
    m.beam([-13.82, 0.06, z], [-6.91, 0.06, z], 0.035, 'frost')
  }
  for (const x of [-12.33, -11.42, -9.05, -8.18]) {
    m.beam([x, -0.09, 8.38], [x, -0.09, 12.02], 0.18, 'iron')
    m.beam([x, -0.06, 12.02], [x, -1.31, 15.28], 0.18, 'steel')
  }
  m.part('Winch', [-12.72, 0.37, 10.68], [0, 0, -1], [0.9, 0.94, 0.8])
  for (let i = 0; i < 3; i++) {
    m.beam([-10.91, 1.73 - i * 0.16, 14.72], [-9.12, 1.73 - i * 0.16, 14.72], 0.086, 'iron')
    m.beam([-9.14, 1.73 - i * 0.16, 14.72], [-9.14, 0.19, 14.72 - i * 0.11], 0.069, 'steel')
  }
  // Hydraulic manifold on the landing. The loops, cradles and union
  // collars share the same two stock sections as the safety rails.
  m.box([-9.31, 1.06, 14.49], [1.62, 1.97, 0.58], 'steel')
  m.box([-9.31, 1.08, 14.18], [1.44, 1.79, 0.13], 'patch')
  for (const h of [1.91, 1.17, 0.48]) {
    m.beam([-10.04, h, 14.05], [-8.71, h, 14.05], 0.071, 'iron')
    m.beam([-10.04, h + 0.039, 14.05], [-8.71, h + 0.039, 14.05], 0.024, 'frost')
    m.beam([-10.05, h, 14.05], [-10.12, h - 0.097, 14.05], 0.069, 'iron')
    m.beam([-10.12, h - 0.097, 14.05], [-10.12, h - 0.29, 14.05], 0.069, 'iron')
    m.disc([-9.7, h, 14.05], [1, 0, 0], 0.074, 0.12, 'zinc')
  }
  m.box([-9.37, 1.51, 14.074], [1.04, 0.27, 0.141], 'iron')
  for (let i = 0; i < 6; i++) m.box([-9.78 + 0.16 * i, 1.51, 13.99], [0.069, 0.17, 0.04], 'steel')
  m.beam([-8.89, 2.36, 13.71], [-8.77, 0.06, 13.81], 0.097, 'zinc')
  m.beam([-8.74, 2.36, 13.89], [-8.57, 0.06, 14.04], 0.081, 'iron')
  cable(m, [-8.95, 2.62, 13.61], [-8.38, 2.21, 14.06], 0.54, 0.046)
  rail(m, [-11.11, 0, 9.45], [-10.24, 0, 9.45], 1, 0.78, 0.046)
  rail(m, [-8.61, 0, 9.45], [-6.98, 0, 9.45], 2, 0.78, 0.046)
  cable(m, [-10.93, 2.65, 13.69], [-8.94, 2.65, 13.69], 0.42, 0.037)
  m.lamp([-11.17, 2.92, 13.85], [0.37, 0, 0], [0, 0.29, 0], [35, 21, 9], 'stair-lamp')
  m.box([-11.13, 3.117, 13.96], [0.56, 0.122, 0.5], 'steel')
  m.beam([-11.22, 3.093, 13.94], [-11.22, 3.07, 15.25], 0.11, 'iron')
  m.lamp([-11.13, 3.04, 13.98], [-0.48, 0, 0], [0, 0, 0.4], [39, 23, 9])
  for (const x of [-10.79, -9.56]) {
    m.beam([x, 2.64, 13.8], [x, 2.95, 13.8], 0.038, 'zinc')
    m.beam([x, 2.94, 13.8], [x, 2.94, 14.73], 0.043, 'iron')
  }
}

// A continuous snow apron ties the bases together below the catwalk. Keep
// its broad folds on the common shell; no tessellated snow displacement.
export function foundations(m: Mesh) {
  m.group = 'snowfield'
  const sections = [
    [-120, -17],
    [0, -17],
    [18, -17],
    [35, -21.1],
    [43, -23.3],
    [49, -24.26],
    [57, -28.28],
    [69, -28.91],
    [180, -31.4],
  ]
  const rows = [-16, 36, 55, 76, 215]
  function point(i: number, j: number): Vec {
    const [x, y] = sections[i]
    const z = rows[j]
    return [x, y + 0.32 * Math.sin(0.19 * x + z * 0.31) - Math.max(0, z - 57) * 0.064, z]
  }
  for (let i = 1; i < sections.length; i++)
    for (let j = 1; j < rows.length; j++) {
      m.quad(point(i - 1, j - 1), point(i, j - 1), point(i, j), point(i - 1, j), 'snow')
    }
  m.group = 'substructure'
  for (const z of [3, 11, 19, 27, 35, 43, 51]) {
    for (const x of [-6, 0.48]) m.box([x, -9.32, z], [0.44, 17.96, 0.51], 'steel')
    m.box([-2.76, -0.69, z], [8.09, 0.52, 0.69], 'iron')
    m.beam([0.48, -10, z], [-6, -1, z], 0.19, 'steel')
    m.beam([-6, -10, z], [0.48, -1, z], 0.19, 'steel')
    if (z >= 19) m.box([-9.3, -9.78, z], [0.84, 16.7, 1.23], 'steel')
  }
}
