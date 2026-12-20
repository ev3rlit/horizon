import { plant } from './meadow.js'
import { elevationShape } from './pigments.js'
import type { ElevationGrid } from './elevation.js'
import { scatter } from './rocks.js'
import type { World } from './world.js'
import { generate } from './architecture.js'
import { terrainMesh, noiseTile } from './terrain.js'
import { withSurround } from './surround.js'
import { executionOrder } from './composition/graph.js'

export interface Geometry {
  terrain: ReturnType<typeof terrainMesh>
  plants: ReturnType<typeof plant>
  rocks: ReturnType<typeof scatter>
  sections: ReturnType<typeof generate>
  noise: ReturnType<typeof noiseTile>
}

// A partial job can satisfy a terrain dependency from the committed mesh.
// The same plan runs in the worker, headless compiler and direct Studio edits.
type Part = keyof Geometry
export const geometryGraph: Readonly<Record<Part, readonly Part[]>> = Object.freeze({
  rocks: Object.freeze(['terrain'] as const),
  plants: Object.freeze(['terrain'] as const),
  terrain: Object.freeze([]),
  sections: Object.freeze([]),
  noise: Object.freeze([]),
})
export const geometryOrder = Object.freeze(
  executionOrder(new Map<Part, readonly Part[]>(Object.entries(geometryGraph) as [Part, readonly Part[]][])),
)

// Keep keys alongside the *committed* data. No process-wide cache. Changes
// to the live document cannot alter these snapshots during a worker job.
export function geometryKeys(world: World, cells = world.render.terrainCells) {
  const {
    seed,
    terrain: { relief, profile, frequency, valley, elevation },
    architecture: { features },
    rocks,
    meadows,
  } = world
  const terrain = JSON.stringify([
    seed,
    profile,
    relief,
    frequency,
    valley,
    cells,
    elevationShape(elevation),
    world.terrain.snowDrift !== undefined,
    world.terrain.weathering !== undefined,
  ])
  return {
    terrain,
    sections: features.length ? JSON.stringify([seed, features]) : '',
    rocks: profile==='coast'?JSON.stringify([terrain,world.render.coast?.outcrops]): rocks?.length ? JSON.stringify([terrain, rocks,rocks.some(r=>r.shoreBias)?world.water?.level:null]) : '',
    plants: meadows?.length ? JSON.stringify([terrain, world.water?.level, meadows]) : '',
    noise: seed,
  }
}
export type GeometryKeys = ReturnType<typeof geometryKeys>
export type CompiledWorld = { keys: GeometryKeys; data: Geometry }
export function changedParts(keys: GeometryKeys, previous?: GeometryKeys) {
  return {
    terrain: keys.terrain !== previous?.terrain,
    sections: keys.sections !== previous?.sections,
    rocks: keys.rocks !== previous?.rocks,
    plants: keys.plants !== previous?.plants,
    noise: keys.noise !== previous?.noise,
  }
}
export type GenerationJob = {
  world: World
  changes: ReturnType<typeof changedParts>
  // A scatter-only edit needs a copy of the committed height grid. Never detach
  // the active mesh's buffers because generation and first draw can fail.
  branches?: Geometry['terrain']['branches']
  indices?: Geometry['terrain']['indices']
  positions?: Geometry['terrain']['positions']
  shelter?: Geometry['terrain']['shelter']
  runoff?: Geometry['terrain']['runoff']
  windShadow?: Geometry['terrain']['windShadow']
}
export function generateParts(
  { world, changes, positions, indices, branches, shelter, runoff, windShadow }: GenerationJob,
  cells = world.render.terrainCells,
  elevation?: ElevationGrid,
  surround?: ElevationGrid,
) {
  const output: Partial<Geometry> = {}
  const jobs: Record<Part, () => void> = {
    terrain() {
      const patch = terrainMesh(world, cells, elevation)
      output.terrain = world.terrain.elevation?.surround ? withSurround(world, patch, surround) : patch
    },
    sections() {
      output.sections = generate(world.architecture.features, world.seed)
    },
    noise() {
      output.noise = noiseTile(world.seed)
    },
    rocks() {
      const grid =
        output.terrain ?? (positions ? { positions, indices, branches, shelter, runoff } : undefined)
      if ((world.terrain.profile === 'coast' || world.rocks?.length) && !grid)
        throw new Error('바위 배치에 필요한 지형이 없습니다.')
      output.rocks = grid ? scatter(world, grid) : []
    },
    plants() {
      const grid =
        output.terrain ?? (positions ? { positions, indices, branches, windShadow } : undefined)
      if (world.meadows?.length && !grid) throw new Error('식생 배치에 필요한 지형이 없습니다.')
      output.plants = grid ? plant(world, grid) : []
    },
  }
  for (const id of geometryOrder) if (changes[id]) jobs[id]()
  return output
}

export function compile(
  world: World,
  cells = world.render.terrainCells,
  elevation?: ElevationGrid,
  surround?: ElevationGrid,
): Geometry {
  return generateParts(
    { world, changes: changedParts(geometryKeys(world, cells)) },
    cells,
    elevation,
    surround,
  ) as Geometry
}
