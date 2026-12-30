import { z } from 'zod'
import { schemaForms } from './forms.js'
import { expandParts, type EditStep } from '../composition/overrides.js'
import { checkTree, freeze } from '../declarations.js'
import { attempt, asIssue, EngineFault, issue, type Result, type SourcePath } from '../result.js'
import { schemaSetSchema, type SchemaSet, type SchemaPart, type SchemaRef } from './schema.js'

export type SchemaBindings = Readonly<Record<string, z.ZodType>>
export type DocumentType = Readonly<{
  id: string
  key: string
  tags: readonly string[]
  source: SourcePath
}>
export type SchemaPlan = Readonly<{
  ir: SchemaSet
  entries: readonly DocumentType[]
  keys: readonly string[]
  steps: readonly EditStep[]
  match(kind: unknown, file?: string): DocumentType | undefined
  link(source: unknown): Result<SchemaPlan>
  validator(id: string): z.ZodType | undefined
  json(id: string): Result<object>
}>

function suffix(file: string) {
  const name = file.split(/[?#]/, 1)[0].split(/[\\/]/).at(-1) ?? ''
  return /(?:^|\.)([A-Za-z][A-Za-z0-9_-]{0,63})\.(?:json|yaml|yml)$/.exec(name)?.[1]
}

export function link(
  source: unknown,
  bindings: SchemaBindings,
  references: ReadonlySet<z.ZodType> = new Set(),
): SchemaPlan {
  checkTree(source)
  const ir = freeze(schemaSetSchema.parse(source))
  const { active, steps } = expandParts<SchemaPart, SchemaRef>('schemas', ir.parts, schemaForms)
  const entries = new Map<string, DocumentType>()
  const tags = new Map<string, DocumentType>()
  const validators = new Map<string, z.ZodType>()
  for (const { item, source } of active.values()) {
    const { id, key } = item
    const validator = Object.getOwnPropertyDescriptor(bindings, key)?.value
    if (!(validator instanceof z.ZodType))
      throw new EngineFault(
        issue('schemas.binding', { phase: 'compile', path: [...source, 'key'], context: { key } }),
      )
    const entry = freeze({ id, key, tags: item.tags, source })
    validators.set(id, validator)
    entries.set(id, entry)
    for (const [i, tag] of item.tags.entries()) {
      const previous = tags.get(tag)
      if (previous)
        throw new EngineFault(
          issue('schemas.tag', {
            phase: 'compile',
            path: [...source, 'tags', i],
            context: { tag, previous: [...previous.source, 'tags', previous.tags.indexOf(tag)] },
          }),
        )
      tags.set(tag, entry)
    }
  }
  const cache = new Map<z.ZodType, object>()
  function json(id: string) {
    return attempt(
      () => {
        const entry = entries.get(id)
        if (!entry)
          throw new EngineFault(
            issue('schemas.unknown', {
              kind: 'rejection',
              phase: 'validation',
              path: ['id'],
              context: typeof id === 'string' ? { id } : {},
            }),
          )
        const validator = validators.get(id)!
        const cached = cache.get(validator)
        if (cached) return cached
        try {
          // Zod attaches a non-enumerable ~standard interface. Detach the
          // exported properties before checking and freezing the document.
          const snapshot = structuredClone(
            validator.toJSONSchema({
              io: 'input',
              // Draft 2020-12 requires at least one prefix item. For an empty
              // tuple, items:false and maxItems:0 already express the constraint.
              override({ jsonSchema }) {
                if (Array.isArray(jsonSchema.prefixItems) && jsonSchema.prefixItems.length === 0)
                  delete jsonSchema.prefixItems
              },
              reused: references.has(validator) ? 'ref' : 'inline',
            }),
          )
          checkTree(snapshot)
          freeze(snapshot)
          cache.set(validator, snapshot)
          return snapshot
        } catch (error) {
          throw new EngineFault(
            issue('schemas.export', {
              phase: 'compile',
              path: [...entry.source, 'key'],
              context: { id, key: entry.key },
              cause: asIssue(error, 'compile', 'schemas.unsupported'),
            }),
          )
        }
      },
      'compile',
      'schemas.invalid',
    )
  }
  return Object.freeze({
    ir,
    steps: freeze(steps),
    entries: Object.freeze([...entries.values()]),
    keys: Object.freeze(
      Object.keys(bindings).filter(
        (key) => Object.getOwnPropertyDescriptor(bindings, key)?.value instanceof z.ZodType,
      ),
    ),
    match(kind: unknown, file = '') {
      const entry = typeof kind === 'string' ? tags.get(kind) : undefined
      if (entry || typeof file !== 'string') return entry
      const hint = suffix(file)
      return hint ? entries.get(hint) : undefined
    },
    link: (document: unknown) =>
      attempt(() => link(document, bindings, references), 'compile', 'schemas.invalid'),
    validator: (id: string) => validators.get(id),
    json,
  })
}
