import { projectDigest, type ProjectSource } from 'everlight-engine/authoring'
import { EngineFault } from 'everlight-engine/result'
import { wheels } from './wheels'
import { frame } from './frame'
import { power } from './power'
import { body } from './body'
import { fixtures } from './fixtures'
const rolling = [...wheels, ...frame]
const powered = [...rolling, ...power]
const shaped = [...powered, ...body]
const stages = {
  wheels,
  frame: rolling,
  engine: powered,
  body: shaped,
  finish: [...shaped, ...fixtures],
}
export type Stage = keyof typeof stages
const finishes =
  'body dark grille ink steel alloy chrome flute rubber tread rotor brass bulb amber gold red leather saddle thread ivory caliper liner instrument'.split(
    ' ',
  )
const controls = {
  saddleHeight: { label: '시트 높이', type: 'length.mm', min: 760, max: 850, step: 5, default: 790 },
  lampHeight: { label: '전조등 높이', type: 'length.mm', min: 750, max: 890, step: 5, default: 815 },
}
const definitions = (items: typeof wheels) => Object.fromEntries(items.map((g) => [g.id, g.definition]))
const groupsOf = (items: typeof wheels) =>
  items.map(({ id, title, prototype, sites }) => ({ id, title, prototype, sites }))
export function motorcycleProject(stage: Stage = 'wheels') {
  const groups = stages[stage]
  const text = JSON.stringify({
    kind: 'modeling.module',
    version: 1,
    id: 'parts',
    functions: definitions(groups),
  })
  const root = {
    kind: 'modeling.project',
    version: 1,
    id: 'ember',
    seed: 42,
    library: 'workshop@4',
    imports: { parts: './parts.json' },
    lock: {
      vocabulary: 'modeling.standard@1',
      definitions: 'everlight.modeling/4',
      modules: { 'parts.json': projectDigest(text) },
    },
    inputs: controls,
    values: Object.fromEntries(Object.entries(controls).map(([k, c]) => [k, c.default])),
    finishes: Object.fromEntries(finishes.map((binding) => [binding, { binding, version: 1 }])),
    groups: groupsOf(groups),
  }
  return {
    entry: 'ember.json',
    files: [
      { path: 'ember.json', text: JSON.stringify(root, null, 2) },
      { path: 'parts.json', text },
    ],
  }
}
/** Extend a JSON assembly at verified source spans. Keep previous edits and their formatting. */
export function extendMotorcycle(source: ProjectSource, stage: Stage) {
  if (source.root.id !== 'ember') throw Error('live.target')
  const added = stages[stage].filter((g) => !source.root.groups.some((old) => old.id === g.id))
  if (!added.length) throw Error('live.noChange')
  const file = 'parts.json'
  const previous = source.modules[file]?.functions
  if (!previous || added.some((g) => Object.hasOwn(previous, g.id))) throw Error('live.conflict')
  function span(path: string, keys: string[]) {
    const range = source.span(path, keys)
    if (!range.ok) throw new EngineFault(range.error)
    return range.value
  }
  function append(path: string, key: string, extra: object) {
    const range = span(path, [key])
    const offset = range.end.offset - 1
    const json = JSON.stringify(extra)
    return { start: offset, end: offset, expected: json.at(-1), insert: ',' + json.slice(1, -1) }
  }
  function patch(
    path: string,
    edits: { start: number; end: number; expected?: string; insert: string }[],
  ) {
    let text = source.files.find((f) => f.path === path)!.text
    for (const { start, end, expected, insert } of edits.sort((a, b) => b.start - a.start)) {
      if (expected && text[start] !== expected) throw Error('live.conflict')
      text = text.slice(0, start) + insert + text.slice(end)
    }
    return { path, beforeDigest: source.digests[path], text }
  }
  const mod = patch(file, [append(file, 'functions', definitions(added))])
  const lock = span(source.entry, ['lock', 'modules', file])
  const root = patch(source.entry, [
    append(source.entry, 'groups', groupsOf(added)),
    { start: lock.start.offset, end: lock.end.offset, insert: JSON.stringify(projectDigest(mod.text)) },
  ])
  return { changes: [root, mod] }
}
