import type { ScenePack } from './pack'
import { cellSize } from '../shader/view'
import { instanceFlag } from './layout'
import type { Vec3 } from './types'

/** Choosing what a view draws, on the CPU. `features/common/culling.ts` says the same in WGSL. Both
 * take the same steps in 32-bit floats, so that they give equal lists. */

/** What `scene.lod` stores for an instance besides the levels of its mesh. */
export const levelCode = { impostor: 14, none: 15 } as const
/** Coarser levels than this one are never chosen, because four bits hold a level. */
export const coarsestLevel = 13
/** Steps of a transition. Seven bits of a list entry hold them. */
export const fadeSteps = 128

const f = Math.fround

/** The part of the camera that selection depends on. */
export type Eye = Readonly<{
  cell: Vec3
  origin: Vec3
  /** Height of one rendered pixel at 1 m, m. */
  pixelAngle: number
  orthographic?: boolean
  delta: number
  historyValid: boolean
}>
export type LodOptions = Readonly<{
  /** Largest error of a level on screen, px. */
  pixel_error: number
  /** How much smaller an error has to be before a coarser level is taken, 0 to 1. */
  hysteresis: number
  /** Instances with a smaller diameter on screen are not drawn, px. */
  minimum_pixels: number
  /** Instances further away are not drawn, m. */
  maximum_distance: number
  /** Instances with a smaller diameter on screen are drawn as impostors, px. */
  impostor_pixels: number
  /** Elements of `scene.impostors` that have a picture. */
  impostor_count: number
  /** Transitions per second. 0 switches at once. */
  fade_rate: number
}>
/** Levels of all instances of a world for one view. */
export type LodState = {
  /** Level, the level it comes from (4 bits each) and the step of the transition (7 bits). */
  selection: Uint32Array
  progress: Float32Array
  identity: Uint32Array
}
export const createLodState = (): LodState => ({
  selection: new Uint32Array(0),
  progress: new Float32Array(0),
  identity: new Uint32Array(0),
})

/** Chooses the level of every instance and moves transitions on. */
export function selectLevels(pack: ScenePack, eye: Eye, options: LodOptions, state: LodState): void {
  const table = pack.table('instances')
  const count = table.count()
  if (state.selection.length < count) {
    const grown = { ...createLodState() }
    for (const key of ['selection', 'progress', 'identity'] as const) {
      const larger = new (state[key].constructor as Uint32ArrayConstructor)(table.capacity())
      larger.set(state[key])
      Object.assign(grown, { [key]: larger })
    }
    Object.assign(state, grown)
  }
  const { u32, f32, i32, stride, at } = table.words()
  const meshes = pack.table('meshes').words()
  const [errorAt, levelsAt] = [meshes.at('error'), meshes.at('levels')]
  const [flagsAt, meshAt, randomAt, radiusAt, scaleAt, impostorAt] = (
    ['flags', 'mesh', 'random', 'radius', 'scale', 'impostor'] as const
  ).map(at)
  const [cellAt, centerAt] = [at('cell'), at('center')]
  const [cellX, cellY, cellZ] = eye.cell
  const [startX, startY, startZ] = eye.origin.map(f)
  const angle = f(eye.pixelAngle)
  const [tolerance, minimum, farthest, small] = [
    f(options.pixel_error),
    f(options.minimum_pixels),
    f(options.maximum_distance),
    f(options.impostor_pixels),
  ]
  const step = f(f(eye.delta) * f(options.fade_rate))
  const tight = f(f(1) - f(options.hysteresis))
  /** The coarsest level that will do when every limit is scaled by `k`. */
  const wanted = (row: number, squared: number, k: number): number => {
    const reach = f(k * angle)
    const radius = f32[row + radiusAt]
    const size = f(f(4 * radius) * radius)
    const edge = f(farthest + radius)
    if (f(f(k * k) * squared) > f(edge * edge)) return levelCode.none
    if (eye.orthographic) squared = 1
    const least = f(minimum * reach)
    if (size < f(f(least * least) * squared)) return levelCode.none
    const picture = f(small * reach)
    const impostor = u32[row + impostorAt]
    if (impostor > 0 && impostor <= options.impostor_count)
      if (size < f(f(picture * picture) * squared)) return levelCode.impostor
    const t = f(tolerance * reach)
    const mesh = u32[row + meshAt]
    const levels = meshes.u32[mesh * meshes.stride + levelsAt]
    for (let level = Math.min(levels - 1, coarsestLevel); level > 0; level--) {
      const error = meshes.f32[(mesh + level) * meshes.stride + errorAt]
      const side = f(f(error * f32[row + scaleAt]) + (eye.orthographic ? 0 : f(t * radius)))
      if (f(side * side) <= f(f(t * t) * squared)) return level
    }
    return 0
  }
  const { selection, progress: done, identity: owners } = state
  const [fades, historyValid] = [options.fade_rate > 0, eye.historyValid]
  for (let i = 0, row = 0; i < count; i++, row += stride) {
    if ((u32[row + flagsAt] & needed) !== needed) {
      selection[i] = levelCode.none | (levelCode.none << 4)
      owners[i] = 0
      continue
    }
    const x = f(f((i32[row + cellAt] - cellX) * cellSize) + f(f32[row + centerAt] - startX))
    const y = f(f((i32[row + cellAt + 1] - cellY) * cellSize) + f(f32[row + centerAt + 1] - startY))
    const z = f(f((i32[row + cellAt + 2] - cellZ) * cellSize) + f(f32[row + centerAt + 2] - startZ))
    const squared = f(f(f(x * x) + f(y * y)) + f(z * z))
    const identity = (u32[row + randomAt] ^ u32[row + meshAt]) >>> 0 || 1
    let level = selection[i] & 15
    let from = (selection[i] >>> 4) & 15
    let progress = done[i]
    if (!historyValid || owners[i] !== identity) {
      level = from = wanted(row, squared, 1)
      progress = 1
    } else if (progress < 1) progress = f(progress + step)
    else {
      const coarsest = wanted(row, squared, 1)
      const finest = level < coarsest ? wanted(row, squared, tight) : 0
      const next = level > coarsest ? coarsest : level < finest ? finest : level
      if (next !== level) {
        from = level
        level = next
        progress = fades ? step : 1
      }
    }
    if (progress >= 1) {
      progress = 1
      from = level
    }
    const fade =
      from === level ? 0 : Math.min(Math.max(Math.trunc(f(progress * fadeSteps)), 1), fadeSteps - 1)
    selection[i] = level | (from << 4) | (fade << 8)
    done[i] = progress
    owners[i] = identity
  }
}
const needed = instanceFlag.alive | instanceFlag.resident

export type CullOptions = Readonly<{
  /** Normalised planes `(n, d)` one after another, relative to the camera. Inside,
   * `dot(n, p) + d >= 0`. */
  planes: ArrayLike<number>
  /** Metres that the planes move outward per metre of distance from the camera. */
  margin: number
  /** Metres that the bounds of every instance grow. */
  pad: number
  /** Instances with a smaller bounding sphere are left out, m. */
  minimum_radius: number
  /** Bits of `instanceFlag` that an instance needs. */
  flags: number
  /** Bits that it must not have. */
  without: number
}>
export type CulledList = Readonly<{
  /** Instance in the low 24 bits, the transition in the high 8. */
  visible: Uint32Array
  length: number
  /** Start and end inside `visible` for each element of scene.batches. */
  ranges: Uint32Array
  /** Five words for each element of scene.batches. */
  draws: Uint32Array
  /** Instances that passed every test, and 1 for each slot that holds one. */
  instances: number
  inside: Uint8Array
}>

/** Support of a box clipped by its bounding sphere against the consumer's planes.
 * No history or camera results are shared with shadow or reflection consumers.
 * Terrain has no sphere and retains its double-precision world coordinates. */
export function selectVisible(
  plane: ArrayLike<number>,
  x: number,
  y: number,
  z: number,
  ex: number,
  ey: number,
  ez: number,
  radius = Infinity,
  slack = 0,
): 0 | 1 {
  for (let p = 0; p < plane.length; p += 4) {
    const a = plane[p],
      b = plane[p + 1],
      d = plane[p + 2]
    if (radius === Infinity) {
      const distance = a * x + b * y + d * z + plane[p + 3]
      const reach = Math.abs(a) * ex + Math.abs(b) * ey + Math.abs(d) * ez
      if (distance + reach + slack < 0) return 0
      continue
    }
    const distance = f(f(f(f(a * x) + f(b * y)) + f(d * z)) + plane[p + 3])
    const reach = f(f(f(Math.abs(a) * ex) + f(Math.abs(b) * ey)) + f(Math.abs(d) * ez))
    if (f(f(distance + (reach < radius ? reach : radius)) + slack) < 0) return 0
  }
  return 1
}

/** Lists what the planes let through, grouped by batch and in the order of `scene.members`. Without
 * levels every instance is drawn at its finest one. */
export function cullInstances(
  pack: ScenePack,
  eye: Pick<Eye, 'cell' | 'origin'>,
  { planes, margin, pad, minimum_radius, flags, without }: CullOptions,
  lod: LodState | null,
): CulledList {
  const table = pack.table('instances')
  const { u32, f32, stride, at } = table.words()
  const [flagsAt, radiusAt, extentAt] = (['flags', 'radius', 'extent'] as const).map(at)
  const { i32 } = table.words()
  const [cellAt, centerAt] = [at('cell'), at('center')]
  const [cellX, cellY, cellZ] = eye.cell
  const [startX, startY, startZ] = eye.origin.map(f)
  const bits = flags | needed
  const count = table.count()
  const inside = new Uint8Array(count)
  const plane = Float32Array.from(planes)
  const [widen, grow, least] = [f(margin), f(pad), f(minimum_radius)]
  let instances = 0
  // Keep this inner loop allocation-free.
  for (let i = 0, row = 0; i < count; i++, row += stride) {
    const own = u32[row + flagsAt]
    if ((own & bits) !== bits || own & without) continue
    const radius = f32[row + radiusAt]
    if (radius < least) continue
    const x = f(f((i32[row + cellAt] - cellX) * cellSize) + f(f32[row + centerAt] - startX))
    const y = f(f((i32[row + cellAt + 1] - cellY) * cellSize) + f(f32[row + centerAt + 1] - startY))
    const z = f(f((i32[row + cellAt + 2] - cellZ) * cellSize) + f(f32[row + centerAt + 2] - startZ))
    const away = f(f(Math.abs(x) + Math.abs(y)) + Math.abs(z))
    const slack = f(f(widen * f(away + radius)) + grow)
    const ex = f32[row + extentAt]
    const ey = f32[row + extentAt + 1]
    const ez = f32[row + extentAt + 2]
    const seen = selectVisible(plane, x, y, z, ex, ey, ez, radius, slack)
    inside[i] = seen
    instances += seen
  }
  return { ...listSelected(pack, inside, lod), instances, inside }
}
/** Levels for a view without impostors, which show the coarsest mesh instead. */
export function solidLevels(pack: ScenePack, lod: LodState): LodState {
  const { u32, stride, at } = pack.table('instances').words()
  const meshes = pack.table('meshes').words()
  const [meshAt, levelsAt] = [at('mesh'), meshes.at('levels')]
  const selection = lod.selection.slice()
  for (let i = 0; i < pack.table('instances').count(); i++) {
    const [now, before] = [selection[i] & 15, (selection[i] >>> 4) & 15]
    if (now !== levelCode.impostor && before !== levelCode.impostor) continue
    const levels = meshes.u32[u32[i * stride + meshAt] * meshes.stride + levelsAt]
    const solid = (level: number) =>
      level === levelCode.impostor ? Math.min(levels - 1, coarsestLevel) : level
    const [a, b] = [solid(now), solid(before)]
    selection[i] = a | (b << 4) | (a === b ? 0 : selection[i] & 0x7f00)
  }
  return { ...lod, selection }
}

/** Lists the instances that show an impostor, in the order of their slots. */
export function listImpostors(pack: ScenePack, inside: Uint8Array, lod: LodState): Uint32Array {
  const found: number[] = []
  for (let i = 0; i < pack.table('instances').count(); i++) {
    const fade = inside[i] ? fadeOf(lod.selection[i], levelCode.impostor) : -1
    if (fade >= 0) found.push((i | (fade << 24)) >>> 0)
  }
  return Uint32Array.from(found)
}

/** What the culling of the camera did, in the order of the fields of `geometry.counters`. */
export function countCulling(pack: ScenePack, inside: Uint8Array, lod: LodState): Uint32Array {
  const { u32, stride, at } = pack.table('instances').words()
  const [flagsAt, meshAt] = [at('flags'), at('mesh')]
  const meshes = pack.table('meshes').words()
  const indexCount = meshes.at('indexCount')
  let [alive, vanished, seen, fading, impostors, triangles] = [0, 0, 0, 0, 0, 0]
  for (let i = 0; i < pack.table('instances').count(); i++) {
    if ((u32[i * stride + flagsAt] & needed) !== needed) continue
    alive++
    const selection = lod.selection[i]
    if ((selection & 255) === (levelCode.none | (levelCode.none << 4))) vanished++
    else if (inside[i]) {
      seen++
      if (selection >>> 8) fading++
      for (const level of selection >>> 8 ? [selection & 15, (selection >>> 4) & 15] : [selection & 15])
        if (level === levelCode.impostor) impostors++
        else if (level < levelCode.impostor)
          triangles += meshes.u32[(u32[i * stride + meshAt] + level) * meshes.stride + indexCount] / 3
    }
  }
  return Uint32Array.of(alive, vanished, seen, seen, 0, 0, fading, impostors, triangles)
}

function listSelected(pack: ScenePack, inside: Uint8Array, lod: LodState | null) {
  const members = pack.table('members')
  const batches = pack.table('batches')
  const member = members.words()
  const batch = batches.words()
  const source = pack.table('draws').words()
  const [firstAt, countAt, levelAt] = (['first', 'count', 'level'] as const).map(batch.at)
  const instanceAt = member.at('instance')
  const count = batches.count()
  const visible = new Uint32Array(members.count())
  const ranges = new Uint32Array(count * 2)
  const draws = new Uint32Array(count * 5)
  const selection = lod?.selection
  /** Entries of each level of a mesh, and then where the next one goes. */
  const next = new Uint32Array(coarsestLevel + 3)
  let length = 0
  for (let b = 0, levels = 1; b < count; b += levels) {
    // The batches of all levels of a mesh are neighbours and hold the same members.
    levels = 1
    while (b + levels < count && batch.u32[(b + levels) * batch.stride + levelAt] > 0) levels++
    const first = batch.u32[b * batch.stride + firstAt]
    const end = first + batch.u32[b * batch.stride + countAt]
    next.fill(0)
    // Codes for impostors and for nothing are above the levels that can be chosen.
    const shown = Math.min(levels, coarsestLevel + 1)
    for (let m = first; m < end; m++) {
      const instance = member.u32[m * member.stride + instanceAt]
      if (!inside[instance]) continue
      const bits = selection ? selection[instance] : 0
      next[bits & 15]++
      if (bits & 0x7f00) next[(bits >>> 4) & 15]++
    }
    for (let level = 0; level < levels; level++) {
      const own = level < shown ? next[level] : 0
      if (level < shown) next[level] = length
      ranges[(b + level) * 2] = length
      ranges[(b + level) * 2 + 1] = length += own
      const row = (b + level) * source.stride
      draws.set(source.u32.subarray(row, row + 5), (b + level) * 5)
      draws[(b + level) * 5 + 1] = own
    }
    for (let m = first; m < end; m++) {
      const instance = member.u32[m * member.stride + instanceAt]
      if (!inside[instance]) continue
      const bits = selection ? selection[instance] : 0
      const fade = (bits >>> 8) & 127
      const level = bits & 15
      if (level < shown) visible[next[level]++] = instance | (fade << 24)
      const from = (bits >>> 4) & 15
      if (fade && from < shown) visible[next[from]++] = instance | ((fade + fadeSteps) << 24)
    }
  }
  return { visible, length, ranges, draws }
}
/** How a level takes part in a selection: -1 not at all, 0 fully, up to 127 while it appears, and
 * 128 more while it disappears. */
export function fadeOf(selection: number, level: number): number {
  const fade = (selection >>> 8) & 127
  if ((selection & 15) === level) return fade
  return fade > 0 && ((selection >>> 4) & 15) === level ? fade + fadeSteps : -1
}
