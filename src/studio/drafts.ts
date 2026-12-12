import { parseWorld, type World } from '../engine/world'

// The source is the last valid file this edit session was based on. Keep it
// separate from the current document so successive saves can be rebased.
export interface Draft {
  source: string
  document: World
}

export function rebaseDraft({ source, document }: Draft, incoming: string) {
  const base = parseWorld(source)
  const next = parseWorld(incoming)
  const conflicts: string[] = []
  // Only these two groups of scalar settings and the shot can be edited in
  // Studio. All procedural parameters come from the newly validated source.
  function merge<T extends object>(group: string, before: T, local: T, file: T) {
    for (const key of Object.keys(local) as (keyof T)[]) {
      if (local[key] === before[key]) continue
      if (file[key] !== before[key] && file[key] !== local[key])
        conflicts.push(group + '.' + String(key))
      file[key] = local[key]
    }
  }
  merge('environment', base.environment, document.environment, next.environment)
  merge('render', base.render, document.render, next.render)

  // A track is one edit unit. Merging key indices would bind poses to the
  // wrong timestamps if one author inserted a key or changed the duration.
  const track = JSON.stringify(document.camera)
  const original = JSON.stringify(base.camera)
  if (track !== original) {
    const changed = JSON.stringify(next.camera)
    if (changed !== original && changed !== track) conflicts.push('camera')
    next.camera = structuredClone(document.camera)
  }
  return { world: next, conflicts }
}
