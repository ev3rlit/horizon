import type { Cycle, Id, PlannedPass } from '../ir/types'

/** A pass that is split runs `count` times, each time on another part of its target. */
export type Tile = Readonly<{ pass: number; index: number; count: number }>

/** Whether a pass can be limited to a part of its target. A draw has a scissor and an image pass
 * knows the origin of its part, but a free-form compute shader, a copy and host work do not. */
const divisible = ({ pass }: PlannedPass) => pass.type === 'raster' || pass.type === 'image'

/** A cycle without a policy of its own runs like any other pass. */
export const isPlain = (cycle: Cycle): boolean =>
  cycle.update.kind === 'everyFrame' && (cycle.parts ?? 1) === 1

/** Distributes the passes of a cycle over its parts. Fewer passes than parts means that some
 * passes are drawn in tiles; the result has at most `parts` entries. */
export function cycleParts(cycle: Cycle, passes: readonly PlannedPass[]): readonly (readonly Tile[])[] {
  const members = passes.flatMap((planned, i) => (planned.pass.cycle === cycle.id ? [i] : []))
  const parts = cycle.parts ?? 1
  if (members.length >= parts) {
    const at = (part: number) => Math.floor((part * members.length) / parts)
    return Array.from({ length: parts }, (_, part) =>
      members.slice(at(part), at(part + 1)).map((pass) => ({ pass, index: 0, count: 1 })),
    )
  }
  const tiles = members.map(() => 1)
  const able = members.flatMap((pass, i) => (divisible(passes[pass]) ? [i] : []))
  for (let left = parts - members.length, i = 0; left > 0 && able.length; left--, i++)
    tiles[able[i % able.length]]++
  return members.flatMap((pass, i) =>
    Array.from({ length: tiles[i] }, (_, index) => [{ pass, index, count: tiles[i] }]),
  )
}

/** How the copies of a resource are used while the frame runs. */
export type Storage = Readonly<{
  copies: number
  /** Older results that stay readable beside the newest one. */
  keep: number
  /** The cycle that builds the resource out of sight over several frames. */
  hidden: Id | null
  /** Nobody outside the hidden cycle reads it, so it never needs to be published. */
  internal: boolean
  /** Changed where it is, so its content survives without a new copy. */
  inPlace: boolean
}>

type Used = Readonly<{
  id: Id
  carried: boolean
  frames: number
  writers: readonly PlannedPass[]
  readers: readonly Readonly<{ planned: PlannedPass; blend: boolean }>[]
  swaps: boolean
}>
/** Works out how many copies a resource needs so that nothing readable is ever overwritten. */
export function storageOf(used: Used, cycles: ReadonlyMap<Id, Cycle>): Storage {
  const id = used.writers[0]?.pass.cycle
  const cycle = id === undefined ? undefined : cycles.get(id)
  const hidden = cycle && (cycle.parts ?? 1) > 1 ? cycle.id : null
  const outside = used.readers.filter(({ planned }) => planned.pass.cycle !== cycle?.id)
  const internal = hidden !== null && !used.carried && !used.frames && !outside.length
  const blends = !!cycle?.interpolate && !isPlain(cycle) && outside.some((reader) => reader.blend)
  const keep = Math.max(used.frames, blends ? 1 : 0)
  // The newest complete result must stay readable while a hidden cycle builds the next one.
  const copies = internal ? 1 : keep + 1 + (hidden ? 1 : 0)
  return {
    copies: copies + (used.swaps ? 1 : 0),
    keep,
    hidden,
    internal,
    inPlace: used.carried && !hidden && keep === 0,
  }
}
