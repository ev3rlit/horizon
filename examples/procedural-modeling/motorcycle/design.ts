import type { ProjectSource } from 'everlight-engine/authoring'
import { modelAssemblySource, extendModelAssembly, type ModelAssembly } from 'everlight-engine/modeling'
import { assembly } from 'everlight-engine/progressive'
import { wheels } from './wheels'
import { frame } from './frame'
import { power } from './power'
import { body } from './body'
import { fixtures } from './fixtures'

const stages = { wheels, frame, engine: power, body, finish: fixtures }
export type Stage = keyof typeof stages
export const ember = assembly(stages)
const finishes =
  'body dark grille ink steel alloy chrome flute rubber tread rotor brass bulb amber gold red leather saddle thread ivory caliper liner instrument'.split(
    ' ',
  )
const controls = {
  saddleHeight: { label: '시트 높이', type: 'length.mm', min: 760, max: 850, step: 5, default: 790 },
  lampHeight: { label: '전조등 높이', type: 'length.mm', min: 750, max: 890, step: 5, default: 815 },
} as const
export const motorcycle: ModelAssembly = {
  entry: 'ember.json',
  module: 'parts.json',
  alias: 'parts',
  firstSectionSize: wheels.length,
  root: {
    kind: 'modeling.project',
    version: 1,
    id: 'ember',
    seed: 42,
    library: 'workshop@4',
    inputs: controls,
    values: Object.fromEntries(Object.entries(controls).map(([k, c]) => [k, c.default])),
    finishes: Object.fromEntries(finishes.map((binding) => [binding, { binding, version: 1 }])),
  },
}
// The old snapshot API still accepts an arbitrary target stage.
function through(stage: Stage) {
  const index = ember.findIndex((s) => s.id === stage)
  if (index < 0) throw Error('live.stage')
  return ember.slice(0, index + 1).flatMap((s) => ('items' in s ? s.items : []))
}
export function motorcycleProject(stage: Stage = 'wheels') {
  return modelAssemblySource(motorcycle, through(stage))
}
export function extendMotorcycle(source: ProjectSource, stage: Stage) {
  if (source.root.id !== motorcycle.root.id) throw Error('live.target')
  const added = through(stage).filter((g) => !source.root.groups.some((old) => old.id === g.id))
  if (!added.length) throw Error('live.noChange')
  return extendModelAssembly(source, added, motorcycle)
}
