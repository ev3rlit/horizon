import type { TerrainMesh } from './adaptive.js'
import type { World } from './world.js'
import { type ElevationGrid, readElevation } from './elevation.js'
import { vertexShelter } from './shelter.js'
import { clamp } from './time.js'

// Both grids have the same azimuthal equidistant projection and origin.
// Only the inner square is editable and supports surface queries.
const inner = 16000
export const surroundRadius = 40000
type Vertex = { id: number; along: number }
type Edge = Vertex[]
const sides = () => Array.from({ length: 4 }, (): Edge => [])

// Clockwise from the northwest corner viewed on the map. Each corner is
// an endpoint of two edges, but both edges name the same vertex.
function boundary(positions: Float32Array) {
  const edges = sides()
  const edge = (side: number, id: number, t: number) => edges[side].push({ id, along: t / inner })
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i],
      z = positions[i + 2]
    if (z === -inner) edge(0, i / 3, x)
    if (x === inner) edge(1, i / 3, z)
    if (z === inner) edge(2, i / 3, -x)
    if (x === -inner) edge(3, i / 3, -z)
  }
  for (const row of edges) {
    row.sort((a, b) => a.along - b.along)
    if (row[0]?.along !== -1 || row.at(-1)?.along !== 1) throw new Error('지형 모서리가 없습니다.')
  }
  return edges
}

// Merge two ordered lists by the angular midpoint of the next edge.
// Each step consumes exactly one edge and leaves a cross-ring edge for
// the following triangle. No skirts, boundary subdivision or T-junctions.
function connect(a: Edge, b: Edge, faces: number[]) {
  let i = 0,
    j = 0
  while (i + 1 < a.length || j + 1 < b.length) {
    if (
      j + 1 === b.length ||
      (i + 1 < a.length && a[i].along + a[i + 1].along <= b[j].along + b[j + 1].along)
    ) {
      faces.push(a[i].id, a[i + 1].id, b[j].id)
      i++
    } else {
      faces.push(a[i].id, b[j + 1].id, b[j].id)
      j++
    }
  }
}

function join<T extends Float32Array | Uint32Array>(a: T, b: T, combined: T) {
  combined.set(a)
  combined.set(b, a.length)
  return combined
}

// The main mesh and the extended drawing surface share their backing
// buffers. RTIN leaf offsets and fixed-grid row lengths stay unchanged.
export function withSurround(
  world: World,
  terrain: TerrainMesh,
  grid: ElevationGrid | undefined,
): TerrainMesh {
  const site = world.terrain.elevation
  if (!site || !grid || grid.id !== site.id + '-surround')
    throw new Error('월드와 일치하는 원경 표고 자료가 필요합니다.')
  const { datum, grade } = site
  const scale = world.terrain.relief / 1600
  const conversion = inner / surroundRadius
  const vertices: number[] = [],
    faces: number[] = []
  const base = terrain.positions.length / 3
  let previous = boundary(terrain.positions)
  let last = inner
  // 64 square rings. Approximately isotropic cell spacing rises from
  // 136 m at the join to 795 m at the outer edge of the 80 km survey.
  for (let layer = 1; layer <= 64; layer++) {
    const radius = layer === 64 ? surroundRadius : inner + 4800 * Math.expm1((Math.log(6) * layer) / 64)
    const count = Math.ceil((2 * radius) / (radius - last))
    const ring = sides()
    for (let side = 0; side < 4; side++) {
      for (let k = 0; k < count; k++) {
        const along = (2 * k) / count - 1
        const t = radius * along
        const x = side === 0 ? t : side === 1 ? radius : side === 2 ? -t : -radius
        const z = side === 0 ? -radius : side === 1 ? t : side === 2 ? radius : -t
        // The editable patch flattens river beds with a local grade.
        // Freeze its offset at the edge instead of extrapolating a tilt
        // right across a neighbouring catchment.
        const slope = (clamp(x, -inner, inner) * grade[0] + clamp(z, -inner, inner) * grade[1]) * 0.001
        const height = readElevation(grid, x * conversion, z * conversion)
        const y = (height - datum - slope) * scale
        ring[side].push({ along, id: base + vertices.length / 3 })
        vertices.push(x, y, z)
      }
    }
    for (let side = 0; side < 4; side++) {
      ring[side].push({ along: 1, id: ring[(side + 1) % 4][0].id })
      connect(previous[side], ring[side], faces)
    }
    previous = ring
    last = radius
  }
  const extra = new Float32Array(vertices)
  const positions = join(
    terrain.positions,
    extra,
    new Float32Array(terrain.positions.length + extra.length),
  )
  const indices = join(
    terrain.indices,
    new Uint32Array(faces),
    new Uint32Array(terrain.indices.length + faces.length),
  )
  const shelter = terrain.shelter
    ? join(
        terrain.shelter,
        vertexShelter(grid, extra, 2 * surroundRadius),
        new Float32Array(positions.length / 3),
      )
    : undefined
  const runoff = terrain.runoff ? new Float32Array(positions.length / 3) : undefined
  if (runoff && terrain.runoff) runoff.set(terrain.runoff)
  const windShadow = terrain.windShadow ? new Float32Array(positions.length / 3) : undefined
  if (windShadow && terrain.windShadow) windShadow.set(terrain.windShadow)
  return {
    ...terrain,
    positions: positions.subarray(0, terrain.positions.length),
    indices: indices.subarray(0, terrain.indices.length),
    ...(shelter ? { shelter: shelter.subarray(0, base) } : {}),
    ...(runoff ? { runoff: runoff.subarray(0, base) } : {}),
    ...(windShadow ? { windShadow: windShadow.subarray(0, base) } : {}),
    surround: { positions, indices, shelter, runoff, windShadow },
  }
}
