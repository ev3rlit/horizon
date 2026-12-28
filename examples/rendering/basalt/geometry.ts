import { farSurface } from '@everlight/rendering/features'
import { directory, resident } from './residency'
import { coast, type Island, type Pose } from './island'

function grid(columns: number, rows: number, first = 0) {
  const data = new Uint32Array(columns * rows * 6)
  let k = 0
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < columns; i++) {
      const a = first + j * (columns + 1) + i,
        b = a + columns + 1
      data[k++] = a
      data[k++] = a + 1
      data[k++] = b
      data[k++] = b
      data[k++] = a + 1
      data[k++] = b + 1
    }
  return data
}
// One indexed template per material, with a seam at the back of each basalt joint.
function ribbons(count: number, steps: number) {
  const indices = new Uint32Array(steps * count * 6)
  for (let i = 0; i < count; i++) indices.set(grid(1, steps, i * 2 * (steps + 1)), i * steps * 6)
  return indices
}
export const layers = ['stones', 'leaves', 'silk', 'sheaves'] as const
export const indices = {
  stones: grid(7, 4),
  leaves: ribbons(coast.blades, 5),
  silk: ribbons(coast.shoots, 9),
  sheaves: grid(1, 2),
  slope: grid(512, 512),
}
export type Layer = (typeof layers)[number]

// Two successive coastal shelves, a crater and a broken chain of sea stacks.
// Every vertex is a world point. Changing altitude exposes the summits.
export function archipelago() {
  const vertices: number[] = [],
    mesh: number[] = []
  const tau = 2 * Math.PI
  // Survey the rim at a finer pitch than the back slopes. Keeping the angular
  // noise constant down a wall gives each lava joint a continuous silhouette.
  function rings(columns: number, rows: number, surface: (i: number, j: number) => void, tip = 0) {
    // Weld the seam and emit a fan around the tip. No zero-area faces enter
    // the shore rasterizer that projects these same triangles into the sea.
    let previous = 0
    for (let j = 0; j <= rows; j++) {
      const start = vertices.length / 4
      for (let i = 0; i < (j === tip ? 1 : columns); i++) surface(i, j)
      if (j > 0)
        for (let i = 0; i < columns; i++) {
          const next = (i + 1) % columns
          if (j - 1 !== tip) mesh.push(previous + i, previous + next, j === tip ? start : start + i)
          if (j !== tip) mesh.push(start + i, j - 1 === tip ? previous : previous + next, start + next)
        }
      previous = start
    }
  }
  const ranges = [
    [-445, 1550, 988, 800, 401, 0.54],
    [-1122, 1320, 593, 566, 234, 0.66],
    [114, 1760, 734, 515, 161, 0.83],
    [1152, 1600, 920, 570, 251, 0.8],
    [-600, -520, 410, 265, 117, 1.2],
    [570, -429, 380, 315, 102, 1.2],
  ]
  ranges.forEach(([cx, cz, rx, rz, height, power], id) => {
    rings(224, 48, (i, j) => {
      const a = (i / 224) * tau,
        r = j / 48
      const corrugation = 0.095 * Math.sin(a * 7 + id) + 0.046 * Math.cos(a * 17 + id * 0.7)
      const s = r * (1 + corrugation + 0.102 * Math.cos(a * 3))
      const x = cx + Math.cos(a) * rx * s,
        z = cz + Math.sin(a) * rz * s
      const lip = id === 0 ? Math.max(0.108, r) + 0.075 * Math.exp(-((r / 0.07) ** 2)) : r
      const drainage = 0.044 * Math.sin(36 * a + 5 * r) + 0.028 * Math.sin(68 * a - 11 * r)
      const flank =
        (1 - lip ** power) *
        (1 + (0.068 * Math.sin(a * 6 + id) + 0.24 * corrugation + drainage) * Math.min(1, r * 10))
      const crags =
        (farSurface.white(i, j, id + 71) - 0.5) * 0.027 + 0.026 * Math.sin(x * 0.086 + z * 0.073)
      vertices.push(x, height * (flank + crags * Math.min(1, r * 12, (1 - r) * 4)) - 3, z, power)
    })
  })

  // Erosion tears off sections of a flow. Detached prisms and their aprons
  // intersect the sea plane independently, so foam can wrap around each one.
  function prism(x: number, z: number, size: number, height: number, key: number) {
    const tilt = (farSurface.white(key, 4, 89) - 0.48) * 0.38
    const spin = farSurface.white(key, 5, 89) * tau
    rings(
      6,
      3,
      (i, j) => {
        const angle = spin + ((i + 0.16 * farSurface.white(key, i, 64)) * tau) / 6
        const radius =
          size *
          (j === 3 ? 0 : j === 2 ? 0.67 : j === 1 ? 1 : 1.24) *
          (0.76 + 0.41 * farSurface.white(key, i, 17))
        const h =
          j === 0
            ? -2
            : j === 1
              ? height * (0.28 + 0.33 * farSurface.white(key, i, 33))
              : j === 2
                ? height * (0.73 + 0.3 * farSurface.white(key, i, 76))
                : height
        vertices.push(x + Math.cos(angle) * radius + tilt * h, h, z + Math.sin(angle) * radius * 0.79, 6)
      },
      3,
    )
  }
  // The headlands have turf caps, a steep scarp and an uneven shelf. Narrower
  // sea stacks have lost the cap and weather to a slanted, splintered crown.
  const capes = [
    [-224, 330, 193, 120, 49],
    [-133, 240, 102, 63, 27],
    [-74, 187, 35, 27, 10],
    [233, 332, 79, 52, 18],
    [201, 248, 77, 50, 37],
    [247, 113, 90, 71, 50],
    [70, 180, 12, 12, 25],
    [58, 169, 6.7, 6, 11],
    [82, 186, 8.7, 10, 7],
  ]
  capes.forEach(([cx, cz, rx, rz, height], id) => {
    const apron: Array<Parameters<typeof prism>> = []
    const spire = rx < 15
    const columns = Math.min(340, Math.max(64, Math.round(rx * 3.6)))
    const rim = 14,
      last = 23
    rings(columns, last, (i, j) => {
      const key = id * 700 + i,
        a = (i * tau) / columns
      const cos = Math.cos(a),
        sin = Math.sin(a)
      const w = (seed: number) => farSurface.white(key, 71, seed)
      const fold =
        0.14 * Math.sin(3 * a + id) + 0.089 * Math.sin(5 * a - id) + 0.052 * Math.cos(13 * a + id)
      const tooth = 0.033 * Math.sin(24 * a + id) + (w(12) - 0.5) * 0.072
      const cap = Math.min(j / rim, 1),
        wall = Math.max(0, (j - rim) / (last - rim))
      const debris = Math.max(0, (wall - 0.71) / 0.29)
      const foot = spire ? 0.51 : 0.74 + 0.1 * Math.cos(4 * a + id)
      const radius =
        cap *
        (foot + (1 - foot) * (0.49 * wall + 0.51 * debris)) *
        (1 + fold + tooth * cap ** 5 + 0.007 * (farSurface.white(key, j, 58) - 0.5))
      const x = rx * radius * cos,
        z = rz * radius * sin
      const roll = Math.sin(0.094 * x + id) * Math.cos(0.076 * z) + 0.6 * Math.sin(0.19 * z + 0.03 * x)
      const gully = 0.15 * Math.sin(3 * a + id) + 0.073 * Math.cos(7 * a - id * 2.1)
      const crown = spire
        ? 1 - cap * (0.32 + 0.16 * cos + 0.13 * sin) + (0.23 * fold + 0.22 * (w(4) - 0.5)) * cap
        : 1 +
          0.067 * roll -
          cap ** 2 * (0.46 - 0.13 * cos + 0.08 * sin + gully) +
          0.37 * tooth * cap ** 7
      const h =
        height * Math.max(0.12, crown) * (1 - wall) +
        (0.5 - farSurface.white(key, j, 64)) * cap ** 5 * 1.35 -
        2.8 * wall
      // Keep the turf boundary independent of individual triangle normals.
      // Ranges use w <= 1.2, scarps 4..5 with interpolated soil, bare stacks 6.
      const soil = Math.max(0, Math.min(1, (1.03 - cap - wall - 0.41 * gully) * 4.25))
      vertices.push(cx + x - (spire ? 0.15 * h : 0.13 * z), h, cz + z, spire ? 6 : 4 + soil)
      if (j !== last || w(31) < 0.39) return
      const scale = spire ? 0.73 : 1
      const scatter = 0.88 + 0.3 * w(1) ** 3
      const px = cx + (x - (spire ? 0 : 0.13 * z)) * scatter,
        pz = cz + z * scatter
      const size = scale * (0.73 + 3.6 * w(7) ** 2)
      const top = Math.min(height * 0.54, (size * (0.56 + 1.55 * w(8))) / scatter ** 5)
      apron.push([px, pz, size, top, key])
    })
    for (const rock of apron) prism(...rock)
  })
  return { vertices: new Float32Array(vertices), mesh: new Uint32Array(mesh) }
}

// Frustum guard covers the whole square, a tall spire, and the maximum
// wind displacement. Quantising the query does not move any source root.
export function selection(land: Island) {
  const roots = directory(land.chunks.map((chunk) => chunk.roots))
  const stones = resident(directory(land.chunks.map((chunk) => chunk.rocks)))
  const leaves = resident(roots),
    silk = resident(roots),
    sheaves = resident(roots)
  function collect() {
    return { stones: stones.pack(), leaves: leaves.pack(), silk: silk.pack(), sheaves: sheaves.pack() }
  }
  let data = collect()
  let key = ''
  function update(p: Pose) {
    const x = Math.round(p.x),
      z = Math.round(p.z),
      yaw = Math.round(p.yaw * 25) / 25,
      overhead = Math.abs(p.pitch) > 0.45
    const next = [x, z, yaw, overhead].join()
    if (key === next) return data
    key = next
    const dx = Math.sin(yaw),
      dz = Math.cos(yaw)
    for (let i = 0; i < land.chunks.length; i++) {
      const chunk = land.chunks[i]
      const a = chunk.x - x,
        b = chunk.z - z
      const range = Math.hypot(a, b)
      if (!overhead && a * dx + b * dz < range * 0.58 - 16) continue
      // Subpixel gravel contributes through the ground scan and sun envelope.
      stones.include(i, range < 42 ? 0 : 0.0019 * range)
      if (range < 19) leaves.include(i)
      if (range < 37) silk.include(i)
      if (range > 1) sheaves.include(i)
    }
    data = collect()
    return data
  }
  return {
    update,
    read: (id: Layer) => data[id],
    count: () => layers.reduce((n, id) => n + data[id].length / 8, 0),
  }
}
