import type { HostContext } from '../../host/types'
import { fault } from '../../ir/fault'
import type { Plan } from '../../ir/types'
import { rotate, subtract } from '../../scene/math'
import type { Vec3 } from '../../scene/types'
import {
  coveredSphere,
  fitWindow,
  lightAxes,
  sliceSphere,
  splitDistances,
  touchesWindow,
  type CascadeSettings,
  type LightAxes,
  type Sphere,
  type Window,
} from './cascades'

export type SunSettings = CascadeSettings &
  Readonly<{ interval: number; sunStep: number; cache: boolean }>
/** What the map of a cascade holds. */
export type Cascade = {
  window: Window
  sphere: Sphere
  /** Frame in which it was drawn last, or null when it never was. */
  drawn: number | null
  /** A caster changed since then, and whether one that stands still did. */
  stale: boolean
  staleStill: boolean
  /** What this frame draws. */
  update: boolean
  still: boolean
}
export type SunState = {
  frame: number
  plan: Plan | null
  world: string
  axes: LightAxes | null
  cascades: Cascade[]
  dynamic: boolean
  distance: number
}

/** Frames between updates of a cascade: 1 for the first, `last` for the last. */
export const intervalOf = (cascade: number, count: number, last: number): number =>
  count < 2 ? 1 : Math.round(last ** (cascade / (count - 1)))

/** Whether some material moves its vertices, as leaves and grass do in the wind. */
export const isAnimated = (plan: Plan): boolean =>
  [...plan.modules, ...plan.document.materials.flatMap((item) => item.modules)].some(
    (item) => item.fills === 'material.offset',
  )

export const createSun = (): SunState => ({
  frame: -1,
  plan: null,
  world: '',
  axes: null,
  cascades: [],
  dynamic: false,
  distance: 0,
})
/** Decides for one frame where the cascades lie and which are drawn. */
export function advanceSun(context: HostContext, state: SunState, settings: SunSettings): void {
  const { camera, frame, plan, world, outputSize } = context
  if (camera.projection === 'orthographic')
    throw fault('projection', ['camera'], 'Sun cascades require a perspective camera.')
  // A rejected input must not mark this frame as already processed on a retry.
  const changes = context.input('shadow.casters.changes') as readonly number[]
  if (state.plan !== plan || state.world !== world.id) {
    // Another plan may have made the maps anew, and another world casts other shadows.
    Object.assign(state, { plan, world: world.id, axes: null, cascades: [] })
  }
  state.frame = frame
  const toward = context.input('sun.direction') as Vec3
  const shines = (context.input('sun.illuminance') as Vec3).some((value) => value > 0)
  const turned = !state.axes || Math.hypot(...subtract(state.axes.toward, toward)) > settings.sunStep
  if (turned) state.axes = lightAxes(toward)
  const axes = state.axes!

  const forward = rotate(camera.rotation, [0, 0, -1])
  const diagonal = Math.tan(camera.fov / 2) * Math.hypot(1, outputSize[0] / outputSize[1])
  const splits = splitDistances(settings)
  const animated = isAnimated(plan)
  state.dynamic = (context.input('scene.casters.dynamic') as number) > 0
  state.distance = settings.distance

  state.cascades = splits.map((far, i) => {
    const before = state.cascades[i] as Cascade | undefined
    const sphere = coveredSphere(
      sliceSphere(
        { position: camera.position, forward },
        diagonal,
        i ? splits[i - 1] : camera.near,
        far,
      ),
      settings.blend,
    )
    const drawn = before?.drawn ?? null
    const due = drawn === null || frame - drawn >= intervalOf(i, settings.count, settings.interval)
    // The maps follow the sun at the pace of the casters.
    const window = fitWindow(sphere, due ? axes : before!.window.axes, settings, before?.window)
    const moved = drawn === null || window !== before!.window
    let [stale, staleStill] = [before?.stale || animated, before?.staleStill || animated]
    for (let at = 0; at < changes.length; at += 5) {
      if (stale && staleStill) break
      const [x, y, z, radius, still] = changes.slice(at, at + 5)
      if (!touchesWindow(window, [x, y, z], radius)) continue
      stale = true
      if (still) staleStill = true
    }
    const update = shines && (moved || (due && stale))
    return {
      window,
      sphere,
      drawn: update ? frame : drawn,
      stale: stale && !update,
      staleStill: staleStill && !update,
      update,
      still: update && (moved || staleStill),
    }
  })
  context.measure('render.shadow.cascades.drawn', state.cascades.filter((item) => item.update).length)
}
