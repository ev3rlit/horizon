import { eventValueSchema, referenceSchema } from '../../../engine/src/composition/schema'
import { z } from 'zod'
import { checkTree, freeze } from '../../../engine/src/declarations'
import { reject } from '../model/edit'

export const key = z.string().regex(/^[a-z][a-z0-9-]{0,47}$/)
export const label = z.string().trim().min(1).max(64)
export const ref = z.strictObject({ id: key, version: z.int().positive() })
export const mappingSchema = z.strictObject({
  panel: ref,
  symbols: z.record(
    z.string().regex(/^(component|event)\.[A-Za-z][A-Za-z0-9_-]{0,63}$/),
    z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/),
  ),
})
export type Mapping = z.output<typeof mappingSchema>
export const scalar = z.union([z.string().max(2048), z.number(), z.boolean()])
export const values = z.record(key, scalar)
export const port = z
  .strictObject({
    id: key,
    type: z.enum(['number', 'text', 'boolean', 'entity', 'feature', 'event', 'command', 'reference']),
    contract: z.enum(['training-run-v1', 'training-decision-v1']).optional(),
    unit: label.optional(),
    clock: z.enum(['document', 'simulation', 'selection', 'command']),
    required: z.boolean().optional(),
  })
  .refine(
    (p) =>
      p.type === 'reference'
        ? p.contract !== undefined && p.clock === 'selection' && p.unit === undefined
        : p.contract === undefined,
    '참조 포트는 선택 시계와 참조 계약이 필요합니다.',
  )
export const property = z.strictObject({
  id: key,
  type: z.enum(['text', 'number', 'boolean']),
  min: z.number().optional(),
  max: z.number().optional(),
  options: z.array(label).min(1).max(128).optional(),
})
export const bindingSchema = z.strictObject({
  component: referenceSchema.shape.component.optional(),
  path: referenceSchema.shape.path,
  source: z.enum([
    'feature',
    'parameter',
    'initial',
    'computed',
    'runtime',
    'identity',
    'event',
    'restart',
    'property',
  ]),
  field: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_.-]{0,95}$/)
    .optional(),
  input: key.optional(),
  payload: eventValueSchema.optional(),
})
export const controlSchema = z.strictObject({
  id: key,
  label,
  kind: z.enum([
    'number',
    'text',
    'toggle',
    'select',
    'slider',
    'button',
    'value',
    'progress',
    'row',
    'column',
    'tabs',
    'panel',
    'slot',
  ]),
  unit: label.optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  options: z.array(label).max(64).optional(),
  parent: key.optional(),
  width: z.int().min(1).max(12).optional(),
  height: z.int().min(28).max(600).optional(),
  binding: bindingSchema.optional(),
  panel: ref.optional(),
})
const operation = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('add'), row: controlSchema }),
  z.strictObject({ kind: z.literal('replace'), row: controlSchema }),
  z.strictObject({ kind: z.literal('remove'), id: key }),
])
export type ControlStep = z.output<typeof operation>
export const panelSchema = ref.extend({
  derivedFrom: ref.optional(),
  parts: z.array(operation).max(512).default([]),
  title: label,
  renderer: key,
  presentation: z.literal('inspector').optional(),
  adapter: ref.optional(),
  documents: z
    .array(z.enum(['world']))
    .min(1)
    .default(['world']),
  targets: z
    .array(z.enum(['world', 'entity', 'feature', 'selection']))
    .min(1)
    .default(['world']),
  base: z.enum(['viewport', 'inspector']).default('inspector'),
  size: z.tuple([z.number().min(160).max(4096), z.number().min(120).max(4096)]).default([360, 440]),
  commands: z.array(label).max(64).default(['dock', 'duplicate', 'close']),
  capabilities: z.array(z.enum(['read', 'edit', 'run', 'select', 'compose'])).default(['read']),
  properties: z.array(property).max(64).default([]),
  inputs: z.array(port).max(64).default([]),
  outputs: z.array(port).max(64).default([]),
  dependencies: z.array(ref).max(64).default([]),
})
export type PanelDefinition = z.output<typeof panelSchema>
export type DefinitionRef = z.output<typeof ref>
export type Values = z.output<typeof values>
export type Port = z.output<typeof port>
// Only plain controls can be embedded in another panel.
export const usesGenericControls = (definition: PanelDefinition) =>
  definition.renderer === 'controls' && !definition.presentation && !definition.adapter
export const rendererOf = (definition: PanelDefinition) =>
  definition.adapter?.id ?? definition.presentation ?? definition.renderer
export const featurePort = (definition: PanelDefinition) =>
  definition.inputs.find((p) => p.type === 'feature')?.id
const declared = new WeakSet<PanelDefinition>()
export const isDeclaredPanel = (definition: PanelDefinition) => declared.has(definition)
export function declarePanel(input: z.input<typeof panelSchema>): PanelDefinition {
  checkTree(input)
  const data = panelSchema.parse(input)
  for (const list of ['properties', 'inputs', 'outputs'] as const) {
    const found = new Set<string>()
    for (const [index, field] of data[list].entries()) {
      if (found.has(field.id))
        reject('panel.duplicate', [data.id, list, index, 'id'], '중복 항목 ' + field.id)
      found.add(field.id)
    }
  }
  if (data.inputs.filter((p) => p.type === 'feature').length > 1)
    reject('panel.feature', [data.id, 'inputs'], '하나의 도구에는 구조물 대상 한 개를 연결하세요.')
  for (const [i, p] of data.properties.entries()) {
    if (
      ((p.min !== undefined || p.max !== undefined) && p.type !== 'number') ||
      (p.min !== undefined && p.max !== undefined && p.min > p.max) ||
      (p.options && p.type !== 'text')
    )
      reject('panel.range', [data.id, 'properties', i], '속성 타입과 범위를 확인하세요.')
  }
  declared.add(data)
  return freeze(data)
}
export function validateProperties(
  definition: PanelDefinition,
  input: Values,
  path: (number | string)[] = [],
) {
  const props = values.parse(input)
  for (const [id, value] of Object.entries(props)) {
    const p = definition.properties.find((f) => f.id === id)
    if (
      !p ||
      (p.type === 'text' ? 'string' : p.type) !== typeof value ||
      (typeof value === 'number' &&
        ((p.min !== undefined && value < p.min) || (p.max !== undefined && value > p.max))) ||
      (typeof value === 'string' && p.options && !p.options.includes(value))
    )
      reject(
        'panel.property',
        [...path, 'properties', id],
        '등록된 속성의 타입과 범위를 확인하세요. ' + id,
      )
  }
  return props
}

// Renderer effects are owned by an instance, independent of tab visibility or React mounts.
export class Instances {
  private closing = new Map<string, Set<() => void>>()
  readonly focus = new Map<string, string>()
  get size() {
    return this.closing.size
  }
  /** A closed or replaced panel must never receive the old panel's file. */
  async read<T>(id: string, load: () => Promise<T>) {
    let active = true
    const release = this.own(id, () => {
      active = false
    })
    try {
      const value = await load()
      return active ? value : undefined
    } catch (error) {
      if (active) throw error
    } finally {
      release()
    }
  }
  own(id: string, dispose: () => void) {
    const all = this.closing.get(id) ?? new Set<() => void>()
    all.add(dispose)
    this.closing.set(id, all)
    return () => {
      if (!all.delete(dispose)) return
      if (!all.size) this.closing.delete(id)
      dispose()
    }
  }
  release(id: string) {
    this.focus.delete(id)
    const all = this.closing.get(id)
    this.closing.delete(id)
    if (all)
      for (const close of [...all]) {
        if (all.delete(close)) close()
      }
  }
  dispose() {
    for (const id of this.closing.keys()) this.release(id)
    this.focus.clear()
  }
}
