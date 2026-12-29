import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { surfaces, type SurfaceId, type CoatId, coatIds } from './surfaces'
import { bedSoil, roundSoil, pottery, boardUV } from './prop-geometry'
import type { Block } from './level'
import { citrus, plant, ivy } from './plants'
import { parts as details, wear, type PartId } from './wear'

export type Application = { mask: number; top: CoatId; amount: number; follow: number }
export type Target = { part: PartId; index: number; layers: readonly Application[] }
type Finish = SurfaceId | 'floor'
type V = [number, number, number]
type Batch = { position: number[]; normal: number[]; color: number[]; uv: number[]; coating: number[] }
export const lampPositions = [-6.57, -2.05, 2.05, 6.57]
export function buildYard() {
  const batches = new Map<Finish, Batch>()
  const targets: Target[] = []
  const blocks: Block[] = []
  const bulbs: V[] = []
  let seed = 2247
  const random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296
  const local = new T.Matrix4(),
    world = new T.Matrix4()
  const v = new T.Vector3(),
    normal = new T.Vector3()
  const stamp = (
    part: PartId,
    geometry: T.BufferGeometry,
    p: V,
    tint = 0xffffff,
    rot: V = [0, 0, 0],
    intensity = 1,
  ) => {
    const { base: id, chart } = details[part]
    let index = targets.length
    // Use the path through the two doorways for foot traffic. The border at
    // the wall still gathers moss even where very few feet reach the paving.
    const layers = wear.stacks[part].map(({ mask, top, amount, follow }) => {
      const traffic =
        part === 'paving' && coatIds[top] === 'scuff' ? 0.1 + 0.9 * Math.exp(-0.29 * p[0] ** 2) : 1
      return { mask, top: coatIds[top], amount: amount * traffic, follow }
    })
    const count =
      geometry.groups.length && (id === 'leaf' || id === 'fruit') ? geometry.groups.length : 1
    if (index + count > 65536) throw Error('Part index exceeds the 16-bit vertex format')
    for (let n = 0; n < count; n++) targets.push({ part, index: index + n, layers })
    geometry.computeBoundingBox()
    const { min, max } = geometry.boundingBox!
    const dx = max.x - min.x || 1,
      dy = max.y - min.y || 1,
      dz = max.z - min.z || 1
    if (!batches.has(id)) batches.set(id, { position: [], normal: [], color: [], uv: [], coating: [] })
    const b = batches.get(id)!,
      t = new T.Color(tint).multiplyScalar(intensity)
    const matrix = world.multiplyMatrices(
      local,
      new T.Matrix4().makeRotationFromEuler(new T.Euler(...rot)).setPosition(...p),
    )
    const { position, normal: n, color, uv } = geometry.attributes
    // Thrown pots store circumferential metres in U. Normalize once for
    // object-scale stains without changing the original repeating texture.
    let circumference = 1
    if (chart === 'round') {
      circumference = 0
      for (let j = 0; j < uv.count; j++) circumference = Math.max(circumference, uv.getX(j))
    }
    let nextGroup = 1
    const indices = geometry.index
    for (let i = 0; i < (indices?.count ?? position.count); i++) {
      if (nextGroup < count && i === geometry.groups[nextGroup].start) {
        index++
        nextGroup++
      }
      const j = indices ? indices.getX(i) : i
      // Local chart before placement and batching. Keep repeats in the
      // original UVs for fired clay, board grain, individual leaves and fruit.
      v.fromBufferAttribute(position, j)
      const x = (v.x - min.x) / dx,
        y = (v.y - min.y) / dy,
        z = (v.z - min.z) / dz
      const u = chart === 'uv' || chart === 'round' ? uv.getX(j) / circumference : chart === 'zy' ? z : x
      const vChart = chart === 'uv' ? uv.getY(j) : chart === 'xz' ? z : chart === 'disk' ? 1 - z : y
      b.coating.push(
        Math.round((part === 'gatePanel' && p[0] < 0 ? 1 - u : u) * 65535),
        Math.round(vChart * 65535),
        index,
      )
      v.applyMatrix4(matrix)
      normal.fromBufferAttribute(n, j).transformDirection(matrix)
      b.position.push(v.x, v.y, v.z)
      b.normal.push(normal.x, normal.y, normal.z)
      if (uv) b.uv.push(uv.getX(j), uv.getY(j))
      else b.uv.push(0, 0)
      if (color) b.color.push(color.getX(j) * t.r, color.getY(j) * t.g, color.getZ(j) * t.b)
      else b.color.push(t.r, t.g, t.b)
    }
    geometry.dispose()
  }
  const vegetation = {
    tree: { bark: 'trunk', leaf: 'citrusLeaf' },
    ivy: { bark: 'vine', leaf: 'ivyLeaf' },
    grass: { bark: 'stem', leaf: 'rosette' },
  } as const
  function foliage(kind: keyof typeof vegetation, parts: ReturnType<typeof plant>, at: V) {
    for (const { id, geometry } of parts)
      stamp(id === 'fruit' ? 'orange' : vegetation[kind][id], geometry, at)
  }
  let plank = 0
  const box = (
    part: PartId,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    c = 0xffffff,
    r = 0,
    rot: V = [0, 0, 0],
    gain = 1,
  ) => {
    const g = r ? new RoundedBoxGeometry(w, h, d, 1, r) : new T.BoxGeometry(w, h, d)
    const id = details[part].base
    if (id === 'wood' || id === 'clay') boardUV(g, w, h, d, id === 'wood' ? ++plank : 0)
    stamp(part, g, [x, y, z], c, rot, gain)
  }
  const rod = (id: PartId, a: V, b: V, r: number, c = 0xffffff) => {
    const start = new T.Vector3(...a),
      end = new T.Vector3(...b)
    const g = new T.CylinderGeometry(r, r, start.distanceTo(end), 10)
    g.applyQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 1, 0), end.clone().sub(start).normalize()),
    )
    stamp(id, g, start.lerp(end, 0.5).toArray(), c)
  }
  const disk = (id: PartId, x: number, y: number, z: number, r: number, length: number, c = 0xffffff) =>
    stamp(id, new T.CylinderGeometry(r, r, length, 32), [x, y, z], c, [Math.PI / 2, 0, 0])
  const ring = (id: PartId, x: number, y: number, z: number, r: number, t: number, c = 0xffffff) =>
    stamp(id, new T.TorusGeometry(r, t, 8, 36), [x, y, z], c)
  function block(x: number, z: number, hw: number, hd: number) {
    const at = new T.Vector3(x, 0, z).applyMatrix4(local)
    blocks.push([
      at.x,
      at.z,
      ...(Math.abs(local.elements[0]) < 0.5 ? ([hd, hw] as const) : ([hw, hd] as const)),
    ] as Block)
  }
  function globe(x: number, y: number, z: number, r: number) {
    stamp('bulb', new T.SphereGeometry(r, 12, 9), [x, y, z])
    bulbs.push(new T.Vector3(x, y, z).applyMatrix4(local).toArray())
  }
  // All openings use the same voussoir construction. Irregular joints are actual gaps.
  function arch(x: number, y: number, r: number, width: number, count: number, z: number) {
    const piece = new T.Shape()
    const a = Math.PI / count
    const b = a - 0.009
    piece.moveTo(r, 0)
    piece.lineTo(r + width, 0)
    piece.absarc(0, 0, r + width, 0, b, false)
    piece.lineTo(r * Math.cos(b), r * Math.sin(b))
    piece.absarc(0, 0, r, b, 0, true)
    for (let i = 0; i < count; i++) {
      const key = i === (count - 1) / 2
      stamp(
        key ? 'keystone' : 'arch',
        new T.ExtrudeGeometry(piece, {
          depth: key ? 0.19 : 0.14,
          bevelThickness: 0.007,
          bevelSize: 0.005,
          bevelSegments: 1,
          curveSegments: 3,
        }),
        [x, y, z],
        key ? 0xffe7c1 : 0xe5dacc,
        [0, 0, a * i + 0.004],
        0.73 + 0.24 * random(),
      )
    }
    for (const side of [-1, 1]) {
      const cx = x + side * (r + width / 2)
      const courses = Math.ceil(y / 0.38)
      for (let j = 0; j < courses; j++)
        box(
          'pillar',
          cx,
          ((j + 0.5) * y) / courses,
          z + 0.07,
          width,
          y / courses - 0.007,
          0.14,
          0xeadcc9,
          0.01,
          [0, 0, 0],
          0.78 + random() * 0.2,
        )
      box('capital', cx, y, z + 0.08, width + 0.11, 0.12, 0.22, 0xf7ebdb, 0.01)
      box('footing', cx, 0.2, z + 0.1, width + 0.06, 0.4, 0.2, 0xc9baa2, 0.012)
    }
  }
  function fan(x: number, y: number, r: number, z: number) {
    disk('fanPane', x, y, z, r, 0.06)
    for (let j = 1; j < 10; j++) {
      const a = (j * Math.PI) / 10
      rod('spoke', [x, y, z + 0.055], [x + Math.cos(a) * r, y + Math.sin(a) * r, z + 0.055], 0.018)
    }
    ring('fanRing', x, y, z + 0.06, r * 0.47, 0.025)
    disk('boss', x, y, z + 0.07, 0.13, 0.045)
  }
  function casement(x: number, z: number, y: number, w: number, h: number, arched = true) {
    const r = w / 2,
      top = y + h
    if (arched) {
      fan(x, top, r, z)
      arch(x, top, r, 0.19, 13, z + 0.05)
    }
    box('pane', x, y + h / 2, z + 0.045, w, h, 0.055)
    for (let k = 0; k <= 4; k++)
      box('mullion', x - r + (w * k) / 4, y + h / 2, z + 0.102, k % 4 ? 0.034 : 0.078, h, 0.062)
    for (let k = 0; k <= 4; k++)
      box('transom', x, y + (h * k) / 4, z + 0.107, w + 0.07, k % 4 ? 0.035 : 0.08, 0.068)
    box('sill', x, y - 0.05, z + 0.105, w + 0.36, 0.12, 0.34, 0xe1d3ba, 0.012)
    if (!arched) box('head', x, top + 0.08, z + 0.07, w + 0.28, 0.16, 0.22, 0xd5c1aa, 0.009)
  }
  function gate(x: number, z: number) {
    const h = 2.96,
      r = 1.38
    fan(x, h, r, z)
    arch(x, h, r, 0.28, 17, z + 0.06)
    box('gateBacking', x, h / 2, z + 0.058, r * 2 + 0.06, h, 0.075)
    for (const s of [-1, 1]) {
      const u = x + s * 0.69
      box('gatePanel', u, 1.48, z + 0.116, 1.355, 2.91, 0.08, 0xffffff, 0.018)
      for (const dx of [-0.59, 0.59])
        box('gatePost', u + dx, 1.49, z + 0.18, 0.143, 2.88, 0.085, 0xc3d4ce, 0.01)
      for (const v of [0.16, 1.12, 2.77])
        box('gateRail', u, v, z + 0.187, 1.31, 0.16, 0.09, 0xceede6, 0.014)
      for (const v of [0.63, 1.94]) {
        const half = v < 1 ? 0.337 : 0.72
        for (const e of [-1, 1]) {
          box('inlay', u + 0.49 * e, v, z + 0.17, 0.023, half * 2, 0.029, 0xefbe73)
          box('inlay', u, v + half * e, z + 0.17, 0.995, 0.023, 0.029, 0xefbe73)
        }
      }
      disk('backplate', x + s * 0.236, 1.44, z + 0.218, 0.114, 0.13, 0xf4bd69)
      ring('handle', x + s * 0.236, 1.355, z + 0.29, 0.097, 0.019, 0xffc680)
      for (let i = 0; i < 12; i++)
        disk('rivet', x + s * 1.27, 0.19 + 0.22 * i, z + 0.24, 0.027, 0.025, 0xfec57a)
      box('kickplate', u, 0.07, z + 0.22, 1.3, 0.11, 0.024, 0xd49758)
    }
    box('lintel', x, h, z + 0.14, 2.85, 0.14, 0.19)
    box('threshold', x, 0.045, z + 0.34, 3.46, 0.09, 0.65, 0xdcdacf, 0.015)
    block(x, z + 0.04, 1.69, 0.23)
  }
  function lantern(x: number, z: number) {
    box('lampBase', x, 2.17, z + 0.07, 0.15, 0.51, 0.11)
    rod('lampArm', [x, 2.32, z + 0.09], [x, 2.32, z + 0.48], 0.035)
    rod('lampBrace', [x, 2.1, z + 0.09], [x, 2.32, z + 0.42], 0.018, 0xd49b55)
    rod('lampHook', [x, 2.32, z + 0.48], [x, 2.1, z + 0.48], 0.027)
    stamp('lampRoof', new T.ConeGeometry(0.218, 0.16, 6), [x, 2.15, z + 0.48])
    stamp('lampShade', new T.CylinderGeometry(0.139, 0.112, 0.355, 6), [x, 1.914, z + 0.48])
    stamp('lampFoot', new T.CylinderGeometry(0.16, 0.096, 0.083, 6), [x, 1.704, z + 0.48])
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI * i) / 3
      rod(
        'lampGuard',
        [x + Math.sin(a) * 0.14, 2.1, z + 0.48 + Math.cos(a) * 0.14],
        [x + Math.sin(a) * 0.12, 1.74, z + 0.48 + Math.cos(a) * 0.12],
        0.013,
      )
    }
    bulbs.push(new T.Vector3(x, 1.92, z + 0.48).applyMatrix4(local).toArray())
  }
  function awning(x: number, y: number, z: number, width: number) {
    const n = 13
    for (let i = 0; i < n; i++) {
      const color = i % 2 ? 0xffefce : 0x9f3523
      const u = x - width / 2 + ((i + 0.5) * width) / n
      box('canopy', u, y - 0.227, z + 0.758, width / n + 0.003, 0.039, 1.53, color, 0, [0.308, 0, 0])
      box('valance', u, y - 0.53, z + 1.48, width / n, 0.18, 0.04, color)
      disk('scallop', u, y - 0.609, z + 1.48, width / n / 2, 0.04, color)
    }
    for (const s of [-1, 1])
      rod(
        'awningBrace',
        [x + s * width * 0.47, y - 0.95, z + 0.09],
        [x + s * width * 0.47, y - 0.47, z + 1.46],
        0.021,
      )
  }
  function pipe(x: number, z: number, h: number) {
    rod('pipe', [x, 0.06, z + 0.12], [x, h, z + 0.12], 0.079, 0xbe7e51)
    for (let i = 0; i < h; i += 1.2) {
      rod('collar', [x, i, z + 0.12], [x, i + 0.087, z + 0.12], 0.1, 0xd59760)
      box('pipeAnchor', x, i + 0.031, z + 0.05, 0.27, 0.049, 0.06)
    }
  }
  function crate(x: number, z: number, y: number, w: number, h: number, d: number) {
    // Dark interior shows through the joints. The lid lies on the stiles.
    box('crateCore', x, y + h * 0.5, z, w - 0.055, h - 0.068, d - 0.055, 0x776e63)
    const post = 0.123,
      span = w - post * 2,
      clear = h - 0.18
    for (const side of [-1, 1]) {
      const face = z + (side * d) / 2
      for (let i = 0; i < 5; i++) {
        const row = y + ((i + 0.5) * h) / 5
        const light = 0.8 + random() * 0.24
        box('board', x, row, face, w, h / 5 - 0.009, 0.036, 0xfff9f2, 0.005, [0, 0, 0], light)
        box(
          'side',
          x + (side * w) / 2,
          row,
          z,
          0.036,
          h / 5 - 0.009,
          d - 0.036,
          0xfff8ee,
          0.005,
          [0, 0, 0],
          light,
        )
      }
      // Set the brace behind both rails and stiles, with its ends tucked
      // just under the frame. The rails and brace never share a front face.
      const angle = Math.atan2(clear, span)
      box(
        'brace',
        x,
        y + h * 0.5,
        face + side * 0.038,
        Math.hypot(span, clear) + 0.032,
        0.108,
        0.042,
        0xfff5e9,
        0.005,
        [0, 0, angle],
      )
      for (const end of [-1, 1]) {
        const upright = x + (end * (w - post)) / 2
        box('post', upright, y + h * 0.5, face + side * 0.051, post, h, 0.068, 0xf4e8dd, 0.006)
        box(
          'rail',
          x,
          y + h * 0.5 + (end * (h - 0.09)) / 2,
          face + side * 0.05,
          span - 0.004,
          0.09,
          0.065,
          0xf4e7d9,
          0.005,
        )
        for (const a of [0.07, 0.5, 0.93]) {
          disk('nail', upright, y + a * h, face + side * 0.087, 0.014, 0.009)
        }
        disk(
          'braceNail',
          x + end * span * 0.39,
          y + h * 0.5 + end * clear * 0.39,
          face + side * 0.062,
          0.012,
          0.009,
        )
        box(
          'corner',
          x + side * (w / 2 + 0.037),
          y + h * 0.5,
          z + end * (d / 2 - 0.062),
          0.042,
          h,
          0.112,
          0xefdfd2,
          0.006,
        )
      }
    }
    for (let i = 0; i < 7; i++)
      box('lid', x + ((i - 3) * w) / 7, y + h + 0.013, z, w / 7 - 0.006, 0.027, d, 0xfff3e8, 0.004)
    if (!y) block(x, z, w / 2 + 0.08, d / 2 + 0.08)
  }
  function pot(x: number, z: number, scale: number, tree = false) {
    const h = 0.63 * scale,
      r = 0.39 * scale,
      top = 0.91 * h
    stamp('pot', pottery(r, h, surfaces.clay.extent), [x, 0, z])
    stamp('potSoil', roundSoil(0.917 * r), [x, top, z])
    foliage(tree ? 'tree' : 'grass', tree ? citrus(seed++, 2.67 * scale) : plant(seed++, 0.7 * scale), [
      x,
      top + 0.004,
      z,
    ])
    block(x, z, 1.07 * r, 1.07 * r)
  }
  function herbBed(x: number, z: number) {
    const w = 1.14,
      d = 2.44,
      curb = 0.104
    const soil = 0.135
    // Narrow stone courses retain the earth and leave a bare patch between seedlings.
    for (const side of [-1, 1]) {
      box('curb', x, 0.095, z + (side * (d - curb)) / 2, w, 0.2, curb, 0xf4ebe3, 0.012)
      const length = (d - 2 * curb) / 4
      for (let j = 0; j < 4; j++)
        box(
          'curb',
          x + (side * (w - curb)) / 2,
          0.095,
          z + (j - 1.5) * length,
          curb,
          0.2,
          length - 0.004,
          0xf2ebe1,
          0.01,
        )
    }
    const herbs: V[] = [
      [0.18, -0.81, 0.42],
      [-0.22, -0.72, 0.29],
      [0.24, -0.42, 0.24],
      [0.22, 0.34, 0.32],
      [-0.18, 0.76, 0.36],
      [0.21, 0.87, 0.26],
    ]
    stamp('bed', bedSoil(w - 2 * curb + 0.02, d - 2 * curb + 0.02, herbs), [x, soil, z])
    for (const [u, v, height] of herbs) {
      foliage('grass', plant(seed++, height), [x + u, soil - 0.004, z + v])
    }
    block(x, z, w / 2, d / 2)
  }
  // The same repeated wall, cornice, arch and glazing declarations face the four sides.
  const wings = [
    { at: [0, 0, -6], angle: 0, w: 15, h: 7.95 },
    { at: [7.5, 0, 0.5], angle: -Math.PI / 2, w: 13, h: 6.8 },
    { at: [0, 0, 7], angle: Math.PI, w: 15, h: 5.6 },
    { at: [-7.5, 0, 0.5], angle: Math.PI / 2, w: 13, h: 8.6 },
  ] as const
  wings.forEach(({ at, angle, w, h }, side) => {
    local.makeRotationY(angle).setPosition(at[0], at[1], at[2])
    box(side % 2 ? 'plaster' : 'brickwork', 0, h / 2, -0.18, w + 0.03, h, 0.36)
    box('plinth', 0, 0.304, 0.025, w, 0.608, 0.11, 0xb7b7a8)
    for (const y of [0.6, 4.84, h - 0.16, h]) {
      // Keep the bottom course behind the two gate leaves.
      const depth = y === 0.6 && side % 2 === 0 ? 0.003 : 0.06
      box('cornice', 0, y, depth, w + 0.24, 0.135, 0.29, 0xe5d4bc, 0.01)
      if (y > 4) box('brickBand', 0, y - 0.121, 0.046, w, 0.11, 0.19, 0xcbb9ab)
    }
    box('coping', 0, h + 0.118, 0, w + 0.56, 0.19, 0.68, 0xf4ece6)
    for (let i = 0; i < 3; i++) {
      const u = (i - 1) * w * 0.305
      if (i === 1 && side % 2 === 0) gate(0, 0.005)
      else casement(u, 0.012, 0.93, side ? 2.18 : 2.65, 1.98)
      if (h > 6) {
        const b = h - 5.58,
          span = 1.54
        casement(u, 0.01, 5.17, span, b, false)
        for (const s of [-1, 1]) {
          const t = u + s * 1.17
          box('shutter', t, 5.17 + b / 2, 0.132, 0.72, b, 0.078, 0xc0d6c5, 0.008)
          for (let j = 0; j < Math.floor(b / 0.14); j++)
            box('louver', t, 5.22 + j * 0.14, 0.194, 0.62, 0.084, 0.08, 0x97bbb5, 0, [0.31, 0, 0])
        }
      }
      if ((side === 0 && i === 0) || (side === 1 && i === 1) || (side === 3 && i === 0))
        awning(u, 3.41, 0, side ? 3.04 : 3.35)
      foliage('ivy', ivy(seed++, 1.25 + random() * 2.45, 0.93 + random() * 2.35), [u + 1.53, 4.94, 0.24])
    }
    for (const s of [-1, 1]) {
      pipe(s * (w / 2 - 0.39), 0, h)
      if (side % 2 === 0) {
        lantern(s * 2.05, 0.01)
        lantern(s * (w / 2 - 0.93), 0.01)
      } else lantern(s * 2.04, 0.01)
      foliage('ivy', ivy(seed++, 3.2, 1.5 + random() * 1.42), [s * (w / 2 - 1.71), h + 0.15, 0.35])
      box('chimney', s * (w / 2 - 1.17), h + 0.59, -0.59, 0.67, 1.54, 0.8, 0xe1c194)
      box('chimneyCap', s * (w / 2 - 1.17), h + 1.4, -0.59, 0.82, 0.14, 0.92, 0xf4ece6)
    }
  })
  local.identity()
  crate(4.64, -3.2, 0, 1.18, 0.91, 0.94)
  crate(6.02, -3.62, 0, 1.21, 1.17, 0.94)
  crate(6.0, -3.62, 1.197, 0.99, 0.75, 0.79)
  crate(-4.49, 2.85, 0, 1.38, 0.87, 0.94)
  crate(-5.86, 3.09, 0, 0.97, 1.17, 0.95)
  crate(4.96, 5.9, 0, 1.22, 0.88, 1.1)
  pot(-5.88, -4.7, 1.28, true)
  pot(-4.96, -4, 0.75)
  pot(-2.9, -4.95, 0.83)
  pot(3.14, -5.22, 0.81)
  pot(6.54, 1.42, 1.28, true)
  pot(6.28, 2.39, 0.82)
  pot(-6.38, -1.31, 1.08, true)
  pot(-6.52, -0.54, 0.68)
  pot(-2.46, 6.04, 1.46, true)
  pot(3.7, 5.78, 1.04, true)
  herbBed(6.64, -1.1)
  // Slatted oak benches, canopies and suspended lamp fittings.
  for (const [x, z] of [
    [-4.32, -4.77],
    [5.33, 1.52],
    [-5.54, -1.6],
  ]) {
    const across = x > 0 || z > -4
    local.makeRotationY(across ? ((x > 0 ? -1 : 1) * Math.PI) / 2 : 0).setPosition(x, 0, z)
    for (let i = 0; i < 5; i++)
      box('benchSlat', 0, 0.524, (i - 2) * 0.128, 2.05, 0.063, 0.119, 0xfff7ec, 0.006)
    for (const s of [-1, 1]) {
      box('leg', s * 0.825, 0.245, 0, 0.086, 0.49, 0.52)
      box('strap', s * 0.825, 0.46, 0, 0.109, 0.086, 0.61, 0xdba56d)
    }
    block(0, 0, 1, 0.33)
  }
  local.identity()
  for (const [z, base] of [
    [-2.1, 4.23],
    [3.52, 4.57],
  ]) {
    let last: V = [-7.5, base, z]
    for (let j = 1; j <= 38; j++) {
      const x = -7.5 + (15 * j) / 38,
        y = base - 0.87 * (1 - (x * x) / 56.25)
      const to: V = [x, y, z + x * 0.11 + 0.825]
      rod('cable', last, to, 0.008)
      if (j % 2 === 1) {
        rod('socket', to, [x, y - 0.098, to[2]], 0.027)
        globe(x, y - 0.137, to[2], 0.049)
      }
      last = to
    }
  }
  // Each slab has its own bevel, joint and tiny colour variation.
  box('underlay', 0, -0.099, 0.5, 15, 0.12, 13, 0x4d5258)
  for (let j = 0; j < 26; j++)
    for (let i = -10; i <= 10; i++) {
      const x = i * 0.76 + (j % 2) * 0.38
      const c = 0.78 + 0.32 * random()
      box(
        'paving',
        x,
        -0.055 + random() * 0.006,
        -5.75 + j * 0.5,
        0.751,
        0.1,
        0.492,
        0xf0f0ea,
        0.011,
        [0, 0, 0],
        c,
      )
    }
  const parts = [...batches.entries()].map(([id, b]) => {
    const geometry = new T.BufferGeometry()
    for (const key of ['position', 'color', 'normal'] as const)
      geometry.setAttribute(key, new T.Float32BufferAttribute(b[key], 3))
    geometry.setAttribute('uv', new T.Float32BufferAttribute(b.uv, 2))
    geometry.setAttribute('coating', new T.Uint16BufferAttribute(b.coating, 3))
    geometry.computeBoundingSphere()
    return { id, geometry }
  })
  return { parts, blocks, bulbs, targets }
}
