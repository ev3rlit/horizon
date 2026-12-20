import { audioForms, musicForms } from '../audio/forms.js'
import { vfxForms } from '../vfx/forms.js'
import { inspectorForms } from '../inspection/forms.js'
import { schemaForms } from '../schemas/forms.js'
import { obstacleForms } from '../physics/schema.js'
import { draftParts, type PartForms } from '../composition/overrides.js'
import { checkTree } from '../declarations.js'
import type { SourcePath } from '../result.js'
import type { Cursor } from './cursor.js'
import { descend } from './suggest.js'

const formsByKind = new Map<string, PartForms>([
  ['controller', obstacleForms],
  ['audioGraph', audioForms],
  ['music', musicForms],
  ['soundtrack', musicForms],
  ['vfx', vfxForms],
  ['vfxSequence', vfxForms],
  ['inspector', inspectorForms],
  ['schemaSet', schemaForms],
])

type Entries = ReturnType<typeof draftParts>['entries']
type Focus = Pick<Cursor, 'root' | 'key' | 'path'>

/** Walk the reverse edges once, including incomplete or cyclic drafts.
 * Recommending any descendant would close a feedback loop. */
function unavailable(entries: Entries, root: unknown, path: SourcePath, dependencies: SourcePath) {
  const part = path.slice(0, -1 - dependencies.length)
  const id = descend(root, [...part, 'id'])
  const edges = new Map<string, string[]>()
  for (const entry of entries) {
    const after = descend(entry.item, dependencies)
    if (!Array.isArray(after)) continue
    for (const predecessor of after) {
      if (typeof predecessor !== 'string') continue
      const next = edges.get(predecessor) ?? []
      next.push(entry.id)
      edges.set(predecessor, next)
    }
  }
  const skip = new Set<string>()
  if (typeof id === 'string') skip.add(id)
  for (const parent of skip) for (const child of edges.get(parent) ?? []) skip.add(child)
  const siblings = descend(root, path.slice(0, -1))
  if (Array.isArray(siblings))
    for (const [i, key] of siblings.entries())
      if (i !== path.at(-1) && typeof key === 'string') skip.add(key)
  return skip
}

export function partLinks({ root, key, path }: Focus): Map<string, SourcePath> | undefined {
  if (key) return
  const kind = descend(root, ['kind'])
  const music = kind === 'music' || kind === 'soundtrack'
  const vfx = kind === 'vfx' || kind === 'vfxSequence'
  const forms = typeof kind === 'string' ? formsByKind.get(kind) : undefined
  if (!forms) return
  const field = path.at(-1)
  const route = kind === 'soundtrack' && path.length === 3 && path[0] === 'outputs' && field === 'name'
  const stem = music && field === 'target' && path.at(-2) === 'fade'
  const input =
    kind === 'audioGraph' &&
    path.at(-3) === 'input' &&
    path.at(-2) === 'inputs' &&
    typeof field === 'number'
  const predecessor = input || (vfx && path.at(-2) === 'after' && typeof field === 'number')
  if (!route && !stem && !predecessor && field !== 'id') return
  const prefix = kind === 'soundtrack' ? ['music'] : kind === 'vfxSequence' ? ['effect'] : []
  const parts = descend(root, [...prefix, 'parts'])
  if (!Array.isArray(parts)) return
  checkTree(parts)
  const { entries, prior } = draftParts(parts, forms, prefix, path)
  if (field === 'id' && !prior) return
  const scope = route ? 'route' : stem ? 'stem' : prior?.scope
  const skip = predecessor
    ? unavailable(entries, root, path, input ? ['input', 'inputs'] : ['after'])
    : undefined
  const reporter = route ? descend(root, ['outputs', path[1], 'entity']) : undefined
  const refs = new Map<string, SourcePath>()
  for (const { item, scope: namespace, id, source } of entries) {
    if (namespace !== scope || skip?.has(id)) continue
    if (input && descend(item, ['kind']) !== 'bus') continue
    if (route) {
      const entity = descend(item, ['entity'])
      if (typeof entity === 'string' && typeof reporter === 'string' && entity !== reporter) continue
    }
    refs.set(id, [...source, 'id'])
  }
  return refs
}
