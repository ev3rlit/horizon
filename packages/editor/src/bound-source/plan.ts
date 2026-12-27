import { z } from 'zod'
import { type SourcePath } from 'everlight-engine/result'
import { identifier, key, parse, reject } from './validation.js'
import type { Plan, Read } from './types.js'

// This is the public numeric subset of the editor catalog. Conformance tests
// compare both lists to the live registries without importing them in author code.
const properties = z.enum(['height', 'width', 'yaw', 'radius', 'tilt', 'segments', 'pylon', 'spans'])
const parameters = z.enum([
  'terrain.snowLine',
  'terrain.relief',
  'terrain.frequency',
  'terrain.valley',
  'environment.clouds',
  'environment.haze',
  'environment.azimuth',
  'environment.elevation',
  'terrain.wetness',
  'terrain.weathering',
  'terrain.snowDrift',
  'terrain.materialLayers.rock',
  'terrain.materialLayers.gravel',
  'terrain.materialLayers.sand',
  'terrain.materialLayers.lichen',
  'terrain.materialLayers.detail',
  'terrain.materialLayers.height',
  'render.bloom',
  'render.exposure',
])
const read = z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('selection.entity'), scope: z.enum(['canvas', 'workspace', 'tool']) }),
  z.strictObject({ op: z.literal('selection.feature') }),
  z.strictObject({
    op: z.literal('run.number'),
    entity: key,
    component: identifier,
    path: z.array(identifier).max(32).optional(),
  }),
  z.strictObject({ op: z.literal('run.events'), entity: key, limit: z.int().min(1).max(32) }),
  z.strictObject({ op: z.literal('run.cause'), field: key }),
  z.strictObject({ op: z.literal('run.metrics') }),
  z.strictObject({ op: z.literal('feature.number'), feature: key, field: properties }),
  z.strictObject({ op: z.literal('world.parameter'), path: parameters }),
  z.strictObject({ op: z.literal('view.target') }),
  z.strictObject({ op: z.literal('document.revision') }),
  z.strictObject({ op: z.literal('play.instances'), document: key }),
])
const schema = z.strictObject({
  reads: z.record(key, read),
  edit: z.strictObject({ fields: z.array(key).min(1).max(128) }).optional(),
  focus: z.strictObject({ feature: key, view: key }).optional(),
  restartLatest: z.strictObject({ instances: key }).optional(),
})

export function checkPlan(data: unknown, at: SourcePath): Plan {
  const plan = parse(schema, data, 'panel.plan', at)
  const { reads, edit, focus, restartLatest } = plan
  function invalid(...path: SourcePath): never {
    return reject('panel.plan', [...at, ...path])
  }
  const names = Object.keys(reads)
  if (!names.length || names.length > 128) invalid('reads')
  function target(name: string, expected: Read['op'], ...path: SourcePath) {
    if (!Object.hasOwn(reads, name) || reads[name].op !== expected) invalid(...path)
  }
  // Each dependency decreases in rank (cause -> number -> selection, etc.).
  // Type checking all edges proves acyclicity independently of declaration order.
  const singular = new Set<string>()
  for (const name of names) {
    const r = reads[name]
    if (name === 'status' || name === 'draft') invalid('reads', name)
    switch (r.op) {
      case 'selection.entity':
      case 'selection.feature':
      case 'view.target':
        if (singular.has(r.op)) invalid('reads', name)
        singular.add(r.op)
        break
      case 'run.number':
      case 'run.events':
        target(r.entity, 'selection.entity', 'reads', name, 'entity')
        break
      case 'run.cause':
        target(r.field, 'run.number', 'reads', name, 'field')
        break
      case 'feature.number':
        target(r.feature, 'selection.feature', 'reads', name, 'feature')
        break
      case 'play.instances':
        target(r.document, 'document.revision', 'reads', name, 'document')
        break
    }
  }
  const changed = new Set<string>()
  for (const [i, name] of (edit?.fields ?? []).entries()) {
    const r = reads[name]
    const address = r?.op === 'feature.number' ? r.field : r?.op === 'world.parameter' ? r.path : null
    if (!address || changed.has(address)) return invalid('edit', 'fields', i)
    changed.add(address)
  }
  if (focus) {
    target(focus.feature, 'selection.feature', 'focus', 'feature')
    target(focus.view, 'view.target', 'focus', 'view')
  }
  if (restartLatest) target(restartLatest.instances, 'play.instances', 'restartLatest', 'instances')
  return plan
}
