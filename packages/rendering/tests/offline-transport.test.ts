import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { add, cross, normalize, scaleVector, lookAt } from '../src/scene/math'
import type { Light, Mesh, RenderWorld, Surface, Vec3, ViewCamera } from '../src/scene/types'
import type { Geometry, Shade, TraceOptions } from '../src/offline/types'
import { prepareGeometry } from '../src/offline/geometry'
import { createIntegrator } from '../src/offline/transport'
import {
  footprint,
  makeCamera,
  makeSequence,
  scatterKey,
  uniform,
} from '../src/offline/transport/camera'

const fixture = (name: string) =>
  JSON.parse(
    readFileSync(
      new URL(
        '../../../docs/features/rendering/offline-path-tracing/fixtures/02/' + name + '.json',
        import.meta.url,
      ),
      'utf8',
    ),
  )
const { seeds, statistics } = fixture('criteria') as {
  seeds: number[]
  statistics: Record<string, number>
}
const expected = fixture('expected')
const cases = fixture('cases')
const black: Vec3 = [0, 0, 0]
const white: Vec3 = [1, 1, 1]
const X: Vec3 = [1, 0, 0],
  Y: Vec3 = [0, 1, 0],
  Z: Vec3 = [0, 0, 1]
const shade: Shade = (hit) => {
  const s = hit.surface
  const [r, g, b, alpha] = s.baseColor ?? [0, 0, 0, 1]
  return {
    base: [r, g, b],
    alpha,
    emission: s.emissive ?? black,
    normal: hit.normal,
    roughness: s.roughness ?? 1,
    metallic: s.metallic ?? 0,
    diffuse: s.program === 'lambert',
    doubleSided: !s.emissive,
  }
}
function quad(id: string, center: Vec3, u: Vec3, v: Vec3, coat: Partial<Surface> = {}) {
  const n = normalize(cross(u, v))
  const positions = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].flatMap(([a, b]) => add(center, add(scaleVector(u, a), scaleVector(v, b))))
  const mesh: Mesh = {
    id,
    positions: new Float32Array(positions),
    normals: new Float32Array([...n, ...n, ...n, ...n]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  }
  const surface: Surface = { id, program: 'lambert', ...coat }
  return { mesh, surface, instance: { id, mesh: id, surface: id, position: black } }
}
function scene(parts: ReturnType<typeof quad>[], lights: Light[] = []) {
  const world: RenderWorld = {
    id: 'test',
    revision: 1,
    textures: [],
    environment: {},
    lights,
    meshes: parts.map((p) => p.mesh),
    instances: parts.map((p) => p.instance),
    surfaces: parts.map((p) => p.surface),
  }
  return prepareGeometry(world)
}
const camera: ViewCamera = {
  projection: 'orthographic',
  position: Z,
  rotation: [0, 0, 0, 1],
  near: 0.001,
  far: 10,
  height: 1e-7,
}
function options(patch: Partial<TraceOptions> = {}): TraceOptions {
  return {
    camera,
    width: 1,
    height: 1,
    seed: 1306,
    time: 7.68,
    maxBounces: 1,
    sky: () => black,
    skyActive: false,
    emits: (s) => !!s.emissive,
    ...patch,
  }
}
const unitSky = { skyActive: true, sky: () => white }
const diffuse = quad('receiver', black, X, Y, { baseColor: [0.18, 0.18, 0.18, 1] })
const sun: Light = {
  id: 'sun',
  kind: 'directional',
  direction: [0, 0, -1],
  illuminance: 100,
  color: white,
}
const close = (a: number, b: number, tolerance = 1e-11) =>
  assert.ok(Math.abs(a - b) <= tolerance, String(a) + ' expected ' + b)

test('P0 directional lux, orthographic depth, cutout threshold and opaque shadow agree', () => {
  const sheet = (opacity: number) =>
    quad('screen', [0, 0, 0.5], X, Y, { alphaCutoff: 0.5, baseColor: [0, 0, 0, opacity] })
  const open = createIntegrator(scene([diffuse, sheet(0.499)], [sun]), shade, options())
  assert.deepEqual(open.center(0, 0), { instance: 0, normal: Z, depth: 1 })
  const result = open.sample(0, 0, 0)
  for (const v of result.direct) close(v, expected.diffuse.direct)
  assert.deepEqual([result.indirect, result.emission], [black, black])
  const closed = createIntegrator(scene([diffuse, sheet(0.5)], [sun]), shade, options())
  assert.equal(closed.center(0, 0).instance, 1)
  assert.deepEqual(closed.sample(0, 0, 0).direct, black)
  const fromBelow = options({ camera: { ...camera, position: [0, 0, 0.25] } })
  const blocked = createIntegrator(scene([diffuse, sheet(0.5)], [sun]), shade, fromBelow)
  assert.equal(blocked.center(0, 0).instance, 0)
  assert.deepEqual(blocked.sample(0, 0, 0).direct, black)
})

test('P0 camera centre, lens convergence, clip distances and counter addresses', () => {
  const c: ViewCamera = {
    position: [0, 0, 1],
    rotation: [0, 0, 0, 1],
    fov: Math.PI / 2,
    near: 0.1,
    aperture: 2,
  }
  const p = options({ camera: c, width: 3, height: 3 })
  const ray = makeCamera(p)(1, 1)
  close(ray.direction[2], -1)
  close(footprint(ray, Z, 1), 2 / 3)
  const offAxis = makeCamera(p)(0, 0)
  close(offAxis.min * offAxis.direction[2], -0.1)
  const lens = makeCamera({ ...p, lens: { focusM: 1, sensorHeightM: 0.024 } })(1, 1, 42)
  assert.notDeepEqual(lens.origin, c.position)
  const pinhole = makeCamera(p)(1, 1, 42)
  close(
    lens.origin[0] - lens.direction[0] / lens.direction[2],
    -pinhole.direction[0] / pinhole.direction[2],
  )
  const miss = createIntegrator(scene([]), shade, p)
  assert.deepEqual(miss.center(1, 1), { instance: -1, normal: black, depth: 0 })
  const sequence = makeSequence(p)
  const address = sequence(2, 3, 4)
  for (const other of [
    sequence(2, 3, 5),
    sequence(3, 2, 4),
    makeSequence({ ...p, frame: 0 })(2, 3, 4),
    makeSequence({ ...p, shutter: 2 })(2, 3, 4),
  ])
    assert.notEqual(address, other)
  assert.equal(
    makeSequence({ ...p, frame: 184, time: 7 })(1, 2, 3),
    makeSequence({ ...p, frame: 184, time: 8 })(1, 2, 3),
  )
  assert.equal(
    new Set(Array.from({ length: 13 }, (_, i) => uniform(scatterKey(address, 0), i))).size,
    13,
  )
})

test('P0 analytic emitters, active sky, local attenuation and invalid radiometry', () => {
  const rect: Light = {
    id: 'rect',
    kind: 'rectangle',
    position: black,
    right: X,
    direction: Z,
    width: 2,
    height: 4,
    candela: 80,
    color: white,
    range: 1e6,
  }
  const lamp = createIntegrator(scene([], [rect]), shade, options())
  close(lamp.sample(0, 0, 0).emission[0], expected.diffuse.rect)
  const point: Light = { id: 'key', kind: 'point', position: Z, color: white, candela: 100, range: 2 }
  for (const source of [
    point,
    { ...point, kind: 'spot' as const, direction: [0, 0, -1] as Vec3, inner: 0.25, outer: 0.5 },
  ]) {
    const value = createIntegrator(scene([diffuse], [source]), shade, options()).sample(0, 0, 0).direct
    close(value[0], expected.diffuse.direct * (1 - 0.25 ** 2) ** 2, 1e-10)
  }
  const withSky = createIntegrator(
    scene([], [{ ...sun, direction: Z, angularRadius: 0.1 }]),
    shade,
    options(unitSky),
  )
  close(withSky.sample(0, 0, 0).emission[0], 1 + 100 / (Math.PI * Math.sin(0.1) ** 2))
  assert.throws(() => createIntegrator(scene([], [{ ...point, radius: 1 }]), shade, options()), /sphere/)
  assert.throws(
    () => createIntegrator(scene([], [{ ...sun, illuminance: -1 }]), shade, options()),
    /from 0|nonnegative/,
  )
  assert.throws(() => createIntegrator(scene([]), shade, options({ maxBounces: -1 })), /scattering/)
  assert.throws(
    () => createIntegrator(scene([]), shade, options({ lens: { focusM: 1, sensorHeightM: 0.024 } })),
    /perspective/,
  )
})

function compare(
  name: string,
  geometry: Geometry,
  patch: Partial<TraceOptions>,
  channel: 'direct' | 'indirect',
  target: Vec3,
  sampleSeeds = seeds,
) {
  const spp = 65536
  const samples = sampleSeeds.map((seed) => {
    const integrator = createIntegrator(geometry, shade, options({ ...patch, seed }))
    const sum = [0, 0, 0]
    for (let i = 0; i < spp; i++) {
      const layers = integrator.sample(0, 0, i)
      if (channel === 'indirect' && (layers.direct[0] !== 0 || layers.emission[0] !== 0))
        assert.fail('slit visible to the primary point')
      for (let c = 0; c < 3; c++) sum[c] += layers[channel][c]
    }
    return sum.map((v) => v / spp)
  })
  const result = target.map((goal, c) => {
    const mean = samples.reduce((a, row) => a + row[c], 0) / samples.length
    const variance = samples.reduce((a, row) => a + (row[c] - mean) ** 2, 0) / (samples.length - 1)
    const t = samples.length === 16 ? 2.13145 : statistics.t7
    const half = t * Math.sqrt(variance / samples.length)
    return { mean, bias: mean - goal, ci: [mean - goal - half, mean - goal + half] }
  })
  console.log(JSON.stringify({ name, spp, seeds: sampleSeeds, channel, samples, result }))
  result.forEach(({ mean }, c) =>
    close(
      mean,
      target[c],
      Math.max(statistics.analyticAbsolute, statistics.analyticRelative * target[c]),
    ),
  )
}

test('P1 direct area-light MIS agrees for a rectangular light and two emitting triangles', () => {
  // Solid-angle integral of the projected rectangle at its center axis.
  const edge = (x: number, y: number) => (x / Math.hypot(1, x)) * Math.atan(y / Math.hypot(1, x))
  const fraction = (2 / Math.PI) * (edge(1, 2) + edge(2, 1))
  const expected = 0.18 * 10 * fraction
  const rect: Light = {
    id: 'panel',
    kind: 'rectangle',
    position: Z,
    right: X,
    direction: [0, 0, -1],
    width: 2,
    height: 4,
    candela: 80,
    color: white,
    range: 1e6,
  }
  const panel = quad('panel', Z, scaleVector(Y, 2), X, { emissive: [10, 10, 10] })
  const view = options({ camera: { ...camera, position: [0, 0, 0.5] } })
  for (const geometry of [scene([diffuse], [rect]), scene([diffuse, panel])]) {
    const integrator = createIntegrator(geometry, shade, view)
    let direct = 0
    for (let i = 0; i < 65536; i++) direct += integrator.sample(0, 0, i).direct[0]
    close(direct / 65536, expected, 0.01 * expected)
  }
})

test('P1 multiple analytic sources retain both direction and sample identity under re-registration', () => {
  const second: Light = {
    id: 'alternate',
    kind: 'directional',
    direction: [0.8, 0, -0.6],
    illuminance: 40,
    color: [0.8, 0.5, 0.2],
  }
  const first = createIntegrator(scene([diffuse], [sun, second]), shade, options())
  const reversed = createIntegrator(scene([diffuse], [second, sun]), shade, options())
  for (let i = 0; i < 64; i++) assert.deepEqual(first.sample(0, 0, i), reversed.sample(0, 0, i))
})

test('P1 unit hemisphere MIS matches independent diffuse and metal integrals', () => {
  compare('lambert', scene([diffuse]), unitSky, 'direct', scaleVector(white, expected.diffuse.uniform))
  const metal = (f0: Vec3, roughness: number) =>
    quad('metal', black, X, Y, { program: 'ggx', metallic: 1, roughness, baseColor: [...f0, 1] })
  compare(
    'ggx',
    scene([metal(cases.metal.f0, cases.metal.roughness)]),
    unitSky,
    'direct',
    expected.metal,
  )
  compare(
    'rough white',
    scene([metal(white, 1)]),
    unitSky,
    'direct',
    scaleVector(white, expected.roughWhite),
  )
})

test('P1 concealed emitter only reaches the receiver via a diffuse patch', () => {
  const s = cases.slit
  const local = options({
    camera: { ...camera, position: [0.85, 0.5, 0], rotation: lookAt([0.85, 0.5, 0], [1, 0.5, 0]) },
    maxBounces: 2,
  })
  const ex = scaleVector(X, s.halfExtent),
    ez = scaleVector(Z, s.halfExtent)
  const screen = (id: string, [a, b]: number[]) =>
    quad(id, [s.blockerX, (a + b) * 0.5, 0], scaleVector(Y, (b - a) * 0.5), scaleVector(Z, s.halfZ))
  const rho = (r: number): Partial<Surface> => ({ baseColor: [r, r, r, 1] })
  const parts = [
    quad('receiver', s.receiver, scaleVector(Z, 0.05), scaleVector(Y, 0.05), rho(s.receiverRho)),
    quad('floor', [0, s.floorY, 0], ez, ex, rho(s.floorRho)),
    quad('light', [0, s.lightY, 0], ex, ez, { emissive: s.lightRGB }),
    screen('upper', s.upper),
  ]
  compare('slit', scene(parts), local, 'indirect', expected.slit.indirect)
  compare(
    'slit independent holdout',
    scene(parts),
    local,
    'indirect',
    expected.slit.indirect,
    Array.from({ length: 16 }, (_, i) => 65536 + i),
  )
  const closed = createIntegrator(scene([...parts, screen('lower', s.lower)]), shade, local)
  const short = createIntegrator(scene(parts), shade, { ...local, maxBounces: 1 })
  for (let i = 0; i < 4096; i++) {
    for (const tracer of [closed, short]) {
      const layers = tracer.sample(0, 0, i)
      assert.deepEqual(layers.indirect, black)
      assert.deepEqual(layers.direct, black)
    }
  }
})
