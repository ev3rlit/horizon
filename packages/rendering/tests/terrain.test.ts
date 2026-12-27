import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  blurRaster,
  createRaster,
  curvatureRaster,
  drain,
  drainageArea,
  editRaster,
  fields,
  gridOf,
  groundOf,
  lakeDepth,
  rasterizeField,
  resampleRaster,
  sampleRaster,
  skyRaster,
  slideErosion,
  slopeRaster,
  spreadArea,
  streamErosion,
  terrain,
  terrainShadows,
  waterErosion,
  wetnessRaster,
  type Raster,
} from '../src/features'
import {
  choosePatches,
  clearance,
  createRelief,
  layoutOf,
  rangesOf,
  slide,
  updateRelief,
  type Patch,
} from '../src/features/terrain/levels'
import { terrainIndices } from '../src/features/terrain/host'
import { fault } from './graph-fixtures'

const near = (value: number, wanted: number, gap: number, what = '') =>
  assert.ok(Math.abs(value - wanted) <= gap, `${what} ${value} instead of ${wanted}`)
const gridFor = (cells: number, spacing = 8) =>
  gridOf({ size: [cells * spacing, cells * spacing], spacing })
const rough = (cells: number, spacing = 8): Raster =>
  rasterizeField(
    fields.add(
      fields.multiply(fields.power(fields.ridged({ size: 900, octaves: 6, seed: 2 }), 2), 400),
      fields.multiply(fields.fbm({ size: 1500, seed: 4 }), 100),
    ),
    gridFor(cells, spacing),
  )
const total = (raster: Raster) => raster.data.reduce((sum, value) => sum + value, 0)
const whole = (raster: Raster) => ({ x: 0, y: 0, width: raster.columns, height: raster.rows })
const reliefOf = (raster: Raster) => {
  const layout = layoutOf(raster, { quads: 16, refinement: 2, closeDistance: 60 })
  assert.ok(layout)
  const relief = createRelief(layout)
  updateRelief(relief, raster, whole(raster))
  return relief
}

// ---------------------------------------------------------------- levels of detail

test('Patches cover the ground once, and no edge skips a level', () => {
  const raster = rough(512)
  const relief = reliefOf(raster)
  const { layout } = relief
  const pad = 1
  const limit = 0.004
  const ranges = rangesOf(relief, limit)
  const fine = layout.quads / 2 ** layout.refinement
  const across = layout.cells[0] / fine
  let edges = 0
  for (const [x, up, z] of [
    [2000, 2, 2100],
    [700, 150, 3300],
    [-900, 600, -200],
    [2048, 5000, 2048],
  ]) {
    const eye = { x, y: groundOf(raster).height(x + raster.origin[0], z + raster.origin[1]) + up, z }
    const nearest = clearance(relief, eye, pad)
    const patches = choosePatches(relief, ranges, eye, { clearance: nearest, pad, limit: 100_000 })
    assert.ok(patches && patches.length > 1)
    const cover = new Int32Array(across * across).fill(-1)
    patches.forEach((patch, k) => {
      const width = 2 ** (patch.level + layout.refinement)
      for (let j = 0; j < width; j++)
        for (let i = 0; i < width; i++) {
          const at = (patch.z * width + j) * across + patch.x * width + i
          assert.equal(cover[at], -1, 'Two patches overlap')
          cover[at] = k
        }
    })
    assert.ok(!cover.includes(-1), 'A hole')
    // Seen from an edge, the finer patch has finished its slide and the coarser one has not begun.
    const width = fine * layout.spacing
    const rangeAt = ({ ranges: r, level, x: px, z: pz }: Patch, at: number, along: number) => {
      const size = layout.quads * layout.spacing * 2 ** level
      const [f, g] = [at / size - px, along / size - pz]
      return (r[0] * (1 - f) + r[1] * f) * (1 - g) + (r[2] * (1 - f) + r[3] * f) * g
    }
    const check = (a: Patch, b: Patch, at: number, along: number) => {
      if (a.level === b.level) return
      assert.equal(Math.abs(a.level - b.level), 1, 'A skipped level')
      const [finer, coarser] = a.level < b.level ? [a, b] : [b, a]
      const distance = Math.max(Math.hypot(at - eye.x, along - eye.z), nearest)
      assert.ok(distance >= rangeAt(finer, at, along) * 0.9999, 'The finer patch still slides')
      if (coarser.level < layout.top)
        assert.ok(distance <= rangeAt(coarser, at, along) * (1 - slide), 'The coarser patch slides')
      edges++
    }
    for (let j = 0; j < across; j++)
      for (let i = 0; i < across; i++) {
        const own = patches[cover[j * across + i]]
        if (i + 1 < across) check(own, patches[cover[j * across + i + 1]], (i + 1) * width, j * width)
        if (j + 1 < across) check(own, patches[cover[(j + 1) * across + i]], i * width, (j + 1) * width)
      }
  }
  assert.ok(edges > 100, String(edges))
})
test('A measured part of a relief equals a whole new one', () => {
  let raster = rough(256)
  const relief = reliefOf(raster)
  for (const [x, y] of [
    [0, 0],
    [97, 40],
    [240, 250],
  ]) {
    const region = { x, y, width: 7, height: 5 }
    raster = editRaster(raster, region, (value) => value + 40)
    updateRelief(relief, raster, region)
  }
  assert.deepEqual(relief, reliefOf(raster))
})
test('Flat ground needs few patches, and a budget that is too small is told', () => {
  const flat = createRaster(gridFor(512))
  const relief = reliefOf(flat)
  const eye = { x: 2048, y: 20_000, z: 2048 }
  const options = { clearance: 20_000, pad: 0, limit: 100 }
  assert.equal(choosePatches(relief, rangesOf(relief, 0.002), eye, options)!.length, 1)
  assert.equal(
    choosePatches(
      relief,
      rangesOf(relief, 0.002),
      { ...eye, y: 1 },
      { ...options, clearance: 1, limit: 3 },
    ),
    null,
  )
  assert.equal(layoutOf(gridFor(100), { quads: 16, refinement: 2, closeDistance: 60 }), null)
})

// ---------------------------------------------------------------- queries

test('A ray hits the ground where small steps along it do', () => {
  const raster = rough(128)
  const ground = groundOf(raster)
  let hits = 0
  for (let n = 0; n < 400; n++) {
    const part = (step: number) => ((n + 1) * step) % 1
    const [x, z] = [(part(0.7548776) - 0.5) * 1000, (part(0.5698402) - 0.5) * 1000]
    const from = [x, ground.height(x, z) + 1 + 200 * part(0.3819661), z] as const
    const angle = part(0.618034) * 2 * Math.PI
    const rise = part(0.4142136) - 0.75
    const size = Math.hypot(1, rise)
    const way = [Math.cos(angle) / size, rise / size, Math.sin(angle) / size] as const
    const hit = ground.raycast(from, way, 3000)
    let wanted: number | null = null
    for (let t = 0; t < 1500; t += 0.25) {
      const [px, pz] = [from[0] + way[0] * t, from[2] + way[2] * t]
      if (Math.max(Math.abs(px), Math.abs(pz)) > 512) break
      if (from[1] + way[1] * t < ground.height(px, pz) - 0.02) {
        wanted = t
        break
      }
    }
    // A ray that only grazes the ground may go on.
    if (wanted === null) {
      assert.ok(!hit || hit.distance > 1499 || Math.max(...hit.position.map(Math.abs)) > 500)
      continue
    }
    hits++
    assert.ok(hit, `Ray ${n} missed`)
    assert.ok(hit.distance <= wanted && hit.distance > wanted - 3, `${hit.distance} of ${wanted}`)
    near(hit.position[1], ground.height(hit.position[0], hit.position[2]), 1e-3)
  }
  assert.ok(hits > 150, String(hits))
})

// ---------------------------------------------------------------- water, light and slopes

test('All water reaches the border, through lakes as well', () => {
  const heights = rough(128)
  const { receiver, order, surface } = drain(heights)
  const seen = new Uint8Array(order.length)
  for (const k of order) {
    assert.ok(receiver[k] === k || seen[receiver[k]], 'A sample comes before its receiver')
    assert.ok(surface[receiver[k]] <= surface[k], 'Water runs uphill')
    seen[k] = 1
  }
  assert.ok(seen.every(Boolean))
  const ground = heights.data.length * heights.spacing ** 2
  for (const area of [drainageArea(heights), spreadArea(heights)]) {
    const out = receiver.reduce((sum, to, k) => sum + (to === k ? area.data[k] : 0), 0)
    near(out / ground, 1, 1e-4, 'Share of the ground that drains')
  }
})
test('A bowl fills up to its rim', () => {
  const bowl = rasterizeField(fields.multiply(fields.distance(0, 0), 0.5), gridFor(32, 1))
  near(Math.max(...lakeDepth(bowl).data), 8, 1e-4)
  near(wetnessRaster(bowl).data[0], Math.log(1 / 0.35), 1)
})
test('Slopes, hollows and the sky of simple shapes are right', () => {
  const grid = gridFor(64, 2)
  const middle = 32 * 65 + 32
  const plane = rasterizeField(fields.multiply(fields.coordinate('x'), 0.5), grid)
  near(slopeRaster(plane).data[middle], 0.5, 1e-5)
  near(curvatureRaster(plane).data[middle], 0, 1e-5)
  const squared = fields.multiply(fields.coordinate('x'), fields.coordinate('x'))
  near(curvatureRaster(rasterizeField(squared, grid)).data[middle], 2, 1e-3)
  near(skyRaster(createRaster(grid)).data[middle], 1, 1e-6)
  // A cone with walls of 45 degrees leaves half of the light.
  const cone = rasterizeField(fields.distance(0, 0), grid)
  near(skyRaster(cone, { distance: 40 }).data[middle], 0.5, 0.01)
  const noise = rasterizeField(fields.noise({ size: 6 }), grid)
  const energy = (raster: Raster) => raster.data.reduce((sum, value) => sum + value * value, 0)
  assert.ok(energy(blurRaster(noise, 12)) < energy(noise) / 10)
})

// ---------------------------------------------------------------- erosion

test('Streams cut a rising block until both are in balance', () => {
  const grid = gridFor(48, 100)
  const start = rasterizeField(fields.add(10, fields.fbm({ size: 700, seed: 1 })), grid)
  const [uplift, erodibility] = [1e-3, 1e-5]
  const options = { uplift, erodibility, years: 2e4 }
  const made = streamErosion(start, { ...options, steps: 400 })
  const later = streamErosion(made, { ...options, steps: 1 })
  // In balance the slope along a stream is uplift / (erodibility * sqrt(area)).
  const { receiver, surface } = drain(made)
  const area = drainageArea(made)
  let [right, all, moved] = [0, 0, 0]
  receiver.forEach((to, k) => {
    moved = Math.max(moved, Math.abs(later.data[k] - made.data[k]))
    if (to === k || surface[k] > made.data[k]) return
    const straight = Math.abs(to - k) === 1 || Math.abs(to - k) === grid.columns
    const slope = (made.data[k] - made.data[to]) / (100 * (straight ? 1 : Math.SQRT2))
    all++
    if (Math.abs((slope * erodibility * Math.sqrt(area.data[k])) / uplift - 1) < 0.02) right++
  })
  assert.ok(right / all > 0.99, `${right} of ${all}`)
  assert.ok(moved < 0.5, `${moved} m`)
  // Slopes that slide keep their angle along the way that water took in the last step.
  const angle = 0.3
  const gentle = streamErosion(start, { ...options, angle, steps: 100 })
  drain(gentle).receiver.forEach((to, k) => {
    const [x, z] = [Math.abs((to % 49) - (k % 49)), Math.abs(Math.floor(to / 49) - Math.floor(k / 49))]
    const fall = gentle.data[k] - gentle.data[to]
    assert.ok(fall <= Math.tan(angle) * 100 * Math.hypot(x, z) * 1.05, `${fall}`)
  })
  // The border does not move, and no lakes are left.
  assert.equal(made.data[5], start.data[5])
  near(Math.max(...lakeDepth(made).data), 0, 0.01)
})
test('Slides stop at the angle of rest and keep the material', () => {
  const heights = rasterizeField(
    fields.multiply(fields.smooth(fields.distance(0, 0), 14, 10), 30),
    gridFor(64, 1),
  )
  const made = slideErosion(heights, { angle: 0.6, steps: 4000 })
  assert.ok(Math.max(...slopeRaster(heights).data) > 5)
  assert.ok(Math.max(...slopeRaster(made).data) < Math.tan(0.6) * 1.1)
  near(total(made) / total(heights), 1, 1e-5)
  const resting = rasterizeField(fields.multiply(fields.coordinate('x'), 0.3), gridFor(16, 1))
  assert.deepEqual(slideErosion(resting, { angle: 0.6, steps: 5 }).data, resting.data)
})
test('Water carries ground downhill and loses none of it', () => {
  // Rain falls inside of a rim, which keeps all water.
  const walls = fields.multiply(fields.smooth(fields.distance(0, 0), 50, 62), 60)
  const heights = rasterizeField(
    fields.add(walls, fields.multiply(fields.fbm({ size: 40, octaves: 4 }), 12)),
    gridFor(64, 2),
  )
  const rain = rasterizeField(
    fields.multiply(fields.smooth(fields.distance(0, 0), 45, 40), 0.01),
    gridFor(64, 2),
  )
  const options = { rain, evaporation: 0.05, capacity: 0.5, dissolving: 0.5, settling: 0.5 }
  const made = waterErosion(heights, { ...options, seconds: 0.05, steps: 300 })
  const [taken, laid] = made.deposit.data.reduce(
    ([a, b], value) => (value < 0 ? [a - value, b] : [a, b + value]),
    [0, 0],
  )
  assert.ok(taken > 50, `${taken}`)
  near(laid / taken, 1, 0.02, 'Laid down for each part taken')
  // Weight moves down.
  const weigh = (raster: Raster) => raster.data.reduce((sum, value) => sum + value * value, 0)
  assert.ok(weigh(made.heights) < weigh(heights))
  assert.ok(made.heights.data.every(Number.isFinite))
  assert.ok(Math.max(...made.water.data) > 0.1)
  const still = waterErosion(heights, { ...options, rain: 0, seconds: 0.05, steps: 10 })
  assert.deepEqual(still.heights.data, heights.data)
})
test('Erosion takes rasters for its parameters and refuses wrong ones', () => {
  const heights = rough(32)
  const none = createRaster(heights)
  const made = streamErosion(heights, { uplift: none, erodibility: none, years: 1e4, steps: 3 })
  assert.deepEqual(made.data, heights.data)
  const other = resampleRaster(none, gridFor(16, 16))
  fault(() => streamErosion(heights, { uplift: other, erodibility: 1e-5, years: 1, steps: 1 }), 'raster')
  fault(() => slideErosion(heights, { angle: 0.6, steps: -1 }), 'erosion')
})

const stepRamp = (n: number) =>
  createRaster(
    { columns: n, rows: n, origin: [0, 0], spacing: 1 },
    Float32Array.from({ length: n * n }, (_, i) => (i % n < 2 ? 0 : 0.4)),
  )
const rampHeight = (x: number) => Math.max(0, Math.min(0.4, (x - 1) * 0.4))

test('Linear grounding agrees with the ramp on both sides of the shoreline and keeps cubic as default', () => {
  const raster = stepRamp(4)
  const ground = groundOf(raster, { filter: 'linear' })
  for (const x of [-0.1, 0, 1, 1.2, 1.225, 1.25, 1.5, 1.75, 2, 3.1]) {
    near(ground.height(x, 1.5), rampHeight(x), 1e-6)
    near(sampleRaster(raster, x, 1.5, { filter: 'linear' }), rampHeight(x), 1e-6)
  }
  near(groundOf(raster).height(1.25, 1.5), 0.08125, 1e-6)
  near(groundOf(raster).height(1.75, 1.5), 0.31875, 1e-6)
  near(ground.raycast([1.25, 1, 1.5], [0, -1, 0])!.position[1], 0.1, 1e-3)
})

test('The height field, terrain and its shadow use the requested height interpolant', () => {
  for (const filter of [undefined, 'linear', 'cubic'] as const) {
    const ground = terrain({ size: [9, 9], quads: 8, refinement: 3, filter })
    const implementations = [...ground.features, ...terrainShadows({ cascades: 1 }).features].flatMap(
      (f) => f.implementations,
    )
    const modules = implementations.flatMap((i) => i.modules ?? [])
    const passes = implementations.flatMap((i) => i.passes ?? [])
    for (const id of ['field.terrain.height', 'terrain.shape']) {
      const code = modules.find((m) => m.id === id)!.code
      assert.ok(code.includes('raster_terrain_heights_' + (filter ?? 'cubic') + '('), id)
    }
    for (const id of ['terrain.draw', 'terrain.shadow0.draw']) {
      const pass = passes.find((p) => p.id === id)!
      assert.ok('program' in pass && pass.program.uses?.includes('terrain.shape'))
      assert.ok(pass.program.code.includes('terrain_vertex('))
    }
  }
})

test('The indexed triangles on the Z-invariant ramp stay within 1 mm at every contact across LOD changes', () => {
  const raster = stepRamp(9)
  const options = { quads: 8, refinement: 3, closeDistance: 0 }
  const layout = layoutOf(raster, options)!
  const relief = createRelief(layout)
  updateRelief(relief, raster, whole(raster))
  const ranges = rangesOf(relief, 0.004)
  const indices = terrainIndices(layout.quads)
  const levels = new Set<number>()
  const transitions = new Set<number>()
  const contacts = [1.2, 1.225, 1.25, 1.5, 1.75].flatMap((x) => [
    [x, 1.5],
    [x + 0.6, 2.3],
    [x + 1.6, 0.3],
    [x + 2.2, 1.1],
  ])
  // A single base patch has constant range at each refinement. Probe on both
  // sides of every change and within the slide before it.
  for (const divisor of [4, 2, 1])
    for (const fraction of [0.5, 0.9, 0.999, 1.001]) {
      const eye = { x: 1.25, y: 0.4 + (layout.close * fraction) / divisor, z: 1.5 }
      const nearest = clearance(relief, eye, 0)
      const patches = choosePatches(relief, ranges, eye, { clearance: nearest, pad: 0, limit: 64 })!
      const hits = new Set<number>()
      for (const patch of patches) {
        const { level } = patch
        const spacing = 2 ** level
        const point = (i: number, j: number) => {
          const x = (patch.x * 8 + i) * spacing,
            z = (patch.z * 8 + j) * spacing
          return { x, z, y: sampleRaster(raster, x, z, { filter: 'linear' }) }
        }
        const vertices = Array.from({ length: 81 }, (_, index) => {
          const i = index % 9,
            j = Math.floor(index / 9)
          const p = point(i, j),
            q = point(i & ~1, j & ~1)
          const distance = Math.max(nearest, Math.hypot(p.x - eye.x, p.z - eye.z))
          const t =
            level === layout.top
              ? 0
              : Math.min(1, Math.max(0, (distance / patch.ranges[0] - (1 - slide)) / (slide - 0.01)))
          return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t, t }
        })
        for (let i = 0; i < indices.length; i += 3) {
          const a = vertices[indices[i]],
            b = vertices[indices[i + 1]],
            c = vertices[indices[i + 2]]
          const det = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)
          if (Math.abs(det) < 1e-12) continue
          for (const [id, [x, z]] of contacts.entries()) {
            const u = ((x - a.x) * (c.z - a.z) - (z - a.z) * (c.x - a.x)) / det
            const v = ((z - a.z) * (b.x - a.x) - (x - a.x) * (b.z - a.z)) / det
            if (Math.min(u, v, 1 - u - v) < -1e-9) continue
            const y = (1 - u - v) * a.y + u * b.y + v * c.y
            near(y, rampHeight(x), 0.001, 'level ' + level + ' at ' + x + ',' + z)
            hits.add(id)
            levels.add(level)
            if ([a, b, c].some((p) => p.t > 0 && p.t < 1)) transitions.add(level)
          }
        }
      }
      assert.equal(hits.size, contacts.length)
    }
  assert.deepEqual(levels, new Set([-3, -2, -1, 0]))
  assert.deepEqual(transitions, new Set([-3, -2, -1]))
})
