import { z } from 'zod'
import { freeze } from '../declarations.js'
import { errorCode } from '../result.js'
import { gameSchema, id } from '../composition/schema.js'
import type { Part, GamePart, FeatureSource } from '../composition/dsl.js'

const version = z.uint32().positive()
const requirement = z.strictObject({ id: errorCode, version })
export type Requirement = z.infer<typeof requirement>
export const pluginSchema = z.strictObject({
  kind: z.literal('plugins'),
  version: z.literal(1),
  requires: z.array(requirement).min(1).max(256),
})
export type Selection = z.infer<typeof pluginSchema>
export function needs(id: string, version: number): Requirement {
  return freeze(requirement.parse({ id, version }))
}
export const plugins = (...requires: Part<Requirement>[]): Selection =>
  freeze(pluginSchema.parse({ kind: 'plugins', version: 1, requires: requires.flat() }))

const member = z.discriminatedUnion('kind', [
  gameSchema.shape.entities.element,
  gameSchema.shape.systems.element,
])
const part = z.union([
  member,
  gameSchema.shape.relationTypes.unwrap().element,
  gameSchema.shape.queries.unwrap().element,
  gameSchema,
  z.strictObject({ kind: z.literal('override'), item: member }),
])
export const fragmentSchema = z.union([part, z.array(part).max(8192)])
const componentList = z.array(id).max(1024)
const contract = z.strictObject({
  use: errorCode,
  reads: componentList,
  writes: componentList,
  emits: componentList,
  raises: z.array(errorCode).max(1024),
  input: z.record(z.string(), z.json()),
  output: z.literal('game.fragments/1'),
})
export type Contract = z.infer<typeof contract>
const manifestSchema = requirement.extend({
  requires: z.array(requirement).max(256),
  provides: z.array(contract).max(256),
})
export type Manifest = z.infer<typeof manifestSchema>
export const pluginLockSchema = z.strictObject({
  kind: z.literal('plugin.lock'),
  version: z.literal(1),
  packages: z.array(requirement).min(1).max(256),
})
export type PluginLock = z.infer<typeof pluginLockSchema>
type Permission = { kind: 'reads' | 'writes' | 'emits' | 'raises'; names: string[] }
export const reads = (...names: string[]): Permission => ({ kind: 'reads', names })
export const writes = (...names: string[]): Permission => ({ kind: 'writes', names })
export const emits = (...names: string[]): Permission => ({ kind: 'emits', names })
export const raises = (...names: string[]): Permission => ({ kind: 'raises', names })
type Feature = FeatureSource & { readonly declaration: z.ZodType<Part<GamePart>> }
type Registration = { contract: Contract; feature: Feature }
export type Plugin = { manifest: Manifest; registrations: readonly Registration[] }

export function provides(
  use: string,
  feature: Feature,
  ...permissions: Part<Permission>[]
): Registration {
  const access = {
    reads: new Set<string>(),
    writes: new Set<string>(),
    emits: new Set<string>(),
    raises: new Set<string>(),
  }
  for (const { kind, names } of permissions.flat()) for (const name of names) access[kind].add(name)
  const spec = contract.parse({
    use,
    reads: [...access.reads],
    writes: [...access.writes],
    emits: [...access.emits],
    raises: [...access.raises],
    input: feature.declaration.toJSONSchema({ io: 'input' }),
    output: 'game.fragments/1',
  })
  return Object.freeze({
    contract: freeze(spec),
    feature: Object.freeze({
      declaration: feature.declaration,
      ...(feature.sourcePath && { sourcePath: feature.sourcePath }),
    }),
  })
}
/** Only the manifest crosses a process boundary. Bindings are supplied by
 * the trusted host and can never be selected by a source file path. */
export function plugin(
  id: string,
  version: number,
  ...parts: Part<Requirement | Registration>[]
): Plugin {
  const requires: Requirement[] = [],
    registrations: Registration[] = []
  for (const entry of parts.flat()) {
    if ('contract' in entry) registrations.push(entry)
    else requires.push(entry)
  }
  const manifest = manifestSchema.parse({
    id,
    version,
    requires,
    provides: registrations.map((x) => x.contract),
  })
  return Object.freeze({ manifest: freeze(manifest), registrations: Object.freeze(registrations) })
}
