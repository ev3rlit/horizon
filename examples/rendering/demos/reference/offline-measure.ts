/** Run from the repository root, directing stdout to a fresh report.
 * TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx examples/rendering/demos/reference/offline-measure.ts
 * D06 is a test subject. This driver only reads the previously frozen mask and
 * acceptance criteria and uses the public product entry point for all paths. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import {
  freezeFrame,
  output,
  pathTrace,
  prepareTrace,
  realtime,
  type FixedFrame,
  type Vec3,
} from '@everlight/rendering/offline'
import { rotate, type RenderScene } from '@everlight/rendering/host'
import { roomFrame } from './offline'

const inputs = new URL(
  '../../../../docs/features/rendering/offline-path-tracing/fixtures/02/',
  import.meta.url,
)
const read = (name: string) => readFileSync(new URL(name + '.json', inputs))
const digest = (v: string | Buffer) => createHash('sha256').update(v).digest('hex')
const { seeds, statistics, spp, production } = JSON.parse(read('criteria').toString()) as {
  seeds: number[]
  statistics: Record<string, number>
  spp: number[]
  production: { maxScatters: number }
}
const {
  mask,
  maskDigest,
  options,
  frame: at,
} = JSON.parse(read('d06').toString()) as {
  mask: number[]
  maskDigest: string
  options: { width: number; height: number }
  frame: { time: number }
}
assert.equal(digest(JSON.stringify(mask)), maskDigest)
assert.equal(mask.length, 78)
assert.equal(new Set(seeds).size, 8)
assert.deepEqual(spp, [16, 64, 256])
assert.equal(production.maxScatters, 8)
const n = spp[spp.length - 1]
const layerNames = ['emission', 'direct', 'indirect'] as const
const channels = [0, 1, 2]

function paired(d: number[]) {
  const mean = d.reduce((a, b) => a + b, 0) / d.length
  const variance = d.reduce((a, b) => a + (b - mean) ** 2, 0) / (d.length - 1)
  const half = statistics.t7 * Math.sqrt(variance / d.length)
  return { differences: d, mean, lower: mean - half, upper: mean + half }
}

type FrameTransform = (frame: FixedFrame) => FixedFrame
type Variant = Parameters<typeof roomFrame>[0]
function observe(variant: Variant, transform: FrameTransform) {
  const frozen = freezeFrame(roomFrame(variant), {
    time: at.time,
    diffuse: true,
    size: [options.width, options.height],
  })
  const frame = transform(frozen)
  assert.equal(frame.sourceKey, frozen.sourceKey)
  assert.equal(frame.viewKey, frozen.viewKey)
  return frame
}

async function measure(variant: Variant, transform: FrameTransform) {
  const frame = observe(variant, transform)
  const preview = await output(frame, realtime())
  assert.equal(frame.sourceKey, preview.sourceKey)
  assert.equal(frame.viewKey, preview.viewKey)
  const instances = preview.scene.world.instances
  let triangles = 0
  let maxDepth = 0
  let minDepth = Infinity
  let wrongId = 0
  const rows = seeds.map((seed, i) => {
    const trace = prepareTrace(frame, pathTrace(n, seed))
    const { integrator, width, height } = trace
    assert.deepEqual([width, height], [options.width, options.height])
    triangles = trace.triangles
    const levels = spp.map((spp) => ({
      spp,
      emission: [0, 0, 0],
      direct: [0, 0, 0],
      indirect: [0, 0, 0],
    }))
    let max = 0
    for (const pixel of mask) {
      const x = pixel % width,
        y = Math.floor(pixel / width)
      if (i === 0) {
        const center = integrator.center(x, y)
        if (instances[center.instance]?.id !== 'porcelain') wrongId++
        maxDepth = Math.max(maxDepth, center.depth)
        minDepth = Math.min(minDepth, center.depth)
      }
      const sum = { emission: [0, 0, 0], direct: [0, 0, 0], indirect: [0, 0, 0] }
      let count = 0
      for (const level of levels) {
        for (; count < level.spp; count++) {
          const layer = integrator.sample(x, y, count)
          for (const key of layerNames)
            for (const c of channels) {
              const value = layer[key][c]
              if (!Number.isFinite(value) || value < 0) assert.fail('Invalid linear layer ' + key)
              max = Math.max(max, value)
              sum[key][c] += value
            }
        }
        for (const key of layerNames)
          for (const c of channels) level[key][c] += sum[key][c] / (count * mask.length)
      }
    }
    return { seed, key: trace.key, max, levels }
  })
  return {
    variant,
    sourceKey: frame.sourceKey,
    viewKey: frame.viewKey,
    triangles,
    wrongId,
    minDepth,
    maxDepth,
    rows,
  }
}

export async function verifyLighting(transform: FrameTransform = (frame) => frame) {
  const red = await measure('red', transform)
  const white = await measure('white', transform)
  const closed = await measure('closed', transform)
  const final = (v: typeof red, i: number) => v.rows[i].levels.at(-1)!
  const ratio = (v: typeof red, i: number) => {
    const [r, g] = final(v, i).indirect
    assert.ok(g > 0, 'No indirect green at the fixed porcelain mask')
    return r / g
  }
  const direct = channels.map((c) =>
    paired(
      seeds.map((_, i) => {
        const ref = final(white, i).direct[c]
        return (final(red, i).direct[c] - ref) / Math.max(statistics.blackFloor, ref)
      }),
    ),
  )
  const indirect = paired(seeds.map((_, i) => ratio(red, i) - ratio(white, i)))
  const variants = [red, white, closed]
  const pass = {
    distinctSources: new Set(variants.map((v) => v.sourceKey)).size === 3,
    porcelain: variants.every((v) => v.wrongId === 0 && v.minDepth > 0),
    direct: direct.every(
      (c) => Math.max(Math.abs(c.lower), Math.abs(c.upper)) <= statistics.maxD06DirectDrift,
    ),
    indirect: indirect.lower > 0,
    closed: closed.rows.every((row) => row.max <= statistics.linearAbsolute),
  }
  console.log(
    JSON.stringify(
      {
        version: 1,
        node: process.version,
        v8: process.versions.v8,
        arch: process.arch,
        inputs: {
          criteria: digest(read('criteria')),
          d06: digest(read('d06')),
          maskDigest,
          pixels: mask.length,
          seeds,
          spp,
        },
        paths: variants.length * seeds.length * n * mask.length,
        variants,
        paired: { directRelativeToWhite: direct, indirectRedGreenRatio: indirect },
        pass,
      },
      null,
      2,
    ),
  )
  if (!Object.values(pass).every(Boolean)) process.exitCode = 1
}
// Independent D06-only CPU projection of the preview's actual vertex buffers.
// The comparison uses no tracer camera, BVH, clipping or hit routines.
function rasterize({ world, camera, document }: RenderScene) {
  const { width, height } = options
  const ids = new Int32Array(width * height).fill(-1)
  const depths = new Float64Array(width * height).fill(Infinity)
  assert.ok(camera.projection !== 'orthographic')
  const [qx, qy, qz, qw] = camera.rotation
  const focal = (0.5 * height) / Math.tan(camera.fov * 0.5)
  const { near } = camera
  const project = ([x, y, z]: Vec3): Vec3 => [
    width * 0.5 + (focal * x) / z,
    height * 0.5 - (focal * y) / z,
    1 / z,
  ]
  function triangle(id: number, a: Vec3, b: Vec3, c: Vec3, doubleSided: boolean) {
    const det = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (det === 0 || (!doubleSided && det > 0)) return
    const first = (i: number) => Math.max(0, Math.ceil(Math.min(a[i], b[i], c[i]) - 0.5))
    const last = (i: number) =>
      Math.min((i === 0 ? width : height) - 1, Math.floor(Math.max(a[i], b[i], c[i]) - 0.5))
    const x0 = first(0),
      x1 = last(0),
      y0 = first(1),
      y1 = last(1)
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - a[0],
          dy = y + 0.5 - a[1]
        const v = (dx * (c[1] - a[1]) - dy * (c[0] - a[0])) / det
        const w = ((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) / det
        const u = 1 - v - w
        if (u < 0 || v < 0 || w < 0) continue
        const index = y * width + x
        const depth = 1 / (u * a[2] + v * b[2] + w * c[2])
        if (depth < depths[index]) {
          ids[index] = id
          depths[index] = depth
        }
      }
  }
  const meshes = new Map(world.meshes.map((m) => [m.id, m]))
  const programs = new Map(world.surfaces.map((s) => [s.id, s.program]))
  const surfaces = new Map(document.materials.map((m) => [m.id, m]))
  for (const [id, instance] of world.instances.entries()) {
    const { positions, indices } = meshes.get(instance.mesh)!
    const { scale = 1, rotation = [0, 0, 0, 1], position } = instance
    const factors = typeof scale === 'number' ? [scale, scale, scale] : scale
    const vertices: Vec3[] = []
    for (let i = 0; i < positions.length; i += 3) {
      const p = rotate(rotation, [
        positions[i] * factors[0],
        positions[i + 1] * factors[1],
        positions[i + 2] * factors[2],
      ])
      const [x, y, z] = rotate(
        [-qx, -qy, -qz, qw],
        [
          p[0] + position[0] - camera.position[0],
          p[1] + position[1] - camera.position[1],
          p[2] + position[2] - camera.position[2],
        ],
      )
      vertices.push([x, y, -z])
    }
    const doubleSided = !!surfaces.get(programs.get(instance.surface)!)!.doubleSided
    for (let i = 0; i < indices.length; i += 3) {
      const polygon: Vec3[] = []
      let previous = vertices[indices[i + 2]]
      for (let j = 0; j < 3; j++) {
        const p = vertices[indices[i + j]]
        if (p[2] >= near !== previous[2] >= near) {
          const t = (near - previous[2]) / (p[2] - previous[2])
          polygon.push(
            project([
              previous[0] + t * (p[0] - previous[0]),
              previous[1] + t * (p[1] - previous[1]),
              near,
            ]),
          )
        }
        if (p[2] >= near) polygon.push(project(p))
        previous = p
      }
      for (let k = 2; k < polygon.length; k++)
        triangle(id, polygon[0], polygon[k - 1], polygon[k], doubleSided)
    }
  }
  return { ids, depths, focal }
}

export async function verifyVisibility(transform: FrameTransform = (frame) => frame) {
  const { width, height } = options
  const { geometry } = JSON.parse(read('criteria').toString())
  assert.equal(geometry.excludePx, 1)
  const rows = []
  for (const variant of ['red', 'white', 'closed'] as const) {
    const frame = observe(variant, transform)
    const preview = await output(frame, realtime())
    const { integrator } = prepareTrace(frame, pathTrace(n, seeds[0]))
    const { ids, depths, focal } = rasterize(preview.scene)
    let tested = 0,
      wrongId = 0,
      wrongDepth = 0,
      maxErrorM = 0
    const failures: unknown[] = []
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const index = x + y * width,
          center = integrator.center(x, y)
        let interior = true
        for (let j = Math.max(0, y - 1); j <= Math.min(height - 1, y + 1); j++)
          for (let i = Math.max(0, x - 1); i <= Math.min(width - 1, x + 1); i++)
            if (ids[j * width + i] !== ids[index]) interior = false
        if (!interior) continue
        tested++
        const expected =
          ids[index] < 0
            ? 0
            : depths[index] *
              Math.hypot(1, (x + 0.5 - width / 2) / focal, (y + 0.5 - height / 2) / focal)
        const error = Math.abs(expected - center.depth)
        const ok = error <= Math.max(geometry.depthAbsM, expected * geometry.depthRelative)
        maxErrorM = Math.max(maxErrorM, error)
        if (ids[index] !== center.instance) wrongId++
        if (!ok) wrongDepth++
        if ((!ok || ids[index] !== center.instance) && failures.length < 5)
          failures.push({ x, y, expected, id: ids[index], center })
      }
    rows.push({
      variant,
      sourceKey: frame.sourceKey,
      viewKey: frame.viewKey,
      excluded: ids.length - tested,
      tested,
      wrongId,
      wrongDepth,
      maxErrorM,
      failures,
    })
  }
  const pass = rows.every((r) => r.tested > 0 && r.wrongId === 0 && r.wrongDepth === 0)
  console.log(JSON.stringify({ version: 1, kind: 'cpu-projection', width, height, rows, pass }, null, 2))
  if (!pass) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--visibility')) void verifyVisibility()
  else void verifyLighting()
}
