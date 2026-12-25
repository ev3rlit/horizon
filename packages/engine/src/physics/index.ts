/**
 * Move a round character around walls and posts on a plane, sliding or stopping on contact.
 * @module
 */
import { z } from 'zod'
import { expandParts, type EditStep } from '../composition/overrides.js'
import { checkTree, freeze, walkData } from '../declarations.js'
import { canonical } from '../interval.js'
import { checkSpace, point, pointSchema, type Point } from '../field/scalar.js'
import type { Space } from '../space.js'
import { attempt, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { measureResult, type Measure, type Quantity } from '../units/index.js'
import { checkUnit } from '../units/range.js'
import { collisionIndex, project, type Collider, type Normal, type XY } from './geometry.js'
import {
  controllerSchema,
  obstacleForms,
  type Controller,
  type ObstaclePart,
  type Obstacle,
} from './schema.js'

export * from './schema.js'
export { point, space, type Point, type Space } from '../field/scalar.js'
export type { Normal } from './geometry.js'

export type Contact<S extends Space = Space> = Readonly<{
  id: string
  source: SourcePath
  normal: Normal
  point: Point<S>
}>
export type Collision<S extends Space = Space> = Readonly<{
  fraction: number
  position: Point<S>
  contacts: readonly Contact<S>[]
}>
export type Leg<S extends Space = Space> = Readonly<{
  from: Point<S>
  to: Point<S>
  distance: number
  hit?: Collision<S>
}>
export type Movement<S extends Space = Space> = Readonly<{
  position: Point<S>
  distance: number
  state: 'arrived' | 'slid' | 'blocked' | 'limit'
  legs: readonly Leg<S>[]
}>
export type ControllerPlan<S extends Space = Space> = Readonly<{
  ir: Controller<S>
  steps: readonly EditStep[]
  radius: Quantity<S['unit']>
  obstacles: readonly Collider[]
  open(at: Point<S>): Result<boolean>
  cast(from: Point<S>, to: Point<S>): Result<Collision<S> | null>
  move(from: Point<S>, to: Point<S>): Result<Movement<S>>
}>

export function inspectController<S extends Space>({ ir, radius, obstacles, steps }: ControllerPlan<S>) {
  return freeze({ id: ir.id, space: ir.space, radius, response: ir.response, obstacles, steps })
}

export const moveQuerySchema = z.strictObject({ from: pointSchema, to: pointSchema })
const extent = 1e12
function radiusAt(m: Measure, space: Space, path: SourcePath) {
  const r = measureResult(m)
  if (!r.ok) throw new EngineFault({ ...r.error, path: [...path, ...r.error.path] })
  checkUnit(r.value.unit, space.unit, m.kind === 'quantity' ? [...path, 'unit'] : path)
  if (!(r.value.value > 0 && r.value.value <= extent))
    throw new EngineFault(issue('controller.radius', { phase: 'compile', path }))
  if (r.value.value <= 64 * Number.MIN_VALUE)
    throw new EngineFault(issue('controller.precision', { phase: 'compile', path }))
  return r.value as Quantity<Space['unit']>
}

function checkPoint(p: Point, space: Space, r: number, path: SourcePath, phase: 'compile' | 'runtime') {
  checkSpace(p.space, space, [...path, 'space'], phase)
  for (const key of ['x', 'z'] as const) {
    const a = Math.abs(p[key])
    // A collision boundary must be distinguishable from its centre.
    const code =
      a > extent
        ? 'controller.extent'
        : 64 * Number.EPSILON * a >= r
          ? 'controller.precision'
          : undefined
    if (code) throw new EngineFault(issue(code, { phase, path: [...path, key], context: { radius: r } }))
  }
}

function collider(item: Obstacle, source: SourcePath, space: Space, r: number): Collider {
  const { kind, id } = item
  if (item.kind === 'post') {
    const radius = radiusAt(item.radius, space, [...source, 'radius']).value
    checkPoint(item.center, space, r, [...source, 'center'], 'compile')
    const { x, z } = item.center
    return { kind: 'post', id, source, center: { x, z }, radius }
  }
  const { min, max } = item
  checkPoint(min, space, r, [...source, 'min'], 'compile')
  checkPoint(max, space, r, [...source, 'max'], 'compile')
  for (const axis of ['x', 'z'] as const) {
    const path = [...source, 'max', axis]
    if (min[axis] > max[axis])
      throw new EngineFault(issue('controller.bounds', { phase: 'compile', path }))
    if (kind === 'enclosure' && min[axis] + r > max[axis] - r)
      throw new EngineFault(
        issue('controller.clearance', { phase: 'compile', path, context: { radius: r } }),
      )
  }
  return { kind: item.kind, id, source, min: { x: min.x, z: min.z }, max: { x: max.x, z: max.z } }
}

function checkEnclosures(obstacles: readonly Collider[], radius: number) {
  for (const axis of ['x', 'z'] as const) {
    let low = -Infinity,
      high = Infinity,
      lower = '',
      upper = ''
    for (const region of obstacles) {
      if (region.kind !== 'enclosure') continue
      const min = region.min[axis] + radius,
        max = region.max[axis] - radius
      if (min > high || max < low) {
        const side = min > high ? 'min' : 'max'
        throw new EngineFault(
          issue('controller.clearance', {
            phase: 'compile',
            path: [...region.source, side, axis],
            context: { radius, against: min > high ? upper : lower },
          }),
        )
      }
      if (min > low) {
        low = min
        lower = region.id
      }
      if (max < high) {
        high = max
        upper = region.id
      }
    }
  }
}

export function compileController<S extends Space>(input: Controller<S>): ControllerPlan<S>
export function compileController(input: unknown): ControllerPlan
export function compileController(input: unknown): ControllerPlan {
  checkTree(input)
  const ir = freeze(controllerSchema.parse(input) as Controller)
  const { space, response } = ir
  const radius = radiusAt(ir.radius, space, ['radius'])
  const r = radius.value
  const { active, steps } = expandParts<ObstaclePart, Obstacle>('controller', ir.parts, obstacleForms)
  const obstacles = Array.from(active.values(), ({ item, source }) => collider(item, source, space, r))
  checkEnclosures(obstacles, r)
  const index = collisionIndex(obstacles, r)
  const location = ({ x, z }: XY) => point(space, canonical(x), canonical(z))
  function read(from: Point, to: Point) {
    const query = { from, to }
    walkData(query, { numbers: 'schema' })
    const pair = moveQuerySchema.parse(query)
    checkPoint(pair.from, space, r, ['from'], 'runtime')
    checkPoint(pair.to, space, r, ['to'], 'runtime')
    const bad = index.blocking(pair.from)
    if (bad)
      throw new EngineFault(
        issue('controller.overlap', {
          kind: 'rejection',
          path: ['from'],
          context: { id: bad.id, source: bad.source, committed: false },
        }),
      )
    return { from: location(pair.from), to: location(pair.to) }
  }
  function checkContact(position: XY) {
    const bad = index.blocking(position)
    if (bad)
      throw new EngineFault(
        issue('controller.precision', {
          phase: 'runtime',
          path: ['to'],
          context: { id: bad.id, source: bad.source, committed: false },
        }),
      )
  }
  function first(from: Point, to: Point, supports?: ReadonlySet<string>): Collision | null {
    const hits = index.cast(from, to, supports)
    if (!hits.length) {
      checkContact(to)
      return null
    }
    const nearest = hits.reduce((a, b) => (b.fraction < a.fraction ? b : a))
    // Use the exact plane coordinate for each simultaneous axial
    // constraint, including a corner approached at an oblique angle.
    const position = { ...nearest.position }
    for (const hit of hits) {
      if (hit.normal[1] === 0) position.x = hit.position.x
      if (hit.normal[0] === 0) position.z = hit.position.z
    }
    checkContact(position)
    return {
      fraction: nearest.fraction,
      position: location(position),
      contacts: hits.map(({ body: { id, source }, normal }) => ({
        id,
        source,
        normal,
        point: location({ x: position.x - r * normal[0], z: position.z - r * normal[1] }),
      })),
    }
  }
  function solve(start: Point, target: Point): Movement {
    let position = start,
      goal = target,
      distance = 0
    const legs: Leg[] = []
    const normals: Normal[] = []
    const supports = new Set<string>()
    const finish = (state: Movement['state']): Movement => freeze({ state, distance, position, legs })
    if (start.x === goal.x && start.z === goal.z) return finish('arrived')
    for (;;) {
      const hit = first(position, goal, supports)
      const to = hit?.position ?? goal
      const length = Math.hypot(to.x - position.x, to.z - position.z)
      legs.push({ from: position, to, distance: length, ...(hit && { hit }) })
      distance += length
      position = to
      if (!hit || (hit.fraction === 1 && !index.blocking(goal)))
        return finish(legs.length === 1 ? 'arrived' : 'slid')
      if (response.kind === 'stop') return finish('blocked')
      if (hit.fraction > 0) {
        normals.length = 0
        supports.clear()
      }
      for (const contact of hit.contacts) {
        normals.push(contact.normal)
        supports.add(contact.id)
      }
      const tangent = project(goal.x - position.x, goal.z - position.z, normals)
      if (!tangent) return finish('blocked')
      if (legs.length > response.limit) return finish('limit')
      goal = location({ x: position.x + tangent.x, z: position.z + tangent.z })
      checkPoint(goal, space, r, ['to'], 'runtime')
      if (goal.x === position.x && goal.z === position.z) return finish('blocked')
    }
  }
  return freeze<ControllerPlan>({
    ir,
    radius,
    steps,
    obstacles,
    open: (at) =>
      attempt(
        () => {
          walkData(at, { numbers: 'schema' })
          const p = pointSchema.parse(at)
          checkPoint(p, space, r, [], 'runtime')
          return !index.blocking(p)
        },
        'runtime',
        'controller.open',
      ),
    cast: (a, b) =>
      attempt(
        () => {
          const { from, to } = read(a, b)
          return freeze(first(from, to))
        },
        'runtime',
        'controller.cast',
      ),
    move: (a, b) =>
      attempt(
        () => {
          const { from, to } = read(a, b)
          return solve(from, to)
        },
        'runtime',
        'controller.move',
      ),
  })
}

export function compileControllerResult<S extends Space>(input: Controller<S>): Result<ControllerPlan<S>>
export function compileControllerResult(input: unknown): Result<ControllerPlan>
export function compileControllerResult(input: unknown) {
  return attempt(() => compileController(input), 'compile', 'controller.invalid')
}
