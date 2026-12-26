import type { FieldLike, FieldSources } from '../field'
import { evaluateField } from '../field'
import { nowhere } from './slots'
import type { WaveField } from './waves'

const fraction = (value: number) => value - Math.floor(value)
/** Offset and share of one of the two copies in which flowing water carries its waves. The module
 * `water.current` does the same. */
export function currentPhase(flow: readonly number[], seconds: number, period: number, which: 0 | 1) {
  const turns = seconds / period + 0.5 * which
  const part = fraction(turns)
  const jump = [0.7548777, 0.5698403].map(
    (step) => fraction(step * (Math.floor(turns) + 0.31 * which)) * 512,
  )
  const back = (part - 0.5) * period
  return {
    offset: [jump[0] - flow[0] * back, jump[1] - flow[1] * back] as const,
    weight: 1 - Math.abs(2 * part - 1),
  }
}

export type WaterQuery = Readonly<{
  /** Moves the water to a time of the view, s. */
  update(seconds: number): void
  /** Height of the surface over a place, m in the world, or null where there is no water. */
  height(x: number, z: number): number | null
  /** Unit normal of the surface, from its height at places `step` metres away. */
  normal(x: number, z: number, step?: number): readonly [number, number, number]
  /** Velocity of the current, m/s along x and z. */
  flow(x: number, z: number): readonly [number, number]
}>

/** Asks the water of a picture from game logic, for buoyancy and splashes: the same waves, levels
 * and currents as the shaders have. Fields that are left out have the values of their slots. */
export function waterQuery(
  options: Readonly<{
    waves: WaveField
    level: FieldLike
    ground?: FieldLike
    inside?: FieldLike
    flow?: FieldLike
    agitation?: FieldLike
    /** The `period` of `waterMesh`, s. */
    period?: number
    /** What the fields read. */
    sources?: FieldSources
  }>,
): WaterQuery {
  const { waves, sources, period = 1.6 } = options
  const read = (field: FieldLike | undefined, plain: number) => {
    if (field === undefined) return () => plain
    const at = evaluateField(field, sources)
    return (x: number, z: number) => at(x, 0, z) as number
  }
  const level = read(options.level, nowhere)
  const ground = read(options.ground, -1e9)
  const inside = read(options.inside, 1)
  const agitation = read(options.agitation, 1)
  const current = options.flow === undefined ? null : evaluateField(options.flow, sources)
  const flow = (x: number, z: number) =>
    (current ? current(x, 0, z) : [0, 0]) as readonly [number, number]
  let time = 0
  const moved = (x: number, z: number) => {
    const [strength, depth] = [agitation(x, z), level(x, z) - ground(x, z)]
    const velocity = flow(x, z)
    if (velocity[0] ** 2 + velocity[1] ** 2 <= 1e-6) return waves.displacement(x, z, strength, depth)
    const phases = ([0, 1] as const).map((which) => currentPhase(velocity, time, period, which))
    const unison = 1 / Math.hypot(phases[0].weight, phases[1].weight)
    const ways = phases.map(({ offset }) =>
      waves.displacement(x + offset[0], z + offset[1], strength, depth),
    )
    return [0, 1, 2].map(
      (axis) => (ways[0][axis] * phases[0].weight + ways[1][axis] * phases[1].weight) * unison,
    )
  }
  const height = (x: number, z: number) => {
    if (inside(x, z) < 0.5 || level(x, z) <= nowhere) return null
    // The water that is here now rests somewhere else.
    let [qx, qz] = [x, z]
    for (let i = 0; i < 6; i++) {
      const way = moved(qx, qz)
      qx = x - way[0]
      qz = z - way[2]
    }
    return level(qx, qz) + moved(qx, qz)[1]
  }
  return {
    update(seconds) {
      time = seconds
      waves.advance(seconds)
    },
    height,
    normal(x, z, step = 0.25) {
      const here = height(x, z)
      const rise = ([dx, dz]: readonly [number, number]) => {
        const [a, b] = [height(x + dx, z + dz) ?? here, height(x - dx, z - dz) ?? here]
        return a === null || b === null ? 0 : (a - b) / (2 * step)
      }
      const [sx, sz] = [rise([step, 0]), rise([0, step])]
      const size = Math.hypot(sx, 1, sz)
      return [-sx / size, 1 / size, -sz / size]
    },
    flow,
  }
}
