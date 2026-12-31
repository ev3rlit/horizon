import type { HostContext, HostModule, InputValue } from '../../host/types'
import { subtract } from '../../scene/math'
import type { ReflectionProbe, Vec3 } from '../../scene/types'

type Settings = Readonly<{
  count: number
  size: number
  faces: number
  bounces: number
  always: boolean
  distance: number
}>
type Row = {
  probe: ReflectionProbe
  /** Captures that are finished, and those that are still wanted. */
  done: number
  wanted: number
  /** Frame in which the last capture was finished. */
  last: number
}
type State = {
  frame: number
  plan: unknown
  generation: number | null
  world: string
  sun: string
  /** What shines and how things look. Entries of a world are immutable, so identity is enough. */
  look: readonly object[]
  /** One element per row of the maps. */
  rows: (Row | null)[]
  /** The capture that goes on: its row, and the faces that are drawn. */
  current: { row: number; faces: number } | null
  /** What this frame does. */
  active: readonly number[]
  fresh: boolean
  complete: boolean
}

const settingsOf = (context: HostContext): Settings | null => {
  const found = context.plan.document.features.find((item) => item.id === 'lighting.probes')
  if (!found) return null
  return Object.fromEntries(
    Object.entries(found.parameters).map(([key, { value }]) => [key, value]),
  ) as unknown as Settings
}
const away = (probe: ReflectionProbe, from: Vec3) => Math.hypot(...subtract(probe.position, from))
const volume = ({ minimum, maximum }: ReflectionProbe) =>
  maximum.reduce((product, value, i) => product * (value - minimum[i]), 1)

/** Axes of the faces +x, -x, +y, -y, +z, -z: right and up on the picture, and forward. */
const axes: readonly (readonly [Vec3, Vec3, Vec3])[] = [
  [
    [0, 0, -1],
    [0, 1, 0],
    [1, 0, 0],
  ],
  [
    [0, 0, 1],
    [0, 1, 0],
    [-1, 0, 0],
  ],
  [
    [1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
  [
    [1, 0, 0],
    [0, 0, 1],
    [0, -1, 0],
  ],
  [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  [
    [-1, 0, 0],
    [0, 1, 0],
    [0, 0, -1],
  ],
]
/** Distance of the near plane of a capture, m. */
const near = 0.02
export const probeMatrices = axes.map(([right, up, forward]) =>
  // Columns. Reversed depth with an infinite far plane, like the camera.
  [0, 1, 2].flatMap((k) => [right[k], up[k], 0, forward[k]]).concat([0, 0, near, 0]),
)

/** Chooses the probes that are kept and what is captured in this frame. */
function advance(context: HostContext, state: State, settings: Settings): void {
  const { camera, frame, plan, world } = context
  const generation = context.generation('probes.maps')
  // It is 0 until the first frame that draws has made the texture, which keeps what that drew.
  const lost = state.generation !== generation && state.generation !== 0
  if (state.world !== world.id || lost || state.rows.length !== settings.count)
    Object.assign(state, { rows: new Array<Row | null>(settings.count).fill(null), current: null })
  Object.assign(state, { frame, plan, generation, world: world.id })

  const wanted = [...(world.probes ?? [])]
    .sort((a, b) => away(a, camera.position) - away(b, camera.position) || (a.id < b.id ? -1 : 1))
    .slice(0, settings.count)
  const { rows } = state
  rows.forEach((row, i) => {
    if (row && !wanted.includes(row.probe)) {
      rows[i] = null
      if (state.current?.row === i) state.current = null
    }
  })
  for (const probe of wanted) {
    if (rows.some((row) => row?.probe === probe)) continue
    rows[rows.indexOf(null)] = { probe, done: 0, wanted: settings.bounces, last: -1 }
  }

  // Everything that the captures show may have changed since.
  const sun = JSON.stringify(
    ['direction', 'illuminance'].map((name) => [...asList(context, `sun.${name}`)]),
  )
  const look = [...world.lights, ...world.surfaces]
  const other =
    sun !== state.sun ||
    look.length !== state.look.length ||
    look.some((item, i) => item !== state.look[i])
  const changes = asList(context, 'scene.casters.changes')
  const refresh = (row: Row) => (row.wanted = Math.max(row.wanted, settings.bounces))
  for (const row of rows) {
    if (!row) continue
    if (other) refresh(row)
    for (let at = 0; at < changes.length; at += 5) {
      const [x, y, z, radius, still] = changes.slice(at, at + 5)
      if (still && away(row.probe, [x, y, z]) < settings.distance + radius) refresh(row)
    }
  }
  Object.assign(state, { sun, look })

  if (!state.current) {
    // New ones first, then the ones that wait longest.
    const due = rows
      .flatMap((row, i) => (row && (row.wanted > 0 || settings.always) ? [{ row, i }] : []))
      .sort(
        (a, b) =>
          Number(a.row.done > 0) - Number(b.row.done > 0) || a.row.last - b.row.last || a.i - b.i,
      )
    if (due.length) state.current = { row: due[0].i, faces: 0 }
  }
  const { current } = state
  Object.assign(state, { active: [], fresh: false, complete: false })
  context.measure('render.probes.faces', current ? settings.faces : 0)
  if (!current) return
  const row = rows[current.row]!
  state.fresh = row.done === 0 && current.faces === 0
  state.active = Array.from({ length: settings.faces }, (_, i) => current.faces + i)
  current.faces += settings.faces
  state.complete = current.faces >= 6
}
const asList = (context: HostContext, id: string) => context.input(id) as readonly number[]

/** Supplies the inputs of `reflectionProbes`: which probes of the world are kept, and what is
 * captured in each frame. Give it to `createRenderer` beside `sceneHost`. */
export function probeHost(): HostModule {
  const stateOf = (context: HostContext): readonly [State, Settings] | null => {
    const settings = settingsOf(context)
    if (!settings) return null
    const state = context.state('view', (): State => ({
      ...{
        frame: -1,
        plan: null,
        generation: null,
        world: '',
        sun: '',
        look: [],
        rows: [],
        current: null,
      },
      ...{ active: [], fresh: false, complete: false },
    }))
    if (state.frame !== context.frame || state.plan !== context.plan) {
      finish(state)
      advance(context, state, settings)
    }
    return [state, settings]
  }
  /** Books the capture that the frame before has finished. */
  const finish = (state: State) => {
    if (!state.complete || !state.current) return
    const row = state.rows[state.current.row]
    if (row)
      Object.assign(row, { done: row.done + 1, wanted: Math.max(row.wanted - 1, 0), last: state.frame })
    Object.assign(state, { current: null, complete: false })
  }
  const answer =
    (get: (state: State, settings: Settings, context: HostContext) => InputValue) =>
    (context: HostContext): InputValue => {
      const found = stateOf(context)
      return found ? get(found[0], found[1], context) : 0
    }
  /** Four numbers for each probe, the smallest box first. */
  const table = (get: (row: Row, index: number, origin: Vec3) => readonly number[]) =>
    answer(({ rows }, { count }, { camera }) => {
      const known = rows
        .flatMap((row, index) => (row ? [{ row, index }] : []))
        .sort((a, b) => volume(a.row.probe) - volume(b.row.probe) || a.index - b.index)
      const values = known.flatMap(({ row, index }) => get(row, index, camera.position))
      return [...values, ...new Array<number>(count * 4 - values.length).fill(0)]
    })
  const row = (state: State) => state.current?.row ?? 0
  const width = (size: number, level: number) => size >> level
  const corner = (state: State, { size }: Settings, level: number) =>
    [2 * (size - width(size, level)), row(state) * size] as const

  return {
    id: 'probes',
    inputs: {
      'probes.count': answer(({ rows }) => rows.filter((item) => item).length),
      /** Where each was captured, and 1 once it was. */
      'probes.centers': table(({ probe, done }, _, origin) => [
        ...subtract(probe.position, origin),
        done > 0 ? 1 : 0,
      ]),
      /** The low corner of its box, and the distance over which it fades. */
      'probes.least': table(({ probe }, _, origin) => [
        ...subtract(probe.minimum, origin),
        probe.fade ?? 0,
      ]),
      /** The high corner, and the row of its maps. */
      'probes.most': table(({ probe }, index, origin) => [...subtract(probe.maximum, origin), index]),

      'probes.active': answer(({ active }) => (active.length ? 1 : 0)),
      'probes.fresh': answer(({ fresh }) => (fresh ? 1 : 0)),
      'probes.complete': answer(({ complete }) => (complete ? 1 : 0)),
      'probes.center': answer((state, _, { camera }) => {
        const probe = state.current && state.rows[state.current.row]?.probe
        return probe ? subtract(probe.position, camera.position) : [0, 0, 0]
      }),
      'probes.planes': answer((state, { distance }, { camera }) => {
        const probe = state.current && state.rows[state.current.row]?.probe
        const center = probe ? subtract(probe.position, camera.position) : [0, 0, 0]
        return [0, 1, 2].flatMap((k) =>
          [1, -1].flatMap((side) => [
            ...[0, 1, 2].map((i) => (i === k ? side : 0)),
            distance - side * center[k],
          ]),
        )
      }),
      'probes.harmonicsRow': answer((state) => [0, row(state), 9, 1]),
    },
    input(id, context) {
      const [, what, number] = /^probes\.(face|matrix|map|corner)(\d)$/.exec(id) ?? []
      const found = what && stateOf(context)
      if (!found) return undefined
      const [state, settings] = found
      const index = Number(number)
      switch (what) {
        case 'face':
          return state.active.includes(index) ? 1 : 0
        case 'matrix':
          return probeMatrices[index]
        case 'corner':
          return corner(state, settings, index)
        default: {
          const side = width(settings.size, index)
          return [...corner(state, settings, index), side, side]
        }
      }
    },
  }
}
