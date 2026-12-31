import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { id } from '../identifier.js'
import { err, issue, ok, type Result } from '../result.js'

/** A portable channel specification. rawRange is only used at the adapter boundary. */
export interface Channel<T = unknown> {
  readonly type: string
  readonly direction?: 'input' | 'output'
  readonly version?: number
  readonly neutral?: T
  readonly unit?: string
  readonly space?: string
  readonly sample?: 'state' | 'delta' | 'event' | 'path'
  readonly sensitive?: boolean
  readonly range?: readonly [number, number]
  readonly rawRange?: readonly [number, number]
  readonly values?: readonly string[]
  readonly fields?: Readonly<Record<string, Channel>>
  readonly items?: Channel
  readonly optional?: boolean
}

/** Every key is a pair of validated identifiers, e.g. keyboard.Space. */
export type Catalog = Readonly<Record<string, Channel>>

const bounds = z.tuple([z.number(), z.number()]).refine(([a, b]) => a < b && Number.isFinite(b - a))
const layout: z.ZodType<Channel> = z.lazy(() =>
  z
    .strictObject({
      type: z.enum([
        'boolean',
        'scalar',
        'vector2',
        'vector3',
        'quaternion',
        'transform',
        'string',
        'enum',
        'struct',
        'array',
        'reference',
      ]),
      direction: z.enum(['input', 'output']).optional(),
      version: z.int().positive().optional(),
      neutral: z.unknown().optional(),
      unit: z.string().min(1).optional(),
      space: z.string().min(1).optional(),
      sample: z.enum(['state', 'delta', 'event', 'path']).optional(),
      sensitive: z.boolean().optional(),
      range: bounds.optional(),
      rawRange: bounds.optional(),
      values: z.array(z.string()).min(1).optional(),
      fields: z.record(id, layout).optional(),
      items: layout.optional(),
      optional: z.boolean().optional(),
    })
    .refine(
      (c) =>
        (c.type === 'struct') === !!c.fields &&
        (c.type === 'array') === !!c.items &&
        (c.type === 'enum') === !!c.values &&
        (!c.values || new Set(c.values).size === c.values.length) &&
        (!c.rawRange || (c.type === 'scalar' && !!c.range)) &&
        (!c.range || ['scalar', 'vector2', 'vector3'].includes(c.type)) &&
        (!Object.hasOwn(c, 'neutral') || valid(c, c.neutral)),
    ),
)
const transformFields = {
  position: { type: 'vector3' },
  rotation: { type: 'quaternion' },
  scale: { type: 'vector3', optional: true },
} as const

function matches(channel: Channel, value: unknown): boolean {
  const inRange = (x: unknown) =>
    typeof x === 'number' &&
    Number.isFinite(x) &&
    (!channel.range || (x >= channel.range[0] && x <= channel.range[1]))
  switch (channel.type) {
    case 'boolean':
      return typeof value === 'boolean'
    case 'string':
      return typeof value === 'string'
    case 'enum':
      return typeof value === 'string' && !!channel.values?.includes(value)
    case 'scalar':
      return inRange(value)
    case 'vector2':
    case 'vector3':
    case 'quaternion': {
      const n = channel.type === 'vector2' ? 2 : channel.type === 'vector3' ? 3 : 4
      return (
        Array.isArray(value) &&
        value.length === n &&
        value.every(inRange) &&
        (n !== 4 || Math.abs(Math.hypot(...value) - 1) <= 1e-6)
      )
    }
    case 'array':
      return !!channel.items && Array.isArray(value) && value.every((v) => matches(channel.items!, v))
    case 'reference':
      return (
        !!value &&
        typeof value === 'object' &&
        Object.keys(value).length === 2 &&
        'id' in value &&
        id.safeParse(value.id).success &&
        'generation' in value &&
        typeof value.generation === 'number' &&
        Number.isSafeInteger(value.generation) &&
        value.generation > 0
      )
    case 'struct':
    case 'transform': {
      const fields: Readonly<Record<string, Channel>> | undefined =
        channel.type === 'transform' ? transformFields : channel.fields
      if (!fields || !value || typeof value !== 'object' || Array.isArray(value)) return false
      return (
        Object.keys(value).every((k) => Object.hasOwn(fields, k)) &&
        Object.entries(fields).every(([field, entry]) =>
          Object.hasOwn(value, field)
            ? matches(entry, (value as Record<string, unknown>)[field])
            : !!entry.optional,
        )
      )
    }
    default:
      return false
  }
}

/** Validate the normalized value without converting numeric strings or invoking accessors. */
export function valid(channel: Channel, value: unknown): boolean {
  try {
    if (typeof value === 'object') checkTree(value)
    return matches(channel, value)
  } catch {
    return false
  }
}

/** Publish a detached device description. Duplicate IDs across descriptions are rejected by combine. */
export function define<const K extends string, const C extends Catalog>(
  kind: K,
  description: { readonly channels: C; readonly version?: number },
): Readonly<{ [P in keyof C & string as `${K}.${P}`]: C[P] & Channel }> {
  checkTree(description)
  const { channels, version = 1 } = z
    .strictObject({ channels: z.record(id, layout), version: z.int().positive().optional() })
    .parse(description)
  if (!id.safeParse(kind).success || !Object.keys(channels).length)
    throw new RangeError('device.definition')
  return freeze(
    Object.fromEntries(
      Object.entries(channels).map(([name, entry]) => [
        kind + '.' + name,
        {
          direction: 'input',
          sample: 'state',
          ...structuredClone(entry),
          version: entry.version ?? version,
        },
      ]),
    ),
  ) as Readonly<{ [P in keyof C & string as `${K}.${P}`]: C[P] & Channel }>
}

/** Combine independently registered device descriptions without silently overriding a channel. */
export function combine(...parts: Catalog[]): Catalog {
  const out: Record<string, Channel> = {}
  for (const part of parts) {
    checkTree(part)
    for (const [key, entry] of Object.entries(part)) {
      if (Object.hasOwn(out, key)) throw new RangeError('device.duplicate')
      const pair = key.split('.')
      if (pair.length !== 2 || !pair.every((token) => id.safeParse(token).success))
        throw new RangeError('device.channel')
      out[key] = structuredClone(layout.parse(entry))
    }
  }
  return freeze(out)
}

/** Resolve a dynamic input reference at a named source path without reflecting untrusted text. */
export function source(
  catalog: Catalog,
  kind: string,
  name: string,
  path: (string | number)[] = ['from'],
): Result<string> {
  const key = kind + '.' + name
  if (!id.safeParse(kind).success || !id.safeParse(name).success || !Object.hasOwn(catalog, key))
    return err(
      issue('input.channel', {
        phase: 'validation',
        kind: 'rejection',
        path,
        context: { candidates: Object.keys(catalog).filter((k) => k.split('.')[0] === kind) },
      }),
    )
  return catalog[key].direction === 'output'
    ? err(issue('input.direction', { phase: 'validation', kind: 'rejection', path }))
    : ok(key)
}

/** JSON Schema for references authored in an editor or data document. */
export function references(catalog: Catalog, direction: 'input' | 'output' = 'input') {
  return freeze({
    type: 'string' as const,
    enum: Object.keys(catalog)
      .filter((k) => (catalog[k].direction ?? 'input') === direction)
      .sort(),
  })
}
