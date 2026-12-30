import assert from 'node:assert/strict'
import { test } from 'node:test'
import { axisRotation, rotate } from '../src/scene/math'
import { displaceWorld, prepareGeometry } from '../src/offline/geometry'
import { encodeGeometryPage, pageHash, decodeGeometryPage } from '../src/virtual/codec'
import { sheetMesh } from '../src/host'
import { buildVirtualMesh } from '../src/virtual/builder'
import { partId } from '../src/virtual/gpu'
import type { Instance, Mesh, RenderWorld, Vec3 } from '../src/scene/types'
import type { Height } from '../src/offline/types'

const sheet: Mesh = {
  id: 'plate',
  positions: Float32Array.of(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0),
  indices: Uint32Array.of(0, 1, 2, 0, 2, 3),
  normals: Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
  uvs: Float32Array.of(0, 0, 1, 0, 1, 1, 0, 1),
}
const base: Instance = { id: 'sheet', mesh: sheet.id, surface: 'steel', position: [0, 0, 0] }
function world(mesh = sheet, instances: Instance[] = [base]): RenderWorld {
  return {
    id: 'test',
    revision: 0,
    instances,
    meshes: [mesh],
    surfaces: [{ id: base.surface, program: 'metal' }],
    lights: [],
    textures: [],
    environment: {},
  }
}
const groove: Height = {
  bounds: [-0.004, 0],
  sample: (p) => -0.008 * p.edgeM,
  maxEdgeM: 1,
  edgeColor: true,
}
const heights = (h: Partial<Height> = {}) => new Map([['steel', { ...groove, ...h }]])
function near(x: number, y: number, e = 1e-8) {
  assert.ok(Math.abs(x - y) < e, 'Got ' + x + ' instead of ' + y)
}
const down: Vec3 = [0, 0, -1]

test('the rest diagonal is shared, the 4 mm loss moves the intersection and occludes its own shadow', () => {
  const source = world()
  const raised = prepareGeometry(source)
  const options = { heights: heights() }
  const preview = displaceWorld(source, options)
  const cut = prepareGeometry(preview, options)
  assert.equal(cut.world, preview)
  assert.equal(source.meshes.length, 1)
  assert.equal(raised.triangles, 2)
  assert.equal(cut.triangles, 4)
  const mesh = preview.meshes.at(-1)!
  assert.equal(mesh.positions.length / 3, 5)
  near(mesh.colors![16], 0.5)
  const o: Vec3 = [0.1, 0.5, 0.396],
    d: Vec3 = [1, 0, -1]
  near(raised.intersect(o, d, 0, 1)!.t, 0.396)
  const hit = cut.intersect(o, d, 0, 1)!
  near(hit.t, 0.4)
  near(hit.rest[0], 0.5)
  near(hit.rest[2], 0)
  near(hit.uv[0], 0.5)
  near(hit.edgeM, 0.5)
  near(hit.position[2], -0.004)
  near(
    hit.sourceBarycentric!.reduce((a, b) => a + b),
    1,
  )
  const shadow: Vec3 = [0.5, 0.5, -0.0039]
  assert.ok(cut.intersect(shadow, [1, 0, 0], 0, 1))
  assert.equal(raised.intersect(shadow, [1, 0, 0], 0, 1), null)
  const flat = prepareGeometry(preview, { heights: heights({ sample: () => 0 }) })
  near(flat.intersect(o, d, 0, 1)!.t, 0.396)
  near(cut.intersect(o, d, 0, 1)!.t, 0.4)
})

test('duplicated UV charts preserve a watertight geometric seam without a false panel border', () => {
  const corners = Array.from(sheet.indices)
  const mesh: Mesh = {
    ...sheet,
    positions: Float32Array.from(
      corners.flatMap((i) => Array.from(sheet.positions.subarray(3 * i, 3 * i + 3))),
    ),
    normals: Float32Array.from(corners.flatMap(() => [0, 0, 1])),
    indices: Uint32Array.of(0, 1, 2, 3, 4, 5),
    uvs: Float32Array.of(0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 1, 0),
  }
  const cut = prepareGeometry(world(mesh), { heights: heights({ maxEdgeM: 0.06 }) })
  for (let i = 0; i <= 256; i++) {
    const u = i / 256
    for (const dx of [-1e-9, 0, 1e-9]) {
      const a = Math.max(0, Math.min(1, u + dx))
      const h = cut.intersect([a, u, 1], down, 0.001, 2)!
      near(h.edgeM, Math.min(u, 1 - u), 2e-9)
      near(h.position[2], -0.008 * Math.min(u, 1 - u), 2e-9)
    }
  }
  assert.throws(
    () => prepareGeometry(world(mesh), { heights: heights({ sample: (p) => -0.003 * p.uv[0] }) }),
    { code: 'geometry.seam' },
  )
})

test('an offscreen instance survives a 4 m + 6 m mirror path, including a reversed nonuniform transform', () => {
  const spin = axisRotation([0, 1, 0], Math.PI / 4)
  const half = rotate(spin, [0.5, 0.5, 0])
  const mirror: Instance = {
    ...base,
    id: 'mirror',
    position: [-half[0], -0.5, -4 - half[2]],
    rotation: spin,
  }
  const target: Instance = {
    ...base,
    id: 'target',
    position: [6, -1.5, -3],
    rotation: axisRotation([0, 1, 0], -Math.PI / 2),
    scale: [-2, 3, 0.5],
  }
  const g = prepareGeometry(world(sheet, [mirror, target]))
  const a = g.intersect([0, 0, 0], down, 0, 10)!
  near(a.t, 4)
  near(a.geometric[0], Math.SQRT1_2)
  const b = g.intersect(a.position, [1, 0, 0], 1e-5, 10)!
  near(b.t, 6)
  assert.equal(b.instance, 1)
  assert.equal(b.tangentSign, -1)
  near(b.geometric[0], -1)
  near(b.uv[0], 0.5)
  near(b.uv[1], 0.5)
  const face = g.face!(b.instance, b.triangle)
  near(face.area, 3)
  near(face.normal[0], -1)
  near(face.point(b.barycentric![1], b.barycentric![2]).position[0], 6)
  assert.equal(g.intersect(a.position, [1, 0, 0], 1e-5, 5.99), null)
})

test('placement and triangle BVHs retain the nearest interval including parallel rays and an empty world', () => {
  const placements: Array<Instance> = Array.from({ length: 192 }, (_, i) => ({
    ...base,
    id: 'p' + i,
    position: [i % 16, Math.floor(i / 16) % 4, -Math.floor(i / 64)],
  }))
  const g = prepareGeometry(world(sheet, placements), { heights: heights({ maxEdgeM: 0.125 }) })
  for (let i = 0; i < placements.length; i++) {
    const [x, y, z] = placements[i].position
    const h = g.intersect([x + 0.25, y + 0.5, 1], down, 0.5 - z, 1.5 - z)!
    assert.equal(h.instance, i)
    near(h.t, 1.002 - z)
  }
  assert.equal(prepareGeometry(world(sheet, [])).intersect([0, 0, 2], down, 0, Infinity), null)
})

test('the cut honors its budget, height range, level cap and immutable source after rejection', () => {
  const w = world()
  assert.throws(() => prepareGeometry(w, { heights: heights({ maxEdgeM: 0.00001 }) }), {
    code: 'geometry.level',
  })
  assert.throws(() => prepareGeometry(w, { maxTriangles: 1 }), { code: 'budget.triangles' })
  assert.throws(() => prepareGeometry(w, { maxTriangles: 3, heights: heights() }), {
    code: 'budget.triangles',
  })
  assert.throws(() => prepareGeometry(w, { heights: heights({ bounds: [-0.002, 0] }) }), {
    code: 'geometry.bounds',
  })
  assert.throws(() => prepareGeometry(w, { heights: heights({ sample: () => NaN }) }), {
    code: 'geometry.bounds',
  })
  assert.equal(w.revision, 0)
  assert.equal(w.meshes[0], sheet)
})

test('the fixed 0.5 mm footprint stays in rest space and is insensitive to world pose', () => {
  const points: Vec3[] = []
  const rows: Instance[] = [base, { ...base, id: 'far', position: [1000, 900, -300], scale: [3, 2, 4] }]
  const g = prepareGeometry(world(sheet, rows), {
    heights: heights({
      widthM: 0.0005,
      sample: (p) => {
        assert.deepEqual(p.position, p.rest)
        assert.deepEqual(p.normal, [0, 0, 1])
        if (p.edgeM > 0) points.push(p.rest)
        return -0.004
      },
    }),
  })
  assert.equal(points.length, 4)
  for (const [x, y] of points) {
    near(Math.abs(x - 0.5), 0.000125)
    near(Math.abs(y - 0.5), 0.000125)
  }
  assert.equal(g.world.instances[0].mesh, g.world.instances[1].mesh)
  near(g.intersect([1001.5, 901, -299], down, 0.001, 2)!.position[2], -300.016)
})

test('a bounded curved edge resolves its silhouette and cast shadow against two independent uniform cuts', (t) => {
  // z is independent of y, so one edge of the 4096² / 8192² reference
  // grids suffices to compare this silhouette and its shadow on z = -0.1.
  const h = (x: number) => -0.004 * x * x
  const options = heights({ curvatureBound: 0.008, sample: (p) => h(p.rest[0]) })
  const camera = (distance: number, angle: number) => ({
    camera: {
      near: 0.1,
      position: [0.5, 0.5 - distance * Math.sin(angle), distance * Math.cos(angle)] as Vec3,
      rotation: axisRotation([1, 0, 0], angle),
      fov: Math.PI / 3,
    },
    size: [1024, 1024] as const,
  })
  const original = world()
  const nearView = camera(0.75, 0),
    farView = camera(12, 0)
  const cut = (...views: ReturnType<typeof camera>[]) =>
    prepareGeometry(original, { heights: options, views })
  const nearCut = cut(nearView),
    farCut = cut(farView)
  assert.ok(nearCut.triangles > farCut.triangles)
  assert.equal(cut(nearView, farView).triangles, cut(farView, nearView).triangles)
  assert.equal(cut(farView, nearView).triangles, nearCut.triangles)
  let silhouette = 0,
    shadow = 0,
    reference = 0,
    change = 0,
    shadowChange = 0
  for (const distance of [0.75, 3, 12])
    for (const degrees of [0, 60, 80]) {
      const angle = (degrees * Math.PI) / 180
      const g = cut(camera(distance, angle))
      const pixels = 512 / Math.tan(Math.PI / 6)
      function compare(x: number, z: number, Z: number) {
        const depth = (t: number) => distance - 0.5 * Math.sin(angle) - t * Math.cos(angle)
        const y = (t: number) => (-0.5 * Math.cos(angle) + t * Math.sin(angle)) / depth(t)
        const dx = (x - 0.5) * (1 / depth(z) - 1 / depth(Z))
        return pixels * Math.hypot(dx, y(z) - y(Z))
      }
      for (let i = 0; i <= 8192; i++) {
        const x = i / 8192
        const z = g.intersect([x, 0, 1], down, 0.001, 2)!.position[2]
        const Z = h(x)
        const coarse = i % 2 ? (h(x - 1 / 8192) + h(x + 1 / 8192)) / 2 : Z
        reference = Math.max(reference, compare(x, coarse, Z))
        silhouette = Math.max(silhouette, compare(x, z, Z))
        shadow = Math.max(shadow, (Math.abs(z - Z) * 0.5 * pixels) / distance)
        change = Math.max(change, compare(x, z, 0))
        shadowChange = Math.max(shadowChange, (Math.abs(z) * 0.5 * pixels) / distance)
      }
    }
  t.diagnostic(
    JSON.stringify({
      near: nearCut.triangles,
      far: farCut.triangles,
      maxPixels: { reference, silhouette, shadow, change, shadowChange },
    }),
  )
  assert.ok(reference <= 0.1)
  assert.ok(silhouette <= 0.5 && shadow <= 0.5)
  assert.ok(change > 1 && shadowChange > 1)
})

test('full-detail virtual leaves replace proxies and stale page contents are rejected', () => {
  const raw = encodeGeometryPage(sheet)
  const w = world()
  const leaf = {
    id: sheet.id,
    triangles: 2,
    bytes: raw.length,
    hash: pageHash(raw),
    error: 0,
    radius: 1,
    center: [0, 0, 0] as Vec3,
    children: [],
  }
  const frame = {
    placements: w.instances,
    rasterCandidates: new Set<string>(),
    pixels: 1,
    epoch: 0,
    raster: false,
    meshes: [{ id: sheet.id, root: sheet.id, pages: [leaf] }],
  }
  assert.equal(prepareGeometry({ ...w, virtualGeometry: frame }).triangles, 2)
  assert.throws(() => prepareGeometry({ ...w, meshes: [], virtualGeometry: frame }), {
    code: 'geometry.page',
  })
  assert.throws(
    () =>
      prepareGeometry({
        ...w,
        meshes: [{ ...sheet, positions: new Float32Array(12) }],
        virtualGeometry: frame,
      }),
    { code: 'geometry.page' },
  )
})

test('a paged 128 × 128 sheet resolves once for both consumers and fails closed on any missing leaf', async () => {
  const planar = sheetMesh('plate', { columns: 128, rows: 128, at: (u, v) => [u, v, 0] })
  const { mesh, payloads } = await buildVirtualMesh(planar, { leafTriangles: 1024 })
  const leaves = mesh.pages.filter((p) => !p.children.length)
  assert.ok(leaves.length > 1)
  const placements: Instance[] = [base, { ...base, id: 'second', position: [2, 0, 0] }]
  const source: RenderWorld = {
    ...world(planar, placements),
    meshes: mesh.pages.map((p) => decodeGeometryPage(p, payloads.get(p.id)!)),
    instances: placements.flatMap((i) =>
      mesh.pages.map((p) => ({ ...i, id: partId(i, p.id), mesh: p.id })),
    ),
    virtualGeometry: {
      placements,
      meshes: [mesh],
      epoch: 1,
      pixels: 0,
      raster: true,
      rasterCandidates: new Set(),
    },
  }
  const options = { heights: heights({ maxEdgeM: 1 }) }
  const preview = displaceWorld(source, options)
  const finished = prepareGeometry(preview, options)
  assert.equal(finished.world, preview)
  assert.equal(preview.virtualGeometry, undefined)
  assert.deepEqual(
    preview.instances.map((i) => i.id),
    placements.map((i) => i.id),
  )
  assert.equal(finished.triangles, (2 * planar.indices.length) / 3)
  const hit = finished.intersect([0.5, 0.5, 1], down, 0, 2)!
  near(hit.edgeM, 0.5)
  near(Math.abs(hit.position[2]), 0.004)
  const missing = leaves[0].id
  assert.throws(
    () => displaceWorld({ ...source, meshes: source.meshes.filter((m) => m.id !== missing) }, options),
    { code: 'geometry.page' },
  )
  assert.throws(
    () =>
      prepareGeometry(
        {
          ...source,
          instances: source.instances.filter((i) => i.id !== partId(placements[1], missing)),
        },
        options,
      ),
    { code: 'geometry.page' },
  )
  assert.throws(() => prepareGeometry(source, { ...options, maxTriangles: 100 }), {
    code: 'budget.triangles',
  })
})
