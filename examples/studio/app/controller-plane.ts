import type { ControllerReview } from '../../../packages/engine/src/review'
export type Spot = { x: number; z: number }

function bounds(plan: ControllerReview, extra: readonly Spot[]) {
  let x0 = Infinity,
    z0 = Infinity,
    x1 = -Infinity,
    z1 = -Infinity
  function include(p: Spot, radius = 0) {
    x0 = Math.min(x0, p.x - radius)
    z0 = Math.min(z0, p.z - radius)
    x1 = Math.max(x1, p.x + radius)
    z1 = Math.max(z1, p.z + radius)
  }
  const r = plan.radius.value
  for (const body of plan.obstacles) {
    if (body.kind === 'post') include(body.center, body.radius)
    else {
      include(body.min)
      include(body.max)
    }
  }
  if (!plan.obstacles.length) include({ x: 0, z: 0 }, 4 * r)
  for (const point of extra) include(point, r)
  return { x0, z0, x1, z1 }
}

// A starting suggestion for the editor, never executed until requested.
// Use the inner limits shared by all fences. With no fence, start on
// opposite sides of the objects rather than inside one of the solids.
export function initialRoute(plan: ControllerReview): [Spot, Spot] {
  const r = plan.radius.value
  let x0 = -Infinity,
    z0 = -Infinity,
    x1 = Infinity,
    z1 = Infinity
  for (const b of plan.obstacles) {
    if (b.kind !== 'enclosure') continue
    x0 = Math.max(x0, b.min.x + r)
    z0 = Math.max(z0, b.min.z + r)
    x1 = Math.min(x1, b.max.x - r)
    z1 = Math.min(z1, b.max.z - r)
  }
  if (x0 === -Infinity) {
    const b = bounds(plan, [])
    x0 = b.x0 - 2 * r
    x1 = b.x1 + 2 * r
    z0 = b.z0 - 2 * r
    z1 = b.z1 + 2 * r
  }
  return [
    { x: x0 + (x1 - x0) / 8, z: z0 + (z1 - z0) / 3 },
    { x: x1 - (x1 - x0) / 8, z: z1 - (z1 - z0) / 3 },
  ]
}

export function controllerPlane(plan: ControllerReview, extra: readonly Spot[]) {
  const width = 320,
    height = 200,
    padding = 16
  const { x0, z0, x1, z1 } = bounds(plan, extra)
  const cx = x0 + (x1 - x0) / 2,
    cz = z0 + (z1 - z0) / 2
  const pixels = width - 2 * padding
  const span = Math.max(2 * plan.radius.value, x1 - x0, (z1 - z0) * (pixels / (height - 2 * padding)))
  // Divide before multiplying. An inverse scale can overflow for very
  // small units, even though every display coordinate is finite.
  const size = (n: number) => (n / span) * pixels
  const screen = (p: Spot) => ({ x: width / 2 + size(p.x - cx), z: height / 2 + size(p.z - cz) })
  const world = (p: Spot) => ({
    x: cx + ((p.x - width / 2) / pixels) * span,
    z: cz + ((p.z - height / 2) / pixels) * span,
  })
  return { width, height, screen, world, size, span }
}
