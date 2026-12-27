import { MeshoptSimplifier } from 'meshoptimizer/simplifier'
import { species, type SpeciesId } from './species'
import { createViewport } from './viewport'

// Standalone games retain mesh simplification in their single, offline bundle.
export const viewport = (canvas: HTMLCanvasElement) =>
  createViewport(canvas, { simplify: MeshoptSimplifier })

export const specimens = Object.keys(species) as SpeciesId[]
