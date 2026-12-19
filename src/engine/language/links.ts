import { compileGameResult } from '../composition/simulation.js'
import type { Cursor } from './cursor.js'
import { descend } from './suggest.js'

/** The marker is in a reference outside the game. Link only its independent
 * game subtree, never the incomplete recording, body, or external asset. */
export function linkedNames({ key, path, root }: Cursor) {
  if (key) return
  const field = path.at(-1)
  if (field !== 'entity' && field !== 'component' && field !== 'event') return
  const kind = descend(root, ['kind'])
  const signal = kind === 'trials' && path[0] === 'signals' && path.length === 3
  const input =
    kind === 'trials' &&
    path[0] === 'runs' &&
    path[2] === 'recording' &&
    path[3] === 'inputs' &&
    path.length === 6
  const body =
    kind === 'streaming' &&
    path[0] === 'chunks' &&
    path[2] === 'bodies' &&
    path.length === 5 &&
    field === 'entity'
  if (!signal && !input && !body) return
  const source = descend(root, body ? ['chunks', path[1], 'source'] : ['game'])
  if (!source || typeof source !== 'object' || 'kind' in source) return
  const game = compileGameResult(source)
  if (!game.ok) return
  const { ir, graph } = game.value
  if (body) return ir.entities.map((x) => x.id)
  const selected = (sibling: string) => descend(root, [...path.slice(0, -1), sibling])
  const names = new Set<string>()
  if (signal && field !== 'event') {
    const entity = selected('entity'),
      component = selected('component')
    for (const column of graph.columns) {
      if (field === 'entity' && (!component || component === column.component)) {
        for (const id of column.entities) names.add(id)
      }
      if (field === 'component' && (!entity || column.entities.some((id) => id === entity)))
        names.add(column.component)
    }
  }
  if (input && field !== 'component') {
    const entity = selected('entity'),
      event = selected('event')
    for (const rule of graph.rules) {
      if (rule.trigger.kind !== 'event') continue
      if (field === 'entity' && (!event || event === rule.trigger.name)) names.add(rule.entity)
      if (field === 'event' && (!entity || entity === rule.entity)) names.add(rule.trigger.name)
    }
  }
  return [...names]
}
