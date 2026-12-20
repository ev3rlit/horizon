import { freeze } from '../declarations.js'
import { attempt, type Result } from '../result.js'
import type { EditStep } from '../composition/overrides.js'
import type { Seconds } from '../composition/schema.js'
import { sampler, type VfxBuffer, type VfxInstance } from './frame.js'
import { prepareVfx, type LayerLayout } from './plan.js'
import type { Vfx, Emission } from './schema.js'

export * from './schema.js'
export * from './impact.js'
export type { Particle, VisibleLayer, VfxFrame, VfxBuffer, VfxInstance } from './frame.js'
export type { LayerLayout } from './plan.js'

export type VfxPlan = Readonly<{
  ir: Vfx
  steps: readonly EditStep[]
  layers: readonly LayerLayout[]
  order: readonly string[]
  duration: Seconds
  capacity: number
  createBuffer(): VfxBuffer
  spawn(input: Emission): Result<VfxInstance>
}>
export function compileVfx(source: unknown): VfxPlan {
  const { prepared, ...layout } = prepareVfx(source)
  return freeze({ ...layout, ...sampler(prepared, layout.layers, layout.capacity) })
}
export const compileVfxResult = (source: unknown): Result<VfxPlan> =>
  attempt(() => compileVfx(source), 'compile', 'vfx.invalid')
export const inspectVfx = ({ ir, steps, layers, order, duration, capacity }: VfxPlan) =>
  Object.freeze({ id: ir.id, steps, layers, order, duration, capacity })
