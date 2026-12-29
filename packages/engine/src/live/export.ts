import { declarationWriter } from '../writing.js'
import { compileGame } from '../composition/index.js'
import { gameSchema, type Game } from '../composition/schema.js'
import { EngineFault } from '../result.js'
import { fail, type LiveOwner, type LiveParams } from './schema.js'

function write(value: unknown, format: 'json' | 'yaml' = 'json') {
  const result = declarationWriter(format)(value)
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
function select(source: Game, roots: string[]) {
  const keys = new Set(roots)
  const entities = source.entities.filter((e) => keys.has(e.id))
  if (!roots.length || entities.length !== roots.length) fail('dependency')
  const partial = entities.length !== source.entities.length
  if (
    partial &&
    (source.systems.length ||
      Object.keys(source).some((k) => !['version', 'entities', 'functions', 'systems'].includes(k)))
  )
    fail('dependency')
  const used = new Set<string>()
  function walk(value: unknown) {
    if (!value || typeof value !== 'object') return
    if (
      'kind' in value &&
      value.kind === 'invoke' &&
      'function' in value &&
      typeof value.function === 'string' &&
      !used.has(value.function)
    ) {
      const name = value.function
      if (!source.functions || !Object.hasOwn(source.functions, name)) fail('dependency')
      used.add(name)
      walk(source.functions[name])
    }
    for (const child of Object.values(value)) walk(child)
  }
  if (partial) {
    // Cross-entity side effects, dynamic sets and global triggers need an explicit whole-game root.
    function local(value: unknown) {
      if (!value || typeof value !== 'object') return
      if (
        'kind' in value &&
        ['query', 'spawn', 'destroy', 'relation', 'send', 'signal'].includes(String(value.kind))
      )
        fail('dependency')
      if ('entity' in value && typeof value.entity === 'string' && value.entity !== '')
        fail('dependency')
      for (const child of Object.values(value)) local(child)
    }
    local(source.entities)
  }
  const { functions, ...rest } = source
  walk({ ...rest, entities })
  const dependencies = Object.keys(functions ?? {}).filter((name) => used.has(name))
  const selected = {
    ...source,
    entities,
    ...(functions && {
      functions: Object.fromEntries(dependencies.map((name) => [name, functions[name]])),
    }),
  }
  try {
    compileGame(selected)
  } catch {
    fail('dependency')
  }
  return { selected, dependencies }
}
/** Capture only the selected declaration graph, or a separate exact-plan checkpoint. */
export function encodeLiveSource(owner: LiveOwner, { format, roots }: LiveParams) {
  if (format === 'checkpoint') {
    if (!owner.checkpoint || owner.kind !== 'game' || roots) fail('unsupported')
    return { text: write(owner.checkpoint()), version: 1 }
  }
  if (!owner.source) fail('unsupported')
  const source = owner.source()
  if (owner.kind === 'game' && ['game.json', 'game.yaml', 'game.ts'].includes(format)) {
    const { selected, dependencies } = select(gameSchema.parse(source), roots ?? [])
    let text = write(selected, format === 'game.yaml' ? 'yaml' : 'json')
    if (format === 'game.ts')
      text = [
        "import { declarationReader } from 'everlight-engine/authoring'",
        "import { compileGame } from 'everlight-engine/composition'",
        '',
        'export const sourceJson: string = ' + JSON.stringify(text),
        'export const plan = () => declarationReader(compileGame).json(sourceJson)',
        'export const create = () => plan().create()',
        '',
      ].join('\n')
    return { text, version: selected.version, roots, dependencies }
  }
  if (format !== owner.kind + '.package' || (roots && (roots.length !== 1 || roots[0] !== owner.id)))
    fail('dependency')
  return { text: typeof source === 'string' ? source : write(source), version: 1, roots: [owner.id] }
}
