import { DeformationField, type MaterialName } from '../../../packages/terrain-deformation/src/index'
import { ref } from '../../../packages/engine/src/composition/dsl'
import { compileGame } from '../../../packages/engine/src/composition/game-compiler'
import { meridian } from '../../../works/meridian'

// A point under the platform and another on the walkway can share XZ.
// Navigation and contact classification must agree on which layer is rigid.
export function metalFloorAt(x: number, z: number, feet = Infinity) {
  const deckX = 128 - x
  const step = deckX >= 25.5 && deckX <= 28.5 && z >= 45 && z < 85
  const bridge = deckX >= 33 && deckX <= 41 && z >= 90.5 && z <= 93.5
  const platform = deckX >= 21 && deckX <= 36 && z >= 85 && z <= 101
  if (!step && !bridge && !platform) return undefined
  const elevation = step ? ((1 + Math.floor((z - 45) * 3)) * 22) / 120 : 22
  if (elevation - feet < (step ? 2.27 : 3.1)) return elevation
}

// The navigation height distinguishes the upper deck from the ground below.
// Keep that decision in the host and apply the same signed offset to the
// walk target, the explorer's shadow and the rendered salt/deposit vertices.
export function walkingSurface(material: MaterialName, play?: (metal: boolean, tone: number) => void) {
  const field = new DeformationField({ material, cellSize: 1 / 96 })
  const simulation = compileGame(meridian(material)).create({ seed: 13761 })
  const contactTime = simulation.reader(ref('Explorer', 'contactTime'))
  const pace = simulation.reader(ref('Explorer', 'running'))
  return {
    field,
    simulation,
    azimuth: simulation.reader(ref('Sun', 'azimuth')),
    elevation: simulation.reader(ref('Sun', 'elevation')),
    advanceTo(t: number) {
      field.advance(Math.max(0, t - field.time))
      simulation.advanceTo(t)
    },
    height(x: number, z: number, base: number) {
      return base === metalFloorAt(x, z) ? base : base + field.displacementAt(x, z)
    },
    step(x: number, z: number, base: number, yaw: number, foot: number, running: boolean) {
      simulation.advanceTo(field.time)
      if (pace() !== Number(running)) simulation.send('pace', Number(running))
      const effects = simulation.send('step', Number(base !== metalFloorAt(x, z)))
      for (const { name, value } of effects)
        if (name === 'metal' || name === 'grains') play?.(name === 'metal', value)
      const force = effects.find((effect) => effect.name === 'imprint')?.value
      if (!force) return false
      const lateral = foot % 2 ? 0.11 : -0.11
      return field.apply({
        brush: 'boot',
        foot: foot % 2 ? 'right' : 'left',
        x: x + Math.cos(yaw) * lateral,
        z: z - Math.sin(yaw) * lateral,
        width: 0.136,
        length: 0.306,
        yaw,
        normalForce: force,
        duration: contactTime(),
      })
    },
  }
}

// A separable grid avoids T junctions where near and far spacing meet.
// Each row/column is locked to the world lattice of its own octave in WGSL.
// Grains in the near field stay fixed during a walk and only the strips at
// octave boundaries change shape. The last ring joins the plain at zero.
export function groundGrid(vertices: number[], indices: number[]) {
  const band = 24,
    radius = band * 8 + 1
  const start = vertices.length / 7
  function coordinate(i: number) {
    const n = Math.abs(i)
    if (n === radius) return [30000 * Math.sign(i), 1]
    const power = Math.floor(Math.max(0, n - 1) / band)
    const step = Math.pow(2, power) / 32
    const pos = (band * (step - 1 / 32) + (n - band * power) * step) * Math.sign(i)
    return [pos, step]
  }
  const axis = Array.from({ length: radius * 2 + 1 }, (_, j) => coordinate(j - radius))
  const stride = axis.length
  for (let row = 0; row < stride; row++) {
    const [z, dz] = axis[row]
    for (let col = 0; col < stride; col++) {
      const [x, dx] = axis[col]
      // Log2 spacings are packed together in the otherwise unused height.
      const code = Math.round(Math.log2(dx * 32)) + 16 * Math.round(Math.log2(dz * 32))
      vertices.push(x, code, z, 0, 1, 0, 0)
    }
  }
  const tiles: GroundTile[] = []
  const edges = Array.from({ length: 17 }, (_, i) =>
    i === 0 ? 0 : i === 16 ? stride - 1 : i * band + 1,
  )
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      const first = indices.length
      const x0 = edges[x],
        x1 = edges[x + 1],
        z0 = edges[z],
        z1 = edges[z + 1]
      for (let row = z0 + 1; row <= z1; row++) {
        for (let col = x0 + 1; col <= x1; col++) {
          const i = start + row * stride + col
          indices.push(i - stride - 1, i - stride, i, i - stride - 1, i, i - 1)
        }
      }
      const bounds = (a: number, b: number) => {
        const low = axis[a][0],
          high = axis[b][0]
        const snap = 0.5 * Math.max(axis[a][1], axis[b][1], axis[a + 1][1], axis[b - 1][1])
        return [(low + high) / 2, (high - low) / 2 + snap + 0.01]
      }
      const [cx, rx] = bounds(x0, x1),
        [cz, rz] = bounds(z0, z1)
      tiles.push({ cx, cz, rx, rz, first, count: indices.length - first })
    }
  }
  return tiles
}
export type GroundTile = { cx: number; cz: number; rx: number; rz: number; first: number; count: number }

// Ground offsets are relative to the viewer in XZ and to the datum in Y.
// Test the four inward-facing half spaces, merging visible index ranges.
export function submitGround(
  tiles: GroundTile[],
  camera: Float32Array,
  draw: (first: number, count: number) => void,
) {
  const planes = [4, -4, 8, -8].map((side) => {
    const axis = Math.abs(side),
      sign = Math.sign(side),
      tan = camera[axis + 3]
    const x = tan * camera[12] + sign * camera[axis]
    const y = tan * camera[13] + sign * camera[axis + 1]
    const z = tan * camera[14] + sign * camera[axis + 2]
    return [x, z, Math.abs(x), Math.abs(z), 0.82 * Math.abs(y) - camera[1] * y]
  })
  let first = 0,
    count = 0,
    total = 0
  for (const tile of tiles) {
    let visible = true
    for (const plane of planes) {
      if (
        tile.cx * plane[0] + tile.cz * plane[1] + tile.rx * plane[2] + tile.rz * plane[3] + plane[4] <
        0
      ) {
        visible = false
        break
      }
    }
    if (visible) {
      if (!count) first = tile.first
      count += tile.count
      total += tile.count
    } else if (count) {
      draw(first, count)
      count = 0
    }
  }
  if (count) draw(first, count)
  return total / 3
}
