import { EngineFault, issue } from '../result.js'
import type { ReplayResult } from './replay.js'
import type { WorldSnapshot } from './snapshot.js'

type Simulation = WorldSnapshot['simulation']
type Scene = WorldSnapshot['scenes'][number]
type State = Omit<Simulation, 'game'>
type Delta = Omit<WorldSnapshot, 'simulation' | 'scenes'> & {
  simulation: State
  scenes: (Omit<Scene, 'simulation'> & { simulation: State })[]
}
export type WorkerResult = Omit<ReplayResult, 'snapshot'> & { snapshot: Delta }

// Restoration has already checked every game against its linked declaration.
// A prediction cannot edit the game or replace placements. Do not clone these
// immutable trees back to their owner once per alternative.
function state({ game: _, ...values }: Simulation): State {
  return values
}
export function pack(output: ReplayResult): WorkerResult {
  const { snapshot } = output
  return {
    ...output,
    snapshot: {
      ...snapshot,
      simulation: state(snapshot.simulation),
      scenes: snapshot.scenes.map(({ simulation, ...scene }) => ({
        ...scene,
        simulation: state(simulation),
      })),
    },
  }
}
function complete({ kind, version, ...state }: State, source: Simulation): Simulation {
  // Match the field order of Simulation.snapshot() for text comparisons too.
  return { kind, version, game: source.game, ...state }
}
export function unpack(output: WorkerResult, source: WorldSnapshot): ReplayResult {
  const { snapshot } = output
  const mismatch = () => new EngineFault(issue('world.workerState', { phase: 'effect' }))
  if (source.definition !== snapshot.definition || source.scenes.length !== snapshot.scenes.length)
    throw mismatch()
  return {
    ...output,
    snapshot: {
      ...snapshot,
      simulation: complete(snapshot.simulation, source.simulation),
      scenes: snapshot.scenes.map((scene, i) => {
        const base = source.scenes[i]
        if (base.id !== scene.id || base.scene !== scene.scene) throw mismatch()
        return { ...scene, simulation: complete(scene.simulation, base.simulation) }
      }),
    },
  }
}
