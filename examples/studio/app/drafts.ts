import { parseWorld, type World } from '../../../packages/engine/src/world'

export interface Draft {
  source: string
  document: World
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function rebaseDraft({ source, document }: Draft, incoming: string) {
  const base = parseWorld(source)
  const next = parseWorld(incoming)
  const conflicts: string[] = []
  const record = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value)
  function mergeValue<T>(key: string, before: T, local: T, file: T) {
    if (equal(local, before)) return file
    if (!equal(file, before) && !equal(file, local)) conflicts.push(key)
    return structuredClone(local)
  }
  function merge<T extends object>(group: string, before: T, local: T, file: T) {
    const keys = new Set([...Object.keys(before), ...Object.keys(local)]) as Set<keyof T>
    for (const key of keys) {
      const path = group + '.' + String(key)
      const a = before[key],
        b = local[key],
        c = file[key]
      // A focus move and an on-disk drainage edit can both survive an HMR
      // update. Tuples, lists and inserted or removed records stay atomic.
      if (record(a) && record(b) && record(c)) merge(path, a, b, c)
      else file[key] = mergeValue(path, a, b, c)
    }
  }
  // Match procedural objects by stable ID so moving or inserting generators
  // on disk cannot move a local height override to an unrelated tower.
  function generators<T extends { id?: string; kind?: string }>(
    key: string,
    before: T[],
    local: T[],
    file: T[],
  ) {
    for (const item of local) {
      const old = before.find((f) => f.id === item.id)
      if (equal(item, old)) continue
      const index = file.findIndex((f) => f.id === item.id)
      const path = key + '.' + item.id
      if (index < 0) {
        if (old) conflicts.push(path)
        file.push(structuredClone(item))
      } else if (!old || old.kind !== file[index].kind || old.kind !== item.kind) {
        file[index] = mergeValue(path, old, item, file[index])!
      } else {
        merge(path, old, item, file[index])
      }
    }
  }
  merge('environment', base.environment, document.environment, next.environment)
  const { passes: basePasses, ...baseRender } = base.render
  const { passes: localPasses, ...localRender } = document.render
  merge('render', baseRender, localRender, next.render)
  if (basePasses || localPasses) {
    const updated = next.render.passes ?? {}
    merge('render.passes', basePasses ?? {}, localPasses ?? {}, updated)
    const entries = Object.entries(updated).filter(([, value]) => value !== undefined)
    if (entries.length) next.render.passes = Object.fromEntries(entries)
    else delete next.render.passes
  }
  merge('terrain', base.terrain, document.terrain, next.terrain)
  if (base.water && document.water && next.water) merge('water', base.water, document.water, next.water)
  else next.water = mergeValue('water', base.water, document.water, next.water)
  next.seed = mergeValue('seed', base.seed, document.seed, next.seed)
  if (document.simulation || base.simulation) {
    const score = mergeValue('simulation', base.simulation, document.simulation, next.simulation)
    if (score) next.simulation = score
    else delete next.simulation
  }
  generators(
    'architecture.features',
    base.architecture.features,
    document.architecture.features,
    next.architecture.features,
  )
  if (document.rocks && !equal(document.rocks, base.rocks))
    generators('rocks', base.rocks ?? [], document.rocks, (next.rocks ??= []))
  if (document.meadows && !equal(document.meadows, base.meadows))
    generators('meadows', base.meadows ?? [], document.meadows, (next.meadows ??= []))
  // Tracks are atomic. A reordered array cannot safely merge by key index.
  next.camera = mergeValue('camera', base.camera, document.camera, next.camera)
  if (document.bookmarks || base.bookmarks)
    next.bookmarks = mergeValue('bookmarks', base.bookmarks, document.bookmarks, next.bookmarks)
  return { world: next, conflicts }
}
