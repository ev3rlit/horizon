import type { ProjectSource } from 'everlight-engine/authoring'
import * as modeling from 'everlight-engine/modeling'
import * as progressive from 'everlight-engine/progressive'
import { wheels } from './wheels'
import { frame } from './frame'
import { power } from './power'
import { body } from './body'
import { fixtures } from './fixtures'

const stages = { wheels, frame, engine: power, body, finish: fixtures }
export type Stage = keyof typeof stages
export const ember = progressive.assembly(stages)
const finishes =
  'body dark grille ink steel alloy chrome flute rubber tread rotor brass bulb amber gold red leather saddle thread ivory caliper liner instrument'.split(
    ' ',
  )
const controls = {
  saddleHeight: modeling.millimetres('시트 높이', 760, 790, 850, 5),
  lampHeight: modeling.millimetres('전조등 높이', 750, 815, 890, 5),
} as const
export const motorcycle: modeling.ModelAssembly = {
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
  return modeling.modelAssemblySource(motorcycle, through(stage))
}
export function extendMotorcycle(source: ProjectSource, stage: Stage) {
  if (source.root.id !== motorcycle.root.id) throw Error('live.target')
  const added = through(stage).filter((g) => !source.root.groups.some((old) => old.id === g.id))
  if (!added.length) throw Error('live.noChange')
  return modeling.extendModelAssembly(source, added, motorcycle)
}
