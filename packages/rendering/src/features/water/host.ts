import type { HostContext, HostModule } from '../../host/types'
import type { InputValue } from '../../ir/types'
import { rotate } from '../../scene/math'
import { hostField } from '../field'
import { cascadeWaves, waveLoop } from './spectrum'
import { nowhere } from './slots'
import { mostCascades } from './spectral'
import { solveWaves, type SolvedWaves, type WaveDeclaration } from './waves'

type World = {
  text: string
  winds: readonly (readonly number[])[]
  solved: SolvedWaves | null
  version: number
  solvedRevision?: number
  uploaded?: { device: HostContext['device']; generation: number; version: number }
}
type View = { grid: number | null }
const wavesState = (context: HostContext) =>
  context.state('world', (): World => ({ text: '', winds: [], solved: null, version: 0 }))

const sources = ['waves.spectral', 'waves.trains']
const declarations = new Map<string, WaveDeclaration>()
/** The waves that the document of a view declares, solved for the wind of now, or null. Another host
 * module can ask for them to let things float: see `createWaveField`. */
export function hostWaves(context: HostContext): SolvedWaves | null {
  const found = context.plan.document.features.find((item) => sources.includes(item.id))
  const text = found ? String(found.parameters.declaration.value) : ''
  const state = wavesState(context)
  if (!text) return null
  let declaration = declarations.get(text)
  if (!declaration) declarations.set(text, (declaration = JSON.parse(text) as WaveDeclaration))
  const winds = declaration.sea.systems.flatMap((system) =>
    system.kind === 'windSea' && 'kind' in system.wind
      ? [context.input(system.wind.id) as readonly number[]]
      : [],
  )
  // Waves are slow to follow the wind, so a change of less than a twentieth is not worth new ones.
  const same = winds.every((wind, i) => {
    const before = state.winds[i] as readonly number[] | undefined
    if (!before) return false
    const apart = Math.hypot(...wind.map((value, axis) => value - before[axis]))
    return apart <= 0.05 * Math.hypot(...before)
  })
  if (state.text !== text || !state.solved || !same) {
    const solved = solveWaves(declaration, (id) => context.input(id) as readonly number[])
    Object.assign(state, {
      text,
      winds: winds.map((w) => w.slice()),
      solved,
      version: state.version + 1,
      solvedRevision: context.world.revision,
    })
  }
  return state.solved
}
const versionOf = (context: HostContext) => {
  hostWaves(context)
  return wavesState(context).version
}

const [camX, camY, camZ] = [0, 1, 2]
const fraction = (value: number) => value - Math.floor(value)
/** Four numbers for each cascade. */
const perCascade =
  (make: (waves: SolvedWaves, i: number, context: HostContext) => readonly number[]) =>
  (context: HostContext): InputValue => {
    const waves = hostWaves(context)
    return Array.from({ length: mostCascades }, (_, i) =>
      waves?.cascades[i] ? make(waves, i, context) : [1, 0, 1, 0],
    ).flat()
  }

/** Triangles of a patch, whose diagonals all run from (0, 0) to (1, 1). */
function writeGrid(context: HostContext, state: View, id: string, quads: number): void {
  const generation = context.generation(id)
  if (state.grid === generation) return
  const indices = new Uint32Array(quads * quads * 6)
  for (let z = 0, k = 0; z < quads; z++)
    for (let x = 0; x < quads; x++) {
      const [a, c] = [z * (quads + 1) + x, (z + 1) * (quads + 1) + x]
      for (const vertex of [a, c + 1, a + 1, a, c, c + 1]) indices[k++] = vertex
    }
  context.writeBuffer(id, 0, indices)
  state.grid = generation
}

/** Patches along the half width of a level. A level slides into the next one between 2.5 and 3
 * widths of a patch, which leaves room for the camera to move before the patches do. */
const reach = 4
type Mesh = Readonly<{ spacing: number; quads: number; range: number; area: readonly number[] }>
const parametersOf = (context: HostContext, id: string) => {
  const found = context.plan.document.features.find((item) => item.id === id)
  return (
    found && Object.fromEntries(Object.entries(found.parameters).map(([key, { value }]) => [key, value]))
  )
}
const meshOf = (context: HostContext) =>
  parametersOf(context, 'water.mesh') as unknown as Mesh | undefined
/** Lowest and highest still water of the document, and the one at the camera if the CPU knows. */
function levelsOf(context: HostContext) {
  const [x, , z] = context.camera.position
  const field = hostField(context, 'water.level')
  const here = field ? (field.at(x, 0, z) as number) : null
  return {
    range: field?.range ?? [-1e4, 1e4],
    /** Null where there is none, or where only shaders know it. */
    here: here === null || here <= nowhere ? null : here,
    dry: here !== null && here <= nowhere,
  }
}
/** Most that waves lift the water, m. The highest of thousands has twice the significant height. */
const crest = (context: HostContext) => {
  const heights = hostWaves(context)?.heights ?? []
  return 1.3 * Math.hypot(...heights)
}
/** Height of the camera over or under the water, m. */
const liftOf = (context: HostContext) => {
  const { here } = levelsOf(context)
  return here === null ? 0 : Math.max(Math.abs(context.camera.position[camY] - here) - crest(context), 0)
}
/** First sample of the lattice, near the camera, in steps of the finest one. */
const baseOf = (context: HostContext, spacing: number) =>
  [camX, camZ].map((axis) => Math.floor(context.camera.position[axis] / spacing))

function choosePatches(context: HostContext): void {
  const mesh = meshOf(context)!
  const { spacing, quads, range, area } = mesh
  const state = context.state('view', (): View => ({ grid: null }))
  writeGrid(context, state, 'water.grid', quads)
  const [x, y, z] = context.camera.position
  const base = baseOf(context, spacing)
  const planes = context.input('camera.frustum') as readonly number[]
  const { range: levels } = levelsOf(context)
  const pad = crest(context)
  const lift = liftOf(context)
  // Water that is far away lies lower, because the planet is round.
  const [low, high] = [levels[0] - pad - 400, levels[1] + pad].map((level) => level - y)
  const width = (level: number) => quads * spacing * 2 ** level
  let first = 0
  while (lift >= (reach - 1) * width(first)) first++
  const bounded = area.some((value) => value !== 0)
  const places: number[] = []
  let hole: readonly number[] | null = null
  for (let level = first; ; level++) {
    const size = width(level)
    // Snapped to the patches of the next level, so that the hole in them fits.
    const middle = [x, z].map((value) => 2 * Math.floor(value / (2 * size) + 0.5))
    for (let j = middle[1] - reach; j < middle[1] + reach; j++)
      for (let i = middle[0] - reach; i < middle[0] + reach; i++) {
        if (hole && i >= hole[0] && i < hole[0] + reach && j >= hole[1] && j < hole[1] + reach) continue
        if (
          bounded &&
          (i * size > area[2] ||
            j * size > area[3] ||
            (i + 1) * size < area[0] ||
            (j + 1) * size < area[1])
        )
          continue
        const center = [(i + 0.5) * size - x, (low + high) / 2, (j + 0.5) * size - z]
        const half = [size / 2 + pad, (high - low) / 2, size / 2 + pad]
        let seen = true
        for (let p = 0; p < planes.length && seen; p += 4) {
          const normal = [planes[p], planes[p + 1], planes[p + 2]]
          const away = normal.reduce(
            (sum, value, axis) => sum + value * center[axis] + Math.abs(value) * half[axis],
            planes[p + 3],
          )
          seen = away >= 0
        }
        if (!seen) continue
        const scale = 2 ** level
        places.push(i * quads * scale - base[0], j * quads * scale - base[1], level, 0)
      }
    if ((reach - 1) * size >= range) break
    hole = middle.map((value) => value / 2 - reach / 2)
  }
  const count = places.length / 4
  if (count) context.writeBuffer('water.patches', 0, new Int32Array(places))
  context.writeBuffer('water.draw', 0, new Uint32Array([quads * quads * 6, count, 0, 0, 0]))
  context.measure('render.water.patches', count)
  context.measure('render.water.triangles', count * quads * quads * 2)
}

function writeWaves(context: HostContext): void {
  const waves = hostWaves(context)!
  const { declaration, cascades, spectrum } = waves
  if (declaration.kind !== 'spectral') return
  // Only the initial spectrum is shared. Time evolution and camera-dependent
  // displacement still run for each frame. A rejected write must be retried.
  const state = wavesState(context)
  const { uploaded, version } = state
  const { device } = context
  const generation = context.generation('waves.start')
  if (uploaded?.device === device && uploaded.generation === generation && uploaded.version === version)
    return
  state.uploaded = undefined
  const { resolution, seed } = declaration
  cascades.forEach((cascade, layer) => {
    context.writeTexture(
      'waves.start',
      { x: 0, y: 0, layer, width: resolution, height: resolution },
      cascadeWaves(spectrum, cascade, resolution, seed + layer * 7919),
    )
  })
  if (generation !== null)
    context.afterSubmit(() => {
      state.uploaded = { device, generation, version }
    })
}

/** Supplies the waves that the document declares, and the patches of the surface that a view sees.
 * Give it to `createRenderer` beside `sceneHost`. */
export function waterHost(): HostModule {
  return {
    id: 'water',
    inputs: {
      'waves.version': versionOf,
      'waves.inputRevision': (context) => context.world.revision,
      'waves.solvedRevision': (context) => {
        hostWaves(context)
        return wavesState(context).solvedRevision ?? -1
      },
      'waves.time': ({ time }) => fraction(time / waveLoop),
      /** Direction, 1 / size and height of the squares. */
      'waves.tiles': perCascade(({ cascades }, i) => {
        const { size, turn } = cascades[i]
        return [Math.cos(turn), Math.sin(turn), 1 / size, 0]
      }),
      /** Place of the camera in the squares, their waves, and where foam begins. */
      'waves.places': perCascade(({ cascades, heights, thresholds }, i, { camera }) => {
        const { size, turn } = cascades[i]
        const [x, , z] = camera.position
        const [c, s] = [Math.cos(turn) / size, Math.sin(turn) / size]
        return [
          fraction(c * x + s * z),
          fraction(c * z - s * x),
          heights[i],
          Math.max(thresholds[i], -1e9),
        ]
      }),
      'waves.rest': (context) => hostWaves(context)?.rest ?? 0,
      'waves.height': (context) => hostWaves(context)?.heights[0] ?? 0,
      'waves.threshold': (context) => hostWaves(context)?.thresholds[0] ?? -1e9,
      'waves.trains': (context) => {
        const [x, , z] = context.camera.position
        const time = context.time % waveLoop
        return (hostWaves(context)?.trains ?? []).flatMap(({ k, amplitude, phase, turns }) => [
          ...k,
          amplitude,
          2 *
            Math.PI *
            (fraction((k[0] * x + k[1] * z + phase) / (2 * Math.PI)) -
              fraction((turns * time) / waveLoop)),
        ])
      },
      'water.base': (context) => {
        const spacing = meshOf(context)?.spacing ?? 1
        const base = baseOf(context, spacing)
        return [camX, camZ].map((axis, i) => base[i] * spacing - context.camera.position[axis])
      },
      'water.lift': liftOf,
      /** 1 when the camera may be in the water. */
      'water.near': (context) => {
        const { here, dry } = levelsOf(context)
        if (dry) return 0
        const room = 1.5 * crest(context) + 2 * context.camera.near
        return here === null || context.camera.position[camY] < here + room ? 1 : 0
      },
      /** Middle of the ground on which gathered light is shown, ahead of the camera and in whole
       * texels of the world, so that it stands still. */
      'water.causticCenter': (context) => {
        const { size, resolution } = parametersOf(context, 'water.caustics') as Record<string, number>
        const { position, rotation } = context.camera
        const ahead = rotate(rotation, [0, 0, -1])
        const texel = size / resolution
        return [camX, camZ].map(
          (axis) =>
            Math.round((position[axis] + 0.35 * size * ahead[axis]) / texel) * texel - position[axis],
        )
      },
      'water.causticRows': (context) => parametersOf(context, 'water.caustics')!.squares as number,
      /** Depth of the ground below the camera, m. */
      'water.causticDepth': (context) => {
        const deepest = parametersOf(context, 'water.caustics')!.deepest as number
        const [x, , z] = context.camera.position
        const ground = hostField(context, 'terrain.height')
        const { here } = levelsOf(context)
        return ground && here !== null
          ? Math.min(Math.max(here - (ground.at(x, 0, z) as number), 0.1), deepest)
          : deepest
      },
      /** Greatest significant height of the waves, m. */
      'water.waveHeight': (context) => Math.hypot(...(hostWaves(context)?.heights ?? [])),
    },
    operations: { 'waves.start': writeWaves, 'water.patches': choosePatches },
  }
}
