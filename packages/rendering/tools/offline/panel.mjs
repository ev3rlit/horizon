import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { axisRotation, rotate } from '../../src/scene/math.ts'
import { prepareGeometry } from '@everlight/rendering/offline'
import { shutter } from '@everlight/cinematic-production'
import { uniformPanel } from './uniform-panel.mjs'
import { digest } from './metrics.mjs'
const sheet = {
  id: 'square',
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
  normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
  uvs: Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1),
  indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
}
const panel = { id: 'panel', mesh: sheet.id, surface: 'coating', position: [0, 0, 0] }
function world(instances = [panel]) {
  return {
    id: 'sample',
    revision: 0,
    instances,
    meshes: [sheet],
    surfaces: [{ id: 'coating', program: 'uniform' }],
    textures: [],
    lights: [],
    environment: {},
  }
}
const source = world()
const shape = {
  // ||H|| <= max absolute row sum, 0.128 + 0.025.
  curvatureBound: 0.154,
  maxEdgeM: 1,
  widthM: 0.0005,
  bounds: [-0.004, 0],
  sample: ({ rest: [x, y] }) => -0.064 * x * x * (1 - x) * (1 - x) * (1 - y) * (1 - y),
}
function prepare(views = [], height = shape) {
  return prepareGeometry(source, { views, heights: new Map([['coating', height]]) })
}
const down = [0, 0, -1]
function zAt(g, x, y) {
  const hit = g.intersect([x, y, 1], down, 0, 1.1)
  if (!hit) throw Error('Gap at ' + [x, y])
  return hit.position[2]
}
function camera(d, angle) {
  return {
    camera: {
      position: [0.5, 0.5 - d * Math.sin(angle), d * Math.cos(angle)],
      rotation: axisRotation([1, 0, 0], angle),
      near: 0.1,
      fov: Math.PI / 3,
    },
    size: [1024, 1024],
  }
}
function cutId(g) {
  const m = g.world.meshes.find((m) => m.id === g.world.instances[0].mesh)
  return digest(JSON.stringify([digest(m.indices), digest(m.positions), digest(m.normals)]))
}

const start = performance.now()
const coarse = uniformPanel(4096),
  fine = uniformPanel(8192)
const focal = 512 / Math.tan(Math.PI / 6)
const boundaries = []
let maxChange = 0,
  maxShadowChange = 0
for (const distance of [0.75, 3, 12])
  for (const degrees of [0, 60, 80]) {
    const angle = (degrees * Math.PI) / 180,
      cs = Math.cos(angle),
      sn = Math.sin(angle)
    const view = camera(distance, angle),
      g = prepare([view])
    let silhouette = 0,
      shadow = 0,
      ref = 0,
      castRef = 0,
      maxDepth = 0,
      change = 0,
      shadowChange = 0
    // The grid contains all vertices of both dyadic cuts. Between adjacent vertices
    // projection takes each straight piece into a straight piece. Corresponding endpoint
    // distances bound BOTH directed distances, including outside the clipped image.
    function distancePx(x, y, a, b, cast) {
      const X = x - 0.5,
        Y = y - 0.5
      const y1 = cast ? Y - (0.1 + a) * 0.5 : Y,
        y2 = cast ? Y - (0.1 + b) * 0.5 : Y
      const z1 = cast ? -0.1 : a,
        z2 = cast ? -0.1 : b
      const t1 = distance + y1 * sn - z1 * cs,
        t2 = distance + y2 * sn - z2 * cs
      assert(t1 >= 0.1 && t2 >= 0.1)
      return (
        focal * Math.hypot(X * (1 / t1 - 1 / t2), (y1 * cs + z1 * sn) / t1 - (y2 * cs + z2 * sn) / t2)
      )
    }
    for (let k = 0; k < 4; k++)
      for (let i = 0; i <= 8192; i++) {
        const u = i / 8192
        const x = k % 2 ? +(k === 1) : u,
          y = k % 2 ? u : +(k === 2)
        const v = coarse.edges[k],
          b = fine.edges[k][i]
        const a = (v[i >> 1] + v[(i + 1) >> 1]) * 0.5
        const z = zAt(g, x, y)
        ref = Math.max(ref, distancePx(x, y, a, b, false))
        castRef = Math.max(castRef, distancePx(x, y, a, b, true))
        silhouette = Math.max(silhouette, distancePx(x, y, z, b, false))
        shadow = Math.max(shadow, distancePx(x, y, z, b, true))
        change = Math.max(change, distancePx(x, y, z, 0, false))
        shadowChange = Math.max(shadowChange, distancePx(x, y, z, 0, true))
        maxDepth = Math.max(maxDepth, Math.abs(z - b))
      }
    // Trace through both faces of the common diagonal, including all shared vertices.
    for (let i = 0; i <= 8192; i++) {
      const u = i / 8192
      for (const y of [u, Math.min(1, u + 1e-10), Math.max(0, u - 1e-10)]) {
        const z = zAt(g, u, y),
          h = shape.sample({ rest: [u, y] })
        assert(Math.abs(z - h) <= 0.00005)
      }
    }
    const result = {
      distance,
      degrees,
      triangles: g.triangles,
      ref,
      castRef,
      silhouette,
      shadow,
      change,
      shadowChange,
      maxDepth,
      cut: cutId(g),
      checkedSeam: 8193 * 3,
      holes: 0,
      peakRSS: process.resourceUsage().maxRSS * 1024,
    }
    console.log(distance, degrees, g.triangles, ref, silhouette, shadow, change, shadowChange)
    assert(ref <= 0.1 && castRef <= 0.1 && silhouette <= 0.5 && shadow <= 0.5)
    maxChange = Math.max(maxChange, change)
    maxShadowChange = Math.max(maxShadowChange, shadowChange)
    boundaries.push(result)
  }
assert(maxChange >= 1 && maxShadowChange >= 1)
const motion = [0, 0.25, 0.5, 0.75, 1].map((x) => camera(0.75 + 11.25 * x, (Math.PI * x * 4) / 9))
const solid = prepare(motion),
  flat = prepare(motion, { ...shape, bounds: [0, 0], sample: () => 0 })
assert.equal(cutId(solid), cutId(prepare([...motion].reverse())))
assert.equal(cutId(solid), cutId(prepare(motion, { ...shape })))
assert.notEqual(cutId(flat), cutId(solid))
function shadowed(g, x, y) {
  const z = zAt(g, x, y)
  return !!g.intersect([x, y, z + 1e-7], [1, 0, 0.004], 0.0001, 1)
}
let run = 0,
  total = 0,
  longest = 0
for (let i = 0; i < 1024; i++) {
  const x = (i + 0.5) / 1024
  const blocked = shadowed(solid, x, 0.05)
  assert(!shadowed(flat, x, 0.05))
  if (blocked) {
    total++
    run++
    longest = Math.max(run, longest)
  } else run = 0
}
assert(total > 0 && longest > 0 && total < 1024)
const groove = prepare([], { bounds: [-0.004, 0], maxEdgeM: 1, sample: (p) => -0.008 * p.edgeM })
const dip = groove.intersect([0.1, 0.5, 0.396], [1, 0, -1], 0.01, 1)
const level = flat.intersect([0.1, 0.5, 0.396], [1, 0, -1], 0.01, 1)
assert(Math.abs(dip.t - 0.4) < 1e-8 && Math.abs(level.t - 0.396) < 1e-8)
const turn = axisRotation([0, 1, 0], Math.PI / 4),
  half = rotate(turn, [0.5, 0.5, 0])
const mirror = { ...panel, id: 'mirror', position: [-half[0], -0.5, -4 - half[2]], rotation: turn }
const target = {
  ...panel,
  id: 'target',
  position: [6, -1.5, -3],
  scale: [-2, 3, 0.5],
  rotation: axisRotation([0, 1, 0], -Math.PI / 2),
}
const reflection = prepareGeometry(world([mirror, target]))
const a = reflection.intersect([0, 0, 0], down, 0, 10)
const b = reflection.intersect(a.position, [1, 0, 0], 1e-5, 10)
const positionError = Math.hypot(b.position[0] - 6, b.position[1], b.position[2] + 4)
assert(b.instance === 1 && positionError <= 0.00025)
// A one-second move. Compare the previous and current cuts at the SAME new
// camera so that dolly motion cannot be mistaken for a tessellation pop.
function testTravel() {
  const station = (time) => {
    const x = Math.min(1, Math.max(0, (time * 24) / 23))
    return [0.75 + 11.25 * x, (Math.PI * x * 4) / 9]
  }
  const timeline = Array.from({ length: 24 }, (_, n) =>
    [n / 24, ...shutter(n, 4, []).map((o) => o.time)].map((t) => camera(...station(t))),
  )
  let before, oldKey
  const changes = []
  const keys = []
  for (let n = 0; n < timeline.length; n++) {
    const window = timeline.slice(Math.max(0, n - 1), n + 2).flat()
    const g = prepare(window)
    const key = cutId(g)
    keys.push({ n, observations: window.length, key, triangles: g.triangles })
    if (key !== oldKey) {
      assert.equal(cutId(prepare([...window].reverse())), key)
      const [d, r] = station(n / 24)
      const sn = Math.sin(r),
        cs = Math.cos(r)
      const now = new Float64Array(4 * 8193)
      let edgePx = 0,
        shadowPx = 0
      for (let k = 0; k < 4; k++)
        for (let i = 0; i <= 8192; i++) {
          const t = i / 8192,
            j = k * 8193 + i
          const x = k % 2 ? +(k === 1) : t,
            y = k % 2 ? t : +(k === 2)
          const z = zAt(g, x, y)
          now[j] = z
          if (!before) continue
          const X = x - 0.5,
            Y = y - 0.5
          const shift = (a, b, Z, W) => {
            const f = d + a * sn - Z * cs,
              h = d + b * sn - W * cs
            assert(f > 0.1 && h > 0.1)
            return focal * Math.hypot(X / f - X / h, (a * cs + Z * sn) / f - (b * cs + W * sn) / h)
          }
          edgePx = Math.max(edgePx, shift(Y, Y, z, before[j]))
          shadowPx = Math.max(
            shadowPx,
            shift(Y - (z + 0.1) * 0.5, Y - (before[j] + 0.1) * 0.5, -0.1, -0.1),
          )
        }
      if (before) changes.push({ n, edgePx, shadowPx })
      before = now
      oldKey = key
    }
  }
  assert(changes.length > 0 && changes.every((x) => x.edgePx <= 0.5 && x.shadowPx <= 0.5))
  return { keys, changes }
}
const travel = testTravel()
const report = {
  travel,
  reference: [coarse.report, fine.report],
  boundaries,
  maxChange,
  maxShadowChange,
  shutter: {
    observations: motion,
    orderInvariant: true,
    restored: true,
    cut: cutId(solid),
    flat: cutId(flat),
    triangles: solid.triangles,
  },
  selfShadow: {
    total,
    longest,
    scanPixels: 1024,
    unshadedFlat: true,
    projectedRunPx: ((longest / 1024) * focal) / (0.75 + 0.004),
  },
  oblique: { on: dip.t, off: level.t },
  mirror: { first: a.t, second: b.t, point: b.position, positionError },
  peakRSS: process.resourceUsage().maxRSS * 1024,
  elapsedMs: performance.now() - start,
}
assert(report.selfShadow.projectedRunPx >= 1)
writeFileSync(process.argv[2], JSON.stringify(report, null, 2) + '\n')
