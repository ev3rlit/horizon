import { z } from 'zod'
import {
  attempt,
  checkConnection,
  EngineFault,
  err,
  issue,
  ok,
  portSchema,
  type Result,
} from '../engine'
import { same } from './data'
import { fail } from './fault'
import { idSchema } from './schema'

import type { Document, FieldMeaning, Resource } from './types'

export const bindingSchema = z.strictObject({
  source: idSchema,
  target: idSchema,
  kind: z.enum(['input', 'raster']),
  sample: z.literal('hold'),
})
const bindingsSchema = z.array(bindingSchema)

/** The physical value carried by one registered producer or consumer. */
export const renderPortSchema = z.strictObject({
  id: idSchema,
  quantity: idSchema,
  components: z
    .array(idSchema)
    .min(1)
    .refine((items) => new Set(items).size === items.length)
    .readonly(),
  port: portSchema,
  domain: z
    .strictObject({
      space: z.strictObject({ id: idSchema, unit: idSchema }),
      axes: z
        .array(idSchema)
        .min(1)
        .refine((items) => new Set(items).size === items.length)
        .readonly(),
    })
    .optional(),
})
export type RenderPort = z.input<typeof renderPortSchema>
export type RenderPorts = Readonly<{
  outputs: Readonly<Record<string, RenderPort>>
  inputs: Readonly<Record<string, RenderPort>>
  required?: readonly string[]
}>
const connectionSchema = z.strictObject({ source: renderPortSchema, target: renderPortSchema })

/** Checks an exact value connection. Conversions and changes of basis must already have been applied. */
export function checkRenderConnection(source: unknown, target: unknown): Result<void> {
  return attempt(
    () => {
      const { source: from, target: to } = connectionSchema.parse({ source, target })
      for (const field of ['quantity', 'components', 'domain'] as const)
        if (!same(from[field], to[field]))
          fail('connection', ['target', field], 'The value contracts differ', {
            source: from.id,
            target: to.id,
            actual: from[field],
            expected: to[field],
          })
      const checked = checkConnection({ source: from.port, target: to.port })
      if (!checked.ok) throw new EngineFault(checked.error)
    },
    'compile',
    'render.connection',
  )
}

/** Internal value check for a port already validated and owned by the binding. */
export function validateBoundValue(input: RenderPort, value: number | ArrayLike<number>) {
  const values = typeof value === 'number' ? [value] : value
  const { min, max } = input.port.range
  if (values.length !== input.components.length)
    fail(
      'width',
      [input.id],
      'Wrong component count',
      { expected: input.components.length, actual: values.length },
      'runtime',
    )
  for (let i = 0; i < values.length; i++)
    if (!Number.isFinite(values[i]) || values[i] < min || values[i] > max)
      fail(
        'range',
        [input.id, i],
        'The supplied component violates its contract',
        { min, max, value: String(values[i]) },
        'runtime',
      )
}

/** Checks the width, bounds and finiteness of a value before publishing its revision. */
export function checkRenderValue(contract: RenderPort, value: number | ArrayLike<number>): Result<void> {
  return attempt(
    () => validateBoundValue(renderPortSchema.parse(contract), value),
    'runtime',
    'render.value',
  )
}

/** Checks bound edges against the host's registered ports before any plan cache lookup. */
export function checkBindings(
  bindings: readonly z.input<typeof bindingSchema>[],
  ports?: RenderPorts,
): Result<void> {
  const result = bindingsSchema.safeParse(bindings)
  if (!result.success) {
    const problem = result.error.issues[0]
    return err(
      issue('render.binding', {
        phase: 'compile',
        kind: 'rejection',
        path: ['bindings', ...problem.path.map((v) => (typeof v === 'number' ? v : String(v)))],
        message: problem.message,
      }),
    )
  }
  const known = new Set<string>()
  for (const [i, b] of result.data.entries()) {
    if (known.has(b.target))
      return err(
        issue('render.duplicate', {
          phase: 'compile',
          kind: 'rejection',
          path: ['bindings', i, 'target'],
          context: { target: b.target },
        }),
      )
    known.add(b.target)
    const source = ports?.outputs?.[b.source],
      target = ports?.inputs?.[b.target]
    if (source?.id !== b.source || target?.id !== b.target)
      return err(
        issue('render.missingInput', {
          phase: 'compile',
          kind: 'rejection',
          path: ['bindings', i, source?.id !== b.source ? 'source' : 'target'],
          context: { source: b.source, target: b.target },
        }),
      )
    const checked = checkRenderConnection(source, target)
    if (!checked.ok)
      return err(
        issue(checked.error.code, {
          phase: 'compile',
          kind: 'rejection',
          path: ['bindings', i, checked.error.path[0] === 'source' ? 'source' : 'target'],
          context: { source: b.source, target: b.target },
          cause: checked.error,
        }),
      )
  }
  for (const id of ports?.required ?? [])
    if (!known.has(id))
      return err(
        issue('render.missingInput', {
          kind: 'rejection',
          phase: 'compile',
          path: ['bindings'],
          context: { target: id },
        }),
      )
  return ok(undefined)
}

function fieldConnection(id: string, feature: string, source?: FieldMeaning, target?: FieldMeaning) {
  if (!source && !target) return
  const path = ['slots', id]
  if (!source || !target)
    fail('fieldContract', path, 'A slot and its field must both describe their values', { id, feature })
  if (source.unit !== target.unit)
    throw new EngineFault(
      issue('unit.mismatch', {
        phase: 'compile',
        kind: 'rejection',
        path: [...path, 'unit'],
        context: { id, feature, actual: source.unit, expected: target.unit },
      }),
    )
  if (
    source.quantity !== target.quantity ||
    source.width !== target.width ||
    source.space !== target.space ||
    source.range[0] < target.range[0] ||
    source.range[1] > target.range[1]
  )
    fail('fieldContract', path, 'The field does not fit its slot', { id, feature, source, target })
}

/** Checks all source alternatives before choosing a device-specific implementation. */
export function validateSourceContracts(document: Document) {
  const meanings = new Map<string, { resource: Resource; feature: string }>()
  const slots = new Map<string, FieldMeaning | undefined>()
  const readers = new Map<string, Set<string>>()
  const dependencies = new Map<string, Set<string>>()
  for (const feature of document.features)
    for (const impl of feature.implementations) {
      const read = (id: string) => {
        const users = readers.get(id) ?? new Set<string>()
        users.add(feature.id)
        readers.set(id, users)
      }
      for (const item of [...(impl.passes ?? []), ...(impl.modules ?? [])]) {
        for (const access of item.reads ?? []) if (!access.optional) read(access.resource)
        if ('from' in item) read(item.from)
      }
      for (const slot of impl.slots ?? []) {
        if (slots.has(slot.id) && !same(slots.get(slot.id), slot.fieldMeaning))
          fail('fieldContract', ['slots', slot.id], 'A slot has incompatible definitions', {
            feature: feature.id,
            id: slot.id,
          })
        slots.set(slot.id, slot.fieldMeaning)
      }
    }
  for (const feature of document.features) {
    const external = (id: string) => {
      const users = readers.get(id)
      return users && (users.size > 1 || !users.has(feature.id))
    }
    let first: unknown
    for (const impl of feature.implementations) {
      const path = ['features', feature.id, 'implementations', impl.id]
      const outputs = new Set<string>()
      for (const resource of impl.resources ?? []) {
        const previous = meanings.get(resource.id)
        if (
          previous &&
          !same(
            previous.resource.channels ?? previous.resource.meaning,
            resource.channels ?? resource.meaning,
          )
        )
          fail(
            'resourceContract',
            [...path, 'resources', resource.id],
            'The resource has incompatible channel semantics',
            { feature: feature.id, previous: previous.feature, id: resource.id },
          )
        meanings.set(resource.id, { resource, feature: feature.id })
        if (resource.channels) outputs.add('resource:' + resource.id)
      }
      for (const pass of impl.passes ?? []) {
        if (pass.needs?.length) continue
        for (const write of pass.writes ?? [])
          if (external(write.resource)) outputs.add('write:' + write.resource)
        if (pass.type === 'copy' && external(pass.to)) outputs.add('write:' + pass.to)
        if (pass.type === 'present') outputs.add('present')
      }
      for (const m of impl.modules ?? [])
        if (m.fills) {
          outputs.add('slot:' + m.fills)
          fieldConnection(m.fills, feature.id, m.fieldMeaning, slots.get(m.fills))
          if (!m.field) continue
          const links = dependencies.get(m.fills) ?? new Set<string>()
          dependencies.set(m.fills, links)
          for (const step of m.field.program.steps)
            if (step.op === 'slot') {
              const ref = z
                .object({ id: idSchema, space: z.enum(['world', 'world-xz']) })
                .parse(step.values)
              const target = slots.get(ref.id)
              if (!target || target.width !== step.width || target.space !== ref.space)
                fail(
                  'fieldContract',
                  [...path, 'modules', m.id],
                  'The field reads an incompatible slot',
                  { feature: feature.id, source: ref.id, target: m.fills },
                )
              links.add(ref.id)
            }
        }
      const signature = [...outputs].sort()
      if (first && !same(first, signature))
        fail('implementationContract', path, 'Implementations expose different required outputs', {
          feature: feature.id,
          expected: first,
          actual: signature,
        })
      first = signature
    }
  }
  const visiting = new Set<string>()
  const checked = new Set<string>()
  function visit(id: string) {
    if (checked.has(id)) return
    if (visiting.has(id))
      fail('fieldCycle', ['slots', id], 'Cyclic field references', {
        feature: 'field.' + id,
        cycle: [...visiting, id],
      })
    visiting.add(id)
    for (const name of dependencies.get(id) ?? []) visit(name)
    visiting.delete(id)
    checked.add(id)
  }
  for (const id of dependencies.keys()) visit(id)
}
