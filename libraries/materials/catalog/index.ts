import {
  materialPalette,
  materialPrimitives,
  type MaterialGraphFile,
} from '@everlight/rendering/material'
import { catalogEntry, type CatalogEntry } from './entries'
import { phDefinitions } from './art'
import { extraDefinitions, extraOptics, extraVariants } from './extra'
export * from './entries'

export function catalogVariants(key: string): readonly string[] {
  const entry = catalogEntry(key)
  return entry.family.startsWith('X') ? extraVariants(entry.id) : Object.keys(entry.colors)
}

/** Every open returns a detached graph. No image, provider callback or hidden seed survives. */
export function openCatalogEntry(key: string, variant?: string): MaterialGraphFile {
  return composeCatalogEntry(catalogEntry(key), variant)
}

/** Close a derived entry using the very same definition builder as a catalog selection. */
export function composeCatalogEntry(entry: CatalogEntry, variant?: string): MaterialGraphFile {
  const key = entry.id
  const extra = entry.family.startsWith('X')
  if (variant !== undefined && !catalogVariants(key).includes(variant))
    throw new RangeError('Invalid variant ' + variant + ' of ' + key)
  const definitions = extra ? extraDefinitions(entry, variant) : phDefinitions(entry)
  const finish = entry.use.split('@')[0]
  const root = definitions.at(-1)!
  const controls: Record<string, number> = {}
  for (const [name, input] of Object.entries(root.inputs)) {
    if (input.kind === 'number' && 'default' in input && input.default !== undefined)
      controls[name] = input.default
  }
  if (!extra && variant) {
    if (!Object.hasOwn(controls, variant)) throw new Error('Missing color control ' + variant)
    controls[variant] = 1
  }
  const file: MaterialGraphFile = {
    kind: 'material.graph',
    version: 1,
    finish,
    definitions,
    catalog: {
      use: entry.use,
      extentM: entry.extentM,
      response: entry.response,
      ...(variant && { variant }),
      ...(extra && { optics: extraOptics(entry.id, variant) }),
    },
    source: {
      kind: 'rendering.source',
      version: 1,
      id: finish,
      bindings: [],
      program: {
        version: 1,
        compose: [
          { use: 'room@1', options: {} },
          {
            use: 'finish@1',
            options: {
              id: finish,
              body: {
                version: 1,
                compose: [{ use: root.use, options: { as: 'material', ...controls } }],
              },
              out: { ref: 'material', port: 'value' },
            },
          },
        ],
      },
    },
  }
  return structuredClone(file)
}

/** The read-only provider owns scale and boundary evidence, even after local parameter edits. */
export function validateCatalogFile(file: MaterialGraphFile) {
  if (!/^catalog\.(ph|x)\./.test(file.finish)) return
  const entry = catalogEntry(file.finish)
  const binding = file.catalog
  if (
    !binding ||
    binding.use !== entry.use ||
    !entry.extentM ||
    !binding.extentM ||
    binding.extentM.some((x, i) => x !== entry.extentM![i]) ||
    (binding.variant !== undefined && !catalogVariants(entry.id).includes(binding.variant)) ||
    JSON.stringify(binding.response) !== JSON.stringify(entry.response)
  ) {
    throw new Error('Unverified catalog binding for ' + file.finish)
  }
  const optics = entry.family.startsWith('X') ? extraOptics(entry.id, binding.variant) : undefined
  if (JSON.stringify(optics) !== JSON.stringify(binding.optics))
    throw new Error('Unverified optical boundary for ' + file.finish)
  if (optics) {
    const finish = file.source.program.compose.find(
      (c) => c.use === 'finish@1' && c.options.id === file.finish,
    )!
    const calls = (finish.options.body as { compose: { use: string }[] }).compose
    const actual = extraDefinitions(entry, binding.variant).at(-1)!.use
    if (calls.length === 1 && calls[0].use !== actual)
      throw new Error('Rebind the optical boundary after replacing the source surface')
  }
}
/** The built-in catalog closes over public primitives only. */
export const catalogHost = {
  validate: validateCatalogFile,
  functions: materialPrimitives,
  palette: materialPalette,
  environment: { 'room@1': '1', 'finish@1': '1' },
} as const
