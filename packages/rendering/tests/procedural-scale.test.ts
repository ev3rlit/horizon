import assert from 'node:assert/strict'
import test from 'node:test'
import { castWall } from '../../../examples/rendering/materials/recipes'
import { fromHalf } from '../src/device/shared/pixels'
import { toHalf } from '../src/features/common/half'
import {
  bakeMaterial,
  color,
  field,
  materialBake,
  materialTiles,
  restoreMaterial,
  sampleMaterial,
  slope,
  surface,
  type MaterialTile,
  type Node,
  type Surface,
} from '../src/features/material'

const sizes = [512, 1024, 2048, 4096, 8192]
const extentM = [1.15, 1.15] as const
const sideM = extentM[0]
const rain = 'weather.rain'
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) <= 1e-5, actual + ' vs ' + expected)

function patches(n: number) {
  const corner = (x: number, y: number) => ({ x, y, width: 2, height: 2 })
  return [
    corner(0, 0),
    corner(n - 2, 0),
    corner(0, n - 2),
    corner(n - 2, n - 2),
    { x: n / 2 - 2, y: n / 2 - 2, width: 4, height: 4 },
    { x: 126, y: n - 130, width: 4, height: 4 },
  ]
}

// Compute from normalized chart coordinates, independently of the crop's local pitch or origin.
const centre = (n: number, x: number, y: number) =>
  [((x + 0.5) / n - 0.5) * sideM, (0.5 - (y + 0.5) / n) * sideM] as const

test('T05: analytic height, signed gradient and 2×2 footprint over corners and crossed tile boundaries', () => {
  const x = field.coordinate('x'),
    y = field.coordinate('y')
  const relief = field.add(0.5, field.multiply(x, 0.2), field.multiply(y, -0.35))
  const plate = surface.of({
    color: color.scale([1, 0.5, 0.25], field.smooth(x, -1e-6, 1e-6)),
    relief,
    depth: 0.006,
    roughness: field.add(0.5, field.multiply(y, 0.25)),
  })
  for (const n of sizes)
    for (const region of patches(n)) {
      const grid = { width: n, height: n, extentM, region, samples: 4 as const, budgetBytes: 256 }
      const visited = new Set<number>()
      for (const tile of materialTiles(plate, grid, 2)) {
        assert.ok(tile.planes.reduce((sum, p) => sum + p.byteLength, 0) <= grid.budgetBytes)
        for (let i = 0; i < tile.width * tile.height; i++) {
          const u = tile.x + (i % tile.width),
            v = tile.y + Math.floor(i / tile.width)
          assert.ok(
            u >= region.x &&
              u < region.x + region.width &&
              v >= region.y &&
              v < region.y + region.height,
          )
          assert.ok(!visited.has(v * n + u))
          visited.add(v * n + u)
          const p = restoreMaterial(tile, i)
          const [cx, cy] = centre(n, u, v)
          close(p.heightM, 0.006 * (0.5 + 0.2 * cx - 0.35 * cy))
          close(p.slope[0], 0.0012)
          close(p.slope[1], -0.0021)
          // The sample width is half the full-grid pitch even when the allocation is only 2×2.
          const quarter = sideM / (4 * n)
          let mean = 0,
            rough4 = 0
          for (const dx of [-quarter, quarter])
            for (const dy of [-quarter, quarter]) {
              const sample = sampleMaterial(plate, [cx + dx, cy + dy], 2 * quarter)
              mean += sample.color[0] / 4
              rough4 += sample.roughness ** 4 / 4
            }
          close(p.color[0], mean)
          close(p.roughness, rough4 ** 0.25)
        }
      }
      assert.equal(visited.size, region.width * region.height)
    }
})

type Texel = ReturnType<typeof restoreMaterial>
type Direct = ReturnType<typeof sampleMaterial>
type Observation = Pick<
  Direct,
  'heightM' | 'normal' | 'roughness' | 'metallic' | 'occlusion' | 'wetness' | 'alpha'
> & { color: ArrayLike<number> }

// Same four half-precision textures as the device contract. The wall is opaque.
function quantize(tile: MaterialTile): MaterialTile {
  return { ...tile, planes: tile.planes.map((plane) => plane.map((value) => fromHalf(toHalf(value)))) }
}

// The CPU evaluator cannot fetch a GPU texture. Replace just the device reader with its decoded
// value and XY gradient. Both its wet-layer and porosity consumers must see the same restored texel.
// The vertical wet layer does not read lost variance. The test compares intrinsic roughness.
function withTexel(live: Surface, texel: Texel): Surface {
  const reader = live.args[0]
  assert.equal(reader.gives, 'surface')
  assert.equal(reader.op, undefined)
  const [p, q] = texel.slope
  const gradient = field.add(
    field.multiply(field.coordinate('x'), p),
    field.multiply(field.coordinate('y'), q),
  )
  const dry = surface.of({
    color: [texel.color[0], texel.color[1], texel.color[2]],
    depth: texel.depth,
    relief: texel.relief,
    slope: slope.of(gradient, 1),
    roughness: texel.roughness,
    occlusion: texel.occlusion,
    metallic: texel.metallic,
  })
  function bind(n: Node): Node {
    if (n === reader) return dry
    const args = n.args.map(bind)
    return args.every((item, i) => n.args[i] === item) ? n : { ...n, args }
  }
  return bind(live) as Surface
}

function errors() {
  const angles: number[] = []
  const sums = new Float64Array(8)
  let maxHeightM = 0
  function add(reference: Observation, measured: Observation) {
    const values = (p: Observation) => [
      p.color[0],
      p.color[1],
      p.color[2],
      p.alpha,
      p.roughness,
      p.metallic,
      p.occlusion,
      p.wetness,
    ]
    const a = values(reference)
    values(measured).forEach((v, i) => (sums[i] += Math.abs(v - a[i])))
    assert.ok(measured.normal.every(Number.isFinite))
    maxHeightM = Math.max(maxHeightM, Math.abs(measured.heightM - reference.heightM))
    const dot = reference.normal.reduce((sum, x, i) => sum + x * measured.normal[i], 0)
    angles.push((Math.acos(Math.min(1, Math.max(-1, dot))) * 180) / Math.PI)
  }
  function verify() {
    assert.equal(angles.length, 48 * 3)
    const p95Deg = angles.sort((a, b) => a - b)[Math.ceil(angles.length * 0.95) - 1]
    const maxChannelMAE = Math.max(...sums) / angles.length
    assert.ok(
      maxChannelMAE <= 0.002 && maxHeightM <= 0.00001 && p95Deg <= 1,
      JSON.stringify({ maxChannelMAE, maxHeightM, p95Deg }),
    )
    return { samples: angles.length, maxChannelMAE, maxHeightM, p95Deg }
  }
  return { add, verify }
}

for (const n of sizes)
  test('T05: direct, baked and live-over-baked wall samples at ' + n + '²', (t) => {
    const dry = castWall(7, 1),
      wet = surface.wet(dry, field.input(rain))
    const grid = { width: n, height: n, extentM, budgetBytes: 1024 }
    const hybrid = materialBake('wall', wet, { ...grid, mode: 'hybrid' })
    assert.equal(hybrid.surface.op, 'wet')
    assert.equal(hybrid.planes.length, 4)
    const bakedErrors = errors(),
      hybridErrors = errors()
    for (const region of patches(n)) {
      const crop = { ...grid, region }
      const staticTile = quantize(bakeMaterial(dry, crop))
      const live = Array.from({ length: region.width * region.height }, (_, i) =>
        withTexel(hybrid.surface, restoreMaterial(staticTile, i)),
      )
      for (const amount of [0, 0.25, 1]) {
        const inputs = { [rain]: amount }
        const frozen = bakeMaterial(surface.wet(dry, amount), crop)
        const packed = quantize(frozen)
        for (const [i, graph] of live.entries()) {
          const uv = centre(n, region.x + (i % region.width), region.y + Math.floor(i / region.width))
          const direct = sampleMaterial(wet, uv, sideM / n, inputs)
          const f32 = restoreMaterial(frozen, i)
          close(f32.heightM, direct.heightM)
          close(f32.roughness, direct.roughness)
          close(f32.wetness, Math.min(amount, 0.5))
          for (let k = 0; k < 3; k++) {
            close(f32.color[k], direct.color[k])
            close(f32.normal[k], direct.normal[k])
          }
          bakedErrors.add(direct, restoreMaterial(packed, i))
          hybridErrors.add(direct, sampleMaterial(graph, uv, sideM / n, inputs))
        }
      }
    }
    t.diagnostic(
      JSON.stringify({ resolution: n, baked: bakedErrors.verify(), hybrid: hybridErrors.verify() }),
    )
  })
