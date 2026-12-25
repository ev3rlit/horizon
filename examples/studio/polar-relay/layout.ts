// The R4 survey remains a reproducible, compact control. The production
// scene derives its hardware from those same wall frames, pivots and tags.
import {
  add,
  cross,
  dot,
  length,
  scale,
  sub,
  unit,
  type Vec,
} from '../../../packages/reference/src/math'
import type { Placement, Station } from './reference/instances'
import { type Archive, cutFor } from './archive'

export type Fixture = {
  name: string
  tag: string
  p: Vec
  u: Vec
  v: Vec
  w: Vec
  wear: number
}
export type Layout = ReturnType<typeof layout>
export const up: Vec = [0, 1, 0]
const front: Vec = [0, 0, 1]
const right: Vec = [1, 0, 0]
export const centre = (item: Placement) => add(item.p, scale(add(item.u, add(item.v, item.w)), 0.5))
export function layout(station: Station, archive: Archive) {
  const fixtures: Fixture[] = []
  const replaced: number[] = []
  const brackets: Placement[] = []
  // Share the stock section for brackets. Its origin is a corner, while
  // appliances and their fasteners are specified about the middle.
  function pad(tag: string, c: Vec, size: Vec, normal: Vec = front, material = 6) {
    const u = scale(unit(cross(up, normal)), size[0])
    const v = scale(up, size[1])
    const w = scale(unit(normal), size[2])
    brackets.push({
      model: 'Block',
      material,
      tag,
      p: sub(c, scale(add(u, add(v, w)), 0.5)),
      u,
      v,
      w,
      first: -1,
    })
  }
  function addPart(name: string, tag: string, p: Vec, dims: Vec, normal: Vec = front, wear = 0) {
    if (!archive.parts[name]) throw new Error('Unknown module ' + name)
    const u = unit(cross(up, normal))
    fixtures.push({
      name,
      tag,
      p,
      u: scale(u, dims[0]),
      v: scale(up, dims[1]),
      w: scale(unit(normal), dims[2]),
      wear,
    })
  }
  // The survey hatch centres used narrow placeholders. Leave room for
  // the full opening, the switch plate and the adjoining lamp brackets.
  const clearances = new Map([
    [3216, 32.33],
    [3747, 36.65],
    [4777, 48.82],
    [5457, 55.68],
    [6065, 61.76],
  ])
  const close = (x: number, y: number) => Math.abs(x - y) < 1e-4
  for (const [index, part] of station.placements.entries()) {
    const { p, u, v, w, model, tag, material } = part
    const [width, height, depth] = [length(u), length(v), length(w)]
    const c = centre(part)
    if (model === 'Hatch') {
      const n = unit(scale(v, -1))
      const top = tag === 'hatch'
      const origin: Vec = top
        ? [p[0], 3.62, p[2]]
        : [p[0], 1.23, -(clearances.get(Math.round(-100 * p[2])) ?? -p[2])]
      addPart(
        'Door',
        tag,
        add(origin, scale(n, 0.058)),
        [1.52 * width, top ? 2.22 : 2.4, 0.24 * height],
        n,
      )
      addPart(
        'Switch',
        tag,
        add(add(origin, scale(unit(u), -0.76 * width - 0.105)), scale(n, 0.095)),
        [0.143, 0.37, 0.12],
        n,
      )
      replaced.push(index)
    } else if (model === 'Exchanger') {
      // Keep the mount plane and the shaft centre fixed for all cuts.
      const s = width,
        n = unit(scale(v, -1))
      addPart(
        'Condenser',
        tag,
        add(add(add(p, scale(u, 0.007)), scale(v, 0.029)), scale(w, 0.304)),
        scale(archive.parts.Condenser.size, s),
        n,
        part.wear,
      )
      replaced.push(index)
    } else if (model === 'Winch' && tag === 'fittings') {
      addPart('Hoist', tag, [p[0], 3.034, p[2] + 0.17], [1.53, 1.54, 0.73])
      pad(tag, [p[0], 3.85, p[2] + 0.17], [1.92, 0.115, 0.28], front, 4)
      for (const side of [-0.85, 0.85])
        pad(tag, [p[0] + side, 3.86, -14.85], [0.13, 0.15, 1.02], front, 5)
      replaced.push(index)
    } else if (model === 'Winch') {
      addPart('Generator', tag, [p[0], 0.326, p[2]], [0.93, 0.65, 0.64], scale(v, -1))
      replaced.push(index)
    } else if (tag === 'drum' || tag === 'cargo') {
      if (model === 'Cylinder' && depth > 0.3) {
        const a = 0.55 * Math.sin(7 * p[2])
        addPart('Drum', tag, [p[0], 0.324, p[2]], [0.438, 0.65, 0.438], [Math.sin(a), 0, Math.cos(a)])
      }
      replaced.push(index)
    } else if (tag === 'guard' && model === 'Block' && Math.abs(width - 0.49) < 0.001) {
      addPart('Tools', 'cargo', [c[0], 0.17, c[2]], [0.48, 0.36, 0.325], [0.35, 0, 0.936])
      replaced.push(index)
    } else if (
      tag === 'service' &&
      c[2] < -21 &&
      c[2] > -22.55 &&
      c[1] < 1 &&
      (close(width, 0.062) || close(width, 0.064))
    ) {
      // Replace the three square hose placeholders with flanged pipework.
      replaced.push(index)
    } else if (
      tag === 'fittings' &&
      close(width, 0.024) &&
      c[0] > -12.29 &&
      c[0] < -11.32 &&
      c[1] > 3.73 &&
      c[1] < 6.5
    ) {
      replaced.push(index)
    } else if (
      tag === 'fittings' &&
      model === 'Block' &&
      width > 0.033 &&
      c[0] > -12.55 &&
      c[0] < -11.49 &&
      c[1] > 2.98 &&
      c[1] < 4.55 &&
      c[2] < -15.095 &&
      c[2] > -15.28
    ) {
      // The covered fuse cabinet and its inset each occupied this panel.
      replaced.push(index)
    } else if (
      tag === 'service' &&
      c[2] > -17.46 &&
      c[2] < -17.13 &&
      c[1] > 3.2 &&
      c[1] < 3.95 &&
      width < 0.72
    ) {
      replaced.push(index)
    } else if (
      tag === 'service' &&
      model === 'Block' &&
      c[2] < -19.4 &&
      ((close(width, 0.083) && close(depth, 11.65)) ||
        (close(width, 0.24) && close(height, 0.086)) ||
        (close(width, 1.7) && close(height, 2.32)) ||
        (close(width, 1.51) && close(height, 2.15)) ||
        ((close(width, 0.073) || close(width, 0.056)) && close(depth, 2.13)) ||
        (close(width, 0.081) && depth > 2 && depth < 2.13 && c[1] < 1.2))
    ) {
      // Remove the conduit stock, clips and flat vent panels as a unit.
      replaced.push(index)
    } else if (tag === 'service' && material === 9 && Math.abs(width - 0.034) < 0.0001) {
      // The original yellow handle was a separate block in front of the door.
      replaced.push(index)
    } else if (tag === 'stairs' && width > 2.6 && width < 2.8 && Math.abs(c[2] + 14.55) < 0.01) {
      replaced.push(index)
    } else if (
      tag === 'service' &&
      material === 6 &&
      Math.abs(width - 1.31) < 0.001 &&
      Math.abs(height - 0.045) < 0.001
    ) {
      replaced.push(index)
    } else if (
      model === 'Block' &&
      material === 8 &&
      depth < 0.16 &&
      width > 0.38 &&
      height > 0.36 &&
      Math.abs(w[1]) < 0.001 &&
      Math.abs(w[2]) < 0.16 &&
      c[1] > 0.6 &&
      !(tag === 'fittings' && c[1] > 9.8)
    ) {
      // Leave luminous windows unobstructed. The sill and gasket still
      // locate the recessed window within its original opening.
      const normal = unit(w)
      addPart(
        'Window',
        tag,
        add(c, scale(normal, 0.105)),
        [width + 0.033, height + 0.018, 0.163],
        normal,
      )
      replaced.push(index)
    } else if (
      model === 'Block' &&
      tag === 'stairs' &&
      height < 0.08 &&
      Math.abs(v[1]) > 0.01 &&
      Math.abs(u[0]) > 0.05 &&
      c[0] > -10.8 &&
      c[0] < -8.78 &&
      c[2] < -9.5 &&
      c[2] > -13.75 &&
      Math.abs(w[2]) > 0.021 &&
      Math.abs(w[2]) <= 0.315 &&
      c[1] > 0.15 &&
      c[1] < 2.65
    ) {
      replaced.push(index)
    } else if (
      model === 'Block' &&
      tag === 'fittings' &&
      c[1] > 2.81 &&
      c[1] < 7.2 &&
      c[0] > -15.63 &&
      c[0] < -15.17 &&
      Math.abs(c[2] + 15.11) < 0.01 &&
      width < 0.36
    ) {
      replaced.push(index)
    }
  }
  // The flight runs up the diagonal while the handrail anchors stay on
  // the survey. The landing is level and seats directly below the door.
  addPart('Steps', 'stairs', [-9.8, 1.295, -11.625], [4.34, 2.61, 1.62], [4.24, 0, -0.75])
  addPart('Ladder', 'fittings', [-15.26, 5.08, -15.11], [0.47, 4.47, 0.09])
  addPart('Landing', 'stairs', [-10.02, 2.28, -14.5], [2.89, 0.51, 1.69])
  // Close the ladder well in the source landing at the door threshold.
  pad('stairs', [-10.02, 2.477, -14.5], [2.73, 0.088, 1.57], front, 3)
  addPart('Balustrade', 'stairs', [-11.38, 2.99, -14.45], [1.51, 0.92, 0.38], [-1, 0, 0])
  addPart('Balustrade', 'stairs', [-8.64, 2.99, -14.45], [1.51, 0.92, 0.38], right)
  for (const x of [-11.21, -8.81]) {
    for (const d of [13.73, 15.16]) pad('stairs', [x, 2.98, -d], [0.05, 0.94, 0.05])
    pad('stairs', [x, 3.04, -14.445], [0.041, 0.041, 1.5])
  }
  for (const y of [3.04, 4.98, 7.08])
    for (const x of [-15.46, -15.06]) pad('fittings', [x, y, -15.2], [0.048, 0.064, 0.246])
  // The near deck is in positive north, written as negative Z in the renderer.
  function mount(name: string, tag: string, root: Vec, out: number, size: Vec, n: Vec) {
    const anchor = (z: number) => add(root, scale(n, z))
    addPart(name, tag, anchor(out + size[2] * 0.5), size, n)
    if (name === 'Valve' || name === 'Offset') return
    if (name === 'Ladder') {
      for (const sign of [-1, 1])
        for (let k = 0; k < 5; k++)
          pad(
            tag,
            add(add(anchor(out * 0.5), scale(unit(cross(up, n)), 0.3 * sign)), [0, k * 1.93 - 3.83, 0]),
            [0.079, 0.082, out + 0.064],
            n,
          )
    } else if (name === 'Riser') {
      for (const sign of [-1, 1])
        pad(
          tag,
          add(anchor(out * 0.5), [0, sign * size[1] * 0.4, 0]),
          [size[0] * 0.93, 0.063, out + 0.11],
          n,
        )
    } else {
      const multiplier = name === 'Camera' ? 0.29 : name === 'Junction' ? 0.34 : 0.94
      pad(tag, anchor(out * 0.5), [size[0] * multiplier, size[1] * multiplier, out + 0.028], n)
    }
  }
  // flanges measured in the bounds of the asymmetrical valve asset
  function column(
    tag: string,
    root: Vec,
    n: Vec,
    start: number,
    end: number,
    out: number,
    width: number,
    h: number,
  ) {
    const factor = width / 0.153
    const size = scale([0.24, 0.36, 0.29], factor)
    const bay = (y: number) => add(root, scale(up, y))
    const center = add(bay(h), scale(unit(cross(up, n)), 0.11534 * size[0]))
    const run = (a: number, b: number) =>
      mount('Riser', tag, bay((a + b) * 0.5), out, [width, b - a, width], n)
    run(start, h - size[1] * 0.5)
    mount('Valve', tag, center, out + width * 0.5 - 0.33479 * size[2], size, n)
    run(h + size[1] * 0.5, end)
  }
  const wall = (name: string, x: number, y: number, out: number, size: Vec) =>
    mount(name, 'fittings', [x, y, -15.3], out, size, front)
  const side = (name: string, d: number, h: number, out: number, size: Vec) =>
    mount(name, 'service', [-7.35, h, -d], out, size, right)
  wall('Vent', -16.37, 9.95, 0.16, [0.96, 0.29, 0.084])
  wall('Vent', -15.26, 7.51, 0.16, [0.63, 0.28, 0.08])
  wall('Diffuser', -13.36, 3.49, 0.16, [0.8, 0.36, 0.09])
  wall('Junction', -11.31, 5.12, 0.16, [0.34, 0.34, 0.09])
  wall('Junction', -12.34, 6.63, 0.11, [0.245, 0.245, 0.105])
  wall('Offset', -17.62, 7.09, 0.09, [0.41, 3.27, 0.116])
  wall('Riser', -17.43, 4.37, 0.09, [0.114, 2.23, 0.115])
  wall('Switch', -17.25, 4.37, 0.09, [0.18, 0.45, 0.14])
  wall('Offset', -16.89, 4.7, 0.085, [0.42, 2.54, 0.157])
  wall('Cabinet', -17.12, 1.21, 0.134, [0.68, 1.36, 0.45])
  wall('Camera', -11.09, 7.32, 0.08, [0.25, 0.36, 0.62])
  wall('Breakers', -12.18, 3.66, 0.096, [1.12, 1.31, 0.7])
  wall('Sconce', -16.36, 10.38, 0.095, [0.192, 0.301, 0.11])
  column('fittings', [-15.96, 0, -15.3], front, 0.185, 2.175, 0.145, 0.15, 0.83)
  addPart('Cabinet', 'stairs', [-8.97, 1.06, -13.86], [0.55, 1.2, 0.41])
  addPart('Valve', 'stairs', [-9.8, 1.17, -14.036], [0.28, 0.42, 0.335])
  addPart('Elbow', 'stairs', [-9.87, 0.55, -14.01], [0.42, 0.43, 0.19])
  for (const d of [22.39, 25.51, 30.797, 34.8, 43.49, 46.39]) {
    side('Vent', d, 1.869, 0.14, [1.083, 0.566, 0.12])
    side('Junction', d - 0.42, 2.32, 0.11, [0.21, 0.21, 0.09])
  }
  for (const d of [24.3, 29.99, 33.31, 37.85, 44.28, 47.32, 54.35, 60.45])
    side('Sconce', d, 1.73, 0.217, [0.35, 0.53, 0.168])
  for (const [d, h] of [
    [20.58, 5.49],
    [21.53, 1.23],
    [45.82, 5.66],
  ]) {
    addPart('Sconce', 'service', [-6.866, h, -d + 0.052], [0.41, 0.52, 0.178], [0.16, 0, 0.42])
  }
  for (const d of [20.37, 23.69, 32.08, 35.53, 48.07]) {
    const overWindow = d === 32.08 || d === 48.07
    side('Junction', d, 4.43, overWindow ? 0.28 : 0.08, [0.23, 0.226, overWindow ? 0.072 : 0.3])
    side('Junction', d + 3.3, 4.69, 0.08, [0.23, 0.226, 0.24])
    side('Junction', d, 3.889, 0.284, [0.16, 0.18, 0.18])
    // The cable gland is set into the wall at the termination of each drop.
    pad('service', [-7.037, 0.278, -d - 0.93], [0.105, 0.109, 0.656], right, 7)
  }
  for (const d of [19.56, 24.83, 29.642, 33.77, 44.92, 50.76, 57.58]) {
    for (const h of [4.38, 7.28, 10.18]) side('Riser', d, h, 0.083, [0.153, 2.9, 0.153])
    column('service', [-7.35, 0, -d], right, 0.03, 2.93, 0.083, 0.153, 1.27)
  }
  for (const d of [22.369, 25.6, 30.887, 39.35, 46.42, 53.658])
    side('Cabinet', d, 0.77, 0.203, [0.61, 1.32, 0.47])
  for (let i = 0; i < 3; i++) {
    const d = 21.656 + i * 0.158
    // Orthogonal frame, mapping the riser's local Y axis along the run.
    const inlet: Vec = [-7.322, 0.731, -d],
      bend: Vec = [-6.53, 0.246, -d],
      outlet: Vec = [-5.43, -0.031, -d]
    for (const [a, b] of [
      [inlet, bend],
      [bend, outlet],
    ]) {
      const v = sub(b, a),
        u: Vec = [0, 0, 0.107],
        w = scale(unit(cross(u, v)), 0.107)
      fixtures.push({ name: 'Riser', tag: 'service', p: scale(add(a, b), 0.5), u, v, w, wear: 0 })
    }
    pad('service', bend, [0.128, 0.132, 0.131], right, 5)
  }
  side('Breakers', 20.86, 0.875, 0.12, [0.69, 0.77, 0.52])
  side('Camera', 20.18, 6.37, 0.18, [0.214, 0.318, 0.601])
  side('Camera', 37.26, 6.37, 0.18, [0.214, 0.318, 0.601])
  addPart('Hoist', 'service', [-6.38, 1.64, -26.1], [1.21, 1.14, 0.394], right)
  pad('service', [-6.38, 2.173, -26.1], [1.35, 0.094, 0.22], right, 4)
  // Rooftop trunking, mast terminal banks and the service bridge use
  // the same kit as the facade. No baked world-space copy of a fitting.
  for (const d of [24.8, 26.9, 33.81, 40.9, 46.7])
    addPart('Duct', 'rooftop', [-8.22, 12.63, -d], [0.97, 0.46, 0.97])
  for (const [x, y, d] of [
    [-14.72, 12.29, 15.66],
    [-7.97, 13.01, 20.04],
    [5.53, 11.7, 53.55],
    [5.5, 20.13, 53.97],
    [43.72, 10.21, 54.08],
    [43.71, 21.9, 54.5],
  ])
    addPart('Insulators', 'tower', [x, y, -d], [1.04, 0.4, 0.42])
  for (const d of [5.06, 11.54]) {
    addPart('Vent', 'centre', [d, 2.26, -51.83], [2.42, 0.89, 0.24])
    addPart('Duct', 'centre', [d, 8.74, -55.2], [1.8, 0.83, 1.91])
  }
  // Use the local frame of each surveyed shelter, also on the rotated
  // eastern outpost. Front panels are four metres out from its origin.
  for (const hub of station.placements.filter((p) => p.model === 'Shelter')) {
    const east = hub.tag === 'east-module',
      tag = east ? 'east' : 'centre'
    const direction = unit(hub.u),
      n = unit(scale(hub.v, -1))
    const bay = (x: number, y: number, z = 4): Vec =>
      add(add([hub.p[0], y, hub.p[2]], scale(direction, x)), scale(n, z))
    for (const x of east ? [-6.47, 3.284, 7.47] : [-5.7, 5.94]) {
      for (const y of [4.05, 6.84]) mount('Riser', tag, bay(x, y), 0.16, [0.195, 2.79, 0.195], n)
      column(tag, bay(x, 0), n, -0.135, 2.655, 0.16, 0.195, 1.36)
      mount('Junction', tag, bay(x - 0.34, 5.64), 0.21, [0.39, 0.39, 0.14], n)
    }
    const offset = east ? 4.56 : -0.29
    mount('Ladder', tag, bay(offset, 4.45), 0.31, [0.68, 8.65, 0.14], n)
    for (const x of [-2.8, 1.813]) {
      mount('Vent', tag, bay(x, 5.97), 0.24, [1.81, 0.69, 0.18], n)
      mount('Cabinet', tag, bay(x, 3.54), 0.18, [0.83, 1.39, 0.49], n)
      addPart('Duct', tag, bay(x, 8.87, 2.64), [1.23, 0.74, 1.31], n)
    }
    mount('Camera', tag, bay(3.85, 4.48), 0.18, [0.36, 0.46, 0.99], n)
    if (east) mount('Door', tag, bay(-4.96, 1.72), 0.23, [1.56, 2.56, 0.24], n)
  }
  pad('bridge', [14.19, -0.416, -51.34], [3.51, 1.57, 1.71], front, 3)
  for (const [x, y, d] of [
    [13.11, 0.39, 47.95],
    [25.5, 0.39, 47.5],
    [38.43, 0.39, 47.03],
  ]) {
    addPart('Cabinet', 'bridge', [x, y + 0.68, -d - 0.51], [0.66, 1.37, 0.45])
    addPart('Junction', 'bridge', [x + 0.16, y + 0.3, -d - 0.266], [0.14, 0.14, 0.062])
  }
  for (const x of [15.32, 20.12, 24.92, 29.72, 34.52, 39.32])
    addPart(
      'Landing',
      'bridge',
      [x, 0.112, -49.61 + (x - 12) * 0.035],
      [4.79, 0.635, 1.3],
      [-0.035, 0, 1],
    )
  return { fixtures, replaced, brackets }
}

export function retained(station: Station, plan: Layout) {
  const skip = new Set(plan.replaced)
  return station.placements.filter((_, i) => !skip.has(i)).concat(plan.brackets)
}

export function pick(
  archive: Archive,
  item: Fixture,
  eye: Vec,
  forward: Vec,
  focal: number,
  tolerance: number,
  previous?: number,
) {
  const part = archive.parts[item.name]
  const axes = [item.u, item.v, item.w]
  const z =
    dot(sub(item.p, eye), forward) -
    axes.reduce((sum, axis) => sum + 0.5 * Math.abs(dot(axis, forward)), 0)
  const factor = Math.max(...axes.map((v, i) => length(v) / part.size[i]))
  // The position error alone misses the discontinuities in a UV chart.
  // Tighten the budget progressively on large fittings and nearby labels.
  const span = (Math.max(...axes.map(length)) * focal) / Math.max(0.01, z)
  return cutFor(part, factor, focal, z, tolerance / (1 + span / 90), previous)
}
