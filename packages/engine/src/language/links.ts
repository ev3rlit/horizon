import { descend } from '../declarations.js'
import { fieldSchema, type Component, type EventField } from '../composition/schema.js'
import { changeFields } from '../composition/fields.js'
import { id } from '../identifier.js'
import { allowsPort } from '../composition/ports.js'
import { compileGameResult } from '../composition/game-compiler.js'
import { componentsOf } from '../composition/model.js'
import type { GameGraph } from '../composition/plan.js'
import type { SourcePath } from '../result.js'
import type { Cursor } from './cursor.js'
import { optionLinks, type FeatureLookup } from './feature-links.js'
import { recoveryLinks } from './recovery-links.js'
import { partLinks } from './part-links.js'
import { suggest, type Suggestion } from './suggest.js'

type Focus = Pick<Cursor, 'key' | 'path' | 'root'>
type Reference = {
  paths: Map<string, SourcePath>
  input?: EventField['input']
  key?: boolean
}
function references() {
  const names = new Map<string, Reference>()
  const add = (name: string, path: SourcePath, input?: EventField['input']) => {
    const match = names.get(name) ?? { paths: new Map<string, SourcePath>(), input }
    // The compiler expands each system per matching entity. The source
    // contains one definition, regardless of how many rows match.
    match.paths.set(JSON.stringify(path), path)
    names.set(name, match)
  }
  const fields = (base: SourcePath, values: readonly EventField[], used?: Set<string>) => {
    for (const [i, { id, input }] of values.entries())
      if (!used?.has(id)) add(id, [...base, 'fields', i, 'id'], input)
  }
  return { names, add, fields }
}

function sourcePath(root: unknown, path: SourcePath): SourcePath {
  const kind = descend(root, ['kind'])
  if (kind === 'streaming' && path[0] === 'chunks') return ['chunks', path[1], 'source']
  if (kind === 'everlight.room' || kind === 'everlight.save') return ['snapshot', 'game']
  if (
    kind === 'signals' ||
    kind === 'trials' ||
    kind === 'domain' ||
    kind === 'network' ||
    kind === 'everlight.snapshot'
  )
    return ['game']
  if (path[0] === 'simulation') return ['simulation', 'game']
  return []
}

/** Resolve dictionary keys directly in the authored tree. A partially typed
 * path must not force an expansion or execution of its enclosing rule. */
function modelLinks({ root, path, key }: Focus) {
  const prefix = sourcePath(root, path)
  const field = path.at(-1)
  const parent = path.at(-2)
  const local = path.slice(prefix.length)
  const inGame = prefix.every((token, i) => path[i] === token)
  const types = [...prefix, 'types']
  const refs = references()
  function keys(at: SourcePath) {
    const group = descend(root, at)
    if (!group || Array.isArray(group) || typeof group !== 'object') return
    for (const name of Object.keys(group)) {
      if (!id.safeParse(name).success) continue
      refs.add(name, [...at, name])
      refs.names.get(name)!.key = true
    }
    return refs.names
  }
  function fields(component: unknown, parts: SourcePath) {
    if (typeof component !== 'string') return
    const schema = [...types, component]
    for (const name of parts) schema.push('fields', name)
    return keys([...schema, 'fields'])
  }
  if (inGame && (local[0] === 'entities' || local[0] === 'templates')) {
    if (!key && parent === 'bases' && local.length === 4) return keys([...prefix, 'templates'])
    if (key && local[2] === 'values')
      return local.length === 3 ? keys(types) : fields(local[3], local.slice(4))
    if (!key && field === 'to' && local[2] === 'relations') {
      const entities = descend(root, [...prefix, 'entities'])
      if (Array.isArray(entities))
        for (const [i, e] of entities.entries()) {
          const name = descend(e, ['id'])
          if (typeof name === 'string') refs.add(name, [...prefix, 'entities', i, 'id'])
        }
      return refs.names
    }
  }
  if (key || path.includes('options')) return
  if (
    inGame &&
    ((local[0] === 'templates' && parent === 'components') ||
      (local[0] === 'systems' && parent === 'query') ||
      (local[0] === 'queries' && parent === 'requires') ||
      (local[0] === 'relationTypes' && (parent === 'from' || parent === 'to')))
  )
    return keys(types)
  const base = path.slice(0, parent === 'path' ? -2 : -1)
  const kind = descend(root, [...base, 'kind'])
  if (inGame && kind === 'invoke' && field === 'function') return keys([...prefix, 'functions'])
  if (
    inGame &&
    ((kind === 'relation' && field === 'id') || field === 'relation' || parent === 'include')
  ) {
    const groups = descend(root, [...prefix, 'relationTypes'])
    if (Array.isArray(groups)) {
      for (const [i, item] of groups.entries()) {
        for (const end of ['id', 'inverse']) {
          const name = descend(item, [end])
          if (typeof name === 'string') refs.add(name, [...prefix, 'relationTypes', i, end])
        }
      }
      return refs.names
    }
  }
  if (kind !== 'ref' && kind !== 'related') return
  if (field === 'component' && inGame) return keys(types)
  if (parent === 'path' && typeof field === 'number') {
    const tokens = descend(root, [...base, 'path'])
    if (Array.isArray(tokens))
      return fields(descend(root, [...base, 'component']), tokens.slice(0, field))
  }
}

function inRule(path: SourcePath, game: SourcePath) {
  const start = game.length
  return (
    game.every((key, i) => path[i] === key) &&
    (path[start] === 'entities' || path[start] === 'systems') &&
    typeof path[start + 1] === 'number' &&
    path[start + 2] === 'rules' &&
    typeof path[start + 3] === 'number' &&
    path[start + 4] === 'effects'
  )
}

/** Walk outward only through containing effect lists. An initializer runs
 * before its own binding exists. A sibling block never appears on this path. */
function effectOrigins(root: unknown, path: SourcePath) {
  const game = sourcePath(root, path)
  const inFunction = game.every((key, i) => path[i] === key) && path[game.length] === 'functions'
  if ((!inRule(path, game) && !inFunction) || path.includes('options')) return
  if (path.at(-1) !== 'id' || descend(root, [...path.slice(0, -1), 'kind']) !== 'local')
    return recoveryLinks(root, path)
  const names = new Map<string, SourcePath>()
  for (let i = path.length - 2; i > game.length + 4; i--) {
    if (path[i] !== 'effects' || typeof path[i + 1] !== 'number') continue
    const owner = path.slice(0, i)
    const block = descend(root, owner)
    if (descend(block, ['kind']) !== 'withValue') continue
    const key = id.safeParse(descend(block, ['id']))
    if (key.success && !names.has(key.data)) names.set(key.data, [...owner, 'id'])
  }
  // Inside a definition, parameters and supplied arguments are also in scope.
  if (inFunction && path[game.length + 2] === 'body') {
    const owner = path.slice(0, game.length + 2)
    const parameters = descend(root, [...owner, 'parameters'])
    if (Array.isArray(parameters))
      for (const [i, item] of parameters.entries()) {
        const key = id.safeParse(item)
        if (key.success && !names.has(key.data)) names.set(key.data, [...owner, 'parameters', i])
      }
    const bound = descend(root, [...owner, 'bound'])
    if (bound && typeof bound === 'object' && !Array.isArray(bound))
      for (const name of Object.keys(bound))
        if (id.safeParse(name).success && !names.has(name)) names.set(name, [...owner, 'bound', name])
  }
  return Array.from(names, ([name, path]) => ({ name, path }))
}

/** Resolve the enclosing event directly. The effect being edited is incomplete,
 * so it must not be sent to a compiler or a registered operation. */
function localFields({ path, root }: Focus, lookup?: FeatureLookup) {
  if (descend(root, [...path.slice(0, -1), 'kind']) !== 'payload') return
  const composed = path[0] === 'compose' && typeof path[1] === 'number' && path[2] === 'options'
  const start = composed ? 3 : 0
  if (path.includes('options', start)) return
  const kind = composed
    ? lookup?.(descend(root, ['compose', path[1], 'use']))?.kind
    : descend(root, ['kind'])
  let trigger: SourcePath
  if (kind === 'playhead') {
    const control = path.slice(0, start + 2)
    if (
      path[start] !== 'controls' ||
      path[start + 2] !== 'seconds' ||
      descend(root, [...control, 'kind']) !== 'seek'
    )
      return
    trigger = [...control, 'trigger']
  } else {
    if (composed) return
    const prefix = sourcePath(root, path)
    if (!inRule(path, prefix)) return
    trigger = [...path.slice(0, prefix.length + 4), 'trigger']
  }
  const type = descend(root, [...trigger, 'kind'])
  if (type === 'changed') {
    const refs = references()
    for (const field of changeFields) refs.add(field.id, [...trigger, 'source', 'component'])
    return refs.names
  }
  if (type !== 'event') return
  const fields = fieldSchema
    .array()
    .max(32)
    .safeParse(descend(root, [...trigger, 'fields']))
  if (!fields.success) return
  const refs = references()
  refs.fields(trigger, fields.data)
  return refs.names
}

function grantTargets({ root, path }: Focus) {
  const refs = references()
  const peer = descend(root, ['grants', path[1], 'peer'])
  const assigned = new Set<unknown>()
  const grants = descend(root, ['grants'])
  if (peer && Array.isArray(grants))
    for (const [i, g] of grants.entries())
      if (i !== path[1] && descend(g, ['peer']) === peer) assigned.add(descend(g, ['action']))
  const commands = descend(root, ['commands'])
  if (Array.isArray(commands))
    for (const [i, op] of commands.entries()) {
      const name = descend(op, ['id'])
      if (typeof name === 'string' && !assigned.has(name)) refs.add(name, ['commands', i, 'id'])
    }
  return refs.names
}

// Every body on a sweep layer can be the first hit. Intersect their
// routes in one pass, keeping each definition on that layer navigable.
function sweepFilter(root: unknown, layer: unknown, graph: GameGraph) {
  const bodies = descend(root, ['bodies'])
  const targets = new Set<string>()
  if (Array.isArray(bodies))
    for (const body of bodies) {
      const id = descend(body, ['entity'])
      if (descend(body, ['layer']) === layer && typeof id === 'string') targets.add(id)
    }
  const receivers = new Map<string, Set<string>>()
  for (const { trigger, entity } of graph.rules) {
    if (trigger.kind !== 'event' || !targets.has(entity)) continue
    const names = receivers.get(trigger.name) ?? new Set<string>()
    names.add(entity)
    receivers.set(trigger.name, names)
  }
  return (id: string, name: string) => targets.has(id) && receivers.get(name)?.size === targets.size
}

// Every additional input is a full signal pipeline, including further branches.
// Stop at the exact reference so field declarations cannot introduce links.
function signalOutlet(path: SourcePath) {
  if (path[2] !== 'signal') return false
  let i = 3
  while (
    path[i] === 'steps' &&
    typeof path[i + 1] === 'number' &&
    (path[i + 2] === 'z' ||
      path[i + 2] === 'other' ||
      path[i + 2] === 'weight' ||
      path[i + 2] === 'driver')
  )
    i += 3
  return path[i] === 'source' && path[i + 1] === 'ref' && path.length === i + 3
}

// The first clip declares the channel contract. Never compile an incomplete
// sibling just to complete a name or jump back to its declaration.
function blendChannels({ key, path: absolute, root }: Focus, prefix: SourcePath = []) {
  const path = absolute.slice(prefix.length)
  if (
    key ||
    path.length !== 6 ||
    path[0] !== 'stops' ||
    typeof path[1] !== 'number' ||
    path[1] === 0 ||
    path[2] !== 'clip' ||
    path[3] !== 'channels' ||
    typeof path[4] !== 'number' ||
    path[5] !== 'id'
  )
    return
  const source: SourcePath = [...prefix, 'stops', 0, 'clip', 'channels']
  const first = descend(root, source)
  const here = descend(root, [...prefix, ...path.slice(0, 4)])
  if (!Array.isArray(first) || !Array.isArray(here) || first.length > 128 || here.length > 128) return
  const used = new Set(here.map((row, i) => (i === path[4] ? undefined : descend(row, ['id']))))
  const refs = references()
  for (const [i, row] of first.entries()) {
    const name = descend(row, ['id'])
    if (typeof name === 'string' && !used.has(name) && id.safeParse(name).success)
      refs.add(name, [...source, i, 'id'])
  }
  return refs.names
}

// A half-written skeleton still has enough information for exact links.
// Walk the children by index so even duplicate names and cycles terminate.
function jointTable(root: unknown, prefix: SourcePath) {
  const base = [...prefix, 'joints']
  const rows = descend(root, base)
  if (!Array.isArray(rows) || rows.length > 512) return
  const names = rows.map((row) => descend(row, ['id']))
  const parents = rows.map((row) => descend(row, ['parent']))
  const children = new Map<unknown, number[]>()
  for (const [i, parent] of parents.entries()) {
    if (typeof parent !== 'string') continue
    const group = children.get(parent) ?? []
    group.push(i)
    children.set(parent, group)
  }
  return {
    names,
    children: (i: number) => children.get(names[i]) ?? [],
    subtree(starts: number[]) {
      const blocked = new Set(starts)
      for (const i of blocked) for (const child of children.get(names[i]) ?? []) blocked.add(child)
      return blocked
    },
    select(accept: (i: number, parent: unknown) => boolean) {
      const refs = references()
      for (const [i, name] of names.entries())
        if (typeof name === 'string' && id.safeParse(name).success && accept(i, parents[i]))
          refs.add(name, [...base, i, 'id'])
      return refs.names
    },
  }
}

function constraintReferences({ root, path }: Focus) {
  const [, index, slot, key] = path
  if (typeof index !== 'number' || index >= 128) return
  const base = path.slice(0, 2)
  if (
    slot === 'projection' &&
    key === 'clearance' &&
    path.length === 5 &&
    path[4] === 'id' &&
    descend(root, [...base, slot, 'kind']) === 'projectOn'
  )
    return driveReferences(root, path, 'length')
  const table = jointTable(root, ['skeleton'])
  if (!table) return
  const start = descend(root, [...base, 'chain', 'root'])
  if (slot === 'target' && path.length === 3) {
    const blocked = table.subtree(table.names.flatMap((name, i) => (name === start ? [i] : [])))
    return table.select((i) => !blocked.has(i))
  }
  if (slot !== 'chain' || path.length !== 4) return
  if (key === 'root')
    return table.select((i) => table.children(i).some((j) => table.children(j).length > 0))
  if (key === 'hinge')
    return table.select((i, parent) => parent === start && table.children(i).length > 0)
  if (key === 'tip') {
    const hinge = descend(root, [...base, 'chain', 'hinge'])
    return table.select((_, parent) => parent === hinge)
  }
}

function jointReferences(focus: Focus, rig: boolean) {
  const { key, path, root } = focus
  if (key) return
  if (rig && path[0] === 'motion' && descend(root, ['motion', 'kind']) === 'blendTree')
    return blendChannels(focus, ['motion'])
  const prefix: SourcePath = rig ? ['skeleton'] : []
  if (rig && path[0] === 'constraints') return constraintReferences(focus)
  if (rig && path[0] !== 'skeleton') return
  const local = path.slice(prefix.length)
  const [group, index, slot] = local
  if (group !== 'joints' || typeof index !== 'number') return
  if (slot === 'parent' && local.length === 3) {
    const table = jointTable(root, prefix)
    if (!table) return
    const blocked = table.subtree([index])
    return table.select((i) => !blocked.has(i))
  }
  if (
    !rig ||
    slot !== 'steps' ||
    typeof local[3] !== 'number' ||
    local[4] !== 'value' ||
    local[5] !== 'id' ||
    local.length !== 6
  )
    return
  const op = descend(root, [...path.slice(0, -2), 'kind'])
  if (op === 'slide' || op === 'turn')
    return driveReferences(root, path, op === 'turn' ? 'angle' : 'length')
}

function driveReferences(root: unknown, path: SourcePath, dimension: 'angle' | 'length') {
  const base = path.slice(0, -1)
  if (descend(root, [...base, 'kind']) !== 'drive') return
  const expected = descend(root, [...base, 'unit'])
  const length = descend(root, ['skeleton', 'space', 'unit'])
  const refs = references()
  const label = descend(root, ['motion', 'kind'])
  const stops = descend(root, ['motion', 'stops'])
  const groups: SourcePath[] =
    label === 'clip'
      ? [['motion', 'channels']]
      : label === 'blendTree' && Array.isArray(stops) && stops.length <= 128
        ? stops.map((_, i) => ['motion', 'stops', i, 'clip', 'channels'])
        : []
  // All stops must offer exactly one matching channel in the same unit.
  // Invalid siblings remain editable without supplying a misleading binding.
  const units = new Map<string, unknown>()
  for (const [i, source] of groups.entries()) {
    const channels = descend(root, source)
    if (!Array.isArray(channels) || channels.length > 128) {
      refs.names.clear()
      break
    }
    const seen = new Set<string>()
    for (const [j, c] of channels.entries()) {
      const name = descend(c, ['id'])
      if (typeof name !== 'string' || !id.safeParse(name).success || (i > 0 && !refs.names.has(name)))
        continue
      if (seen.has(name)) {
        refs.names.delete(name)
        continue
      }
      seen.add(name)
      const unit = descend(c, ['track', 'unit'])
      if (
        (i > 0 && units.get(name) !== unit) ||
        (expected && unit !== expected) ||
        (dimension === 'angle' ? unit !== 'deg' && unit !== 'rad' : unit !== length)
      )
        continue
      units.set(name, unit)
      refs.add(name, [...source, j, 'id'])
    }
    for (const [name, ref] of refs.names) if (ref.paths.size !== i + 1) refs.names.delete(name)
  }
  return refs.names
}

/** A single binding table serves completion and navigation. Outside an
 * effect, link only the independent game subtree, never the unfinished
 * event, command, recording, body or deferred asset. */
export function links(focus: Focus, lookup?: FeatureLookup) {
  const { key, path, root } = focus
  const kind = descend(root, ['kind'])
  const field = path.at(-1)
  if (kind === 'modeling.project' || kind === 'modeling.module') {
    const refs = references()
    const fn = path[0] === 'functions' && typeof path[1] === 'string' ? path.slice(0, 2) : []
    const names = (base: SourcePath) => {
      const record = descend(root, base)
      if (!record || typeof record !== 'object') return
      for (const name of Object.keys(record)) {
        refs.add(name, [...base, name])
        refs.names.get(name)!.key = true
      }
    }
    if ((!key && field === 'input') || (key && path[0] === 'values' && path.length === 1))
      names([...fn, 'inputs'])
    else if (!key && (field === 'ref' || (field === 0 && path.at(-2) === 'get'))) names([...fn, 'let'])
    else if (!key && field === 'call') names(['functions'])
    else if (!key && field === 'role') names(['finishes'])
    else return
    return refs.names
  }
  const model = modelLinks(focus)
  if (model) return model
  const origins =
    (lookup && optionLinks(focus, lookup)) ??
    (!key && (field === 'id' || field === 'code') ? effectOrigins(root, path) : undefined)
  if (origins) {
    const refs = references()
    for (const { name, path } of origins) refs.add(name, path)
    return refs.names
  }
  const parts = partLinks(focus)
  if (parts) {
    const refs = references()
    for (const [name, source] of parts) refs.add(name, source)
    return refs.names
  }
  if (kind === 'blendTree') return blendChannels(focus)
  if (kind === 'skeleton' || kind === 'rig') return jointReferences(focus, kind === 'rig')
  if (!key && field === 'field') return localFields(focus, lookup)
  const host = kind === 'domain' || kind === 'network'
  if (!key && kind === 'network' && path[0] === 'grants' && path.length === 3 && field === 'action')
    return grantTargets(focus)
  const command = host && path[0] === 'commands'
  const exposed =
    !key && command && path.length === 6 && path[2] === 'input' && path[3] === 'fields' && field === 'id'
  const base = path.slice(0, -1)
  const recording =
    kind === 'trials' &&
    base[0] === 'runs' &&
    base[2] === 'recording' &&
    base[3] === 'inputs' &&
    base.length === 5
  const world = base[0] === 'simulation' && base[1] === 'inputs' && base.length === 3
  const input = recording || world || (command && base.length === 2)
  const body =
    !key &&
    field === 'entity' &&
    ((kind === 'streaming' && path[0] === 'chunks' && path[2] === 'bodies' && path.length === 5) ||
      (host && path[0] === 'bodies' && path.length === 3))
  const binding = kind === 'signals' && path[0] === 'bindings'
  const inlet = binding && path[2] === 'target' && path[3] === 'ref' && path.length === 5
  const outlet = binding && signalOutlet(path)
  const signal =
    !key &&
    (field === 'entity' || field === 'component') &&
    (inlet ||
      outlet ||
      (kind === 'trials' && path[0] === 'signals' && path.length === 3) ||
      (host && path[0] === 'bindings' && path[2] === 'source' && path.length === 4) ||
      (kind === 'network' && path[0] === 'fields' && path[2] === 'signal' && path.length === 4) ||
      (path[0] === 'simulation' && path[1] === 'bindings' && path[3] === 'source' && path.length === 5))
  const keys = input && key && field === 'value'
  const route = input && !key && (field === 'event' || field === 'entity')
  if (!body && !signal && !route && !keys && !exposed) return
  const prefix = sourcePath(root, path)
  const source = descend(root, prefix)
  if (!source || typeof source !== 'object' || 'kind' in source) return
  const game = compileGameResult(source)
  if (!game.ok) return
  const { ir, graph } = game.value
  const refs = references()
  const sibling = (name: string) => descend(root, [...(exposed ? path.slice(0, 2) : base), name])
  const entity = sibling('entity')
  const component = sibling('component')
  const ids = new Map<string, SourcePath>()
  const eligible = (column: Component) =>
    (!inlet || (column.kind !== 'derive' && allowsPort(column.port, 'input'))) &&
    (!outlet || allowsPort(column.port, 'output'))
  for (const [i, item] of ir.entities.entries()) {
    const start = [...prefix, 'entities', i]
    const components = signal ? componentsOf(ir, item) : item.components
    if (route && field === 'entity') ids.set(item.id, [...start, 'id'])
    if (
      body ||
      (signal &&
        field === 'entity' &&
        components.some((x) => eligible(x) && (!component || x.id === component)))
    )
      refs.add(item.id, [...start, 'id'])
    if (signal && field === 'component' && (!entity || item.id === entity))
      for (const [j, column] of components.entries()) {
        if (!eligible(column)) continue
        if (column.kind === 'data') {
          refs.add(column.id, [...prefix, 'types', column.id])
          refs.names.get(column.id)!.key = true
        } else refs.add(column.id, [...start, 'components', j, 'id'])
      }
  }
  if (body || signal) return refs.names
  const onLayer =
    command && sibling('kind') === 'sweep' ? sweepFilter(root, sibling('layer'), graph) : undefined
  const event = sibling('event')
  const used = new Set<string>()
  if (exposed) {
    const publicFields = descend(root, path.slice(0, 4))
    if (Array.isArray(publicFields))
      for (const [i, item] of publicFields.entries()) {
        const name = descend(item, ['id'])
        if (i !== path[4] && typeof name === 'string') used.add(name)
      }
  }
  for (const rule of graph.rules) {
    if (rule.trigger.kind !== 'event') continue
    if (onLayer && !onLayer(rule.entity, rule.trigger.name)) continue
    const matchesTarget = !entity || entity === rule.entity
    const matchesEvent = !event || event === rule.trigger.name
    const trigger = [...prefix, ...rule.path, 'trigger']
    if (route && field === 'entity' && matchesEvent) refs.add(rule.entity, ids.get(rule.entity)!)
    if (route && field === 'event' && matchesTarget) refs.add(rule.trigger.name, [...trigger, 'name'])
    if ((keys || exposed) && matchesTarget && event === rule.trigger.name && rule.trigger.fields)
      refs.fields(trigger, rule.trigger.fields, used)
  }
  return refs.names
}

export function linkedSuggestions(
  point: Cursor,
  json: boolean,
  lookup?: FeatureLookup,
): Suggestion[] | undefined {
  const names = links(point, lookup)
  if (!names) return
  const local = { ...point, path: [], root: descend(point.root, point.path) }
  if (point.key) {
    const properties = Object.fromEntries(
      [...names].map(([name, { input }]) => [
        name,
        input ? { type: input.kind, minimum: input.min, maximum: input.max } : {},
      ]),
    )
    return suggest({ properties, required: Object.keys(properties) }, local, json)
  }
  const items = suggest({ enum: [...names.keys()] }, local, json)
  for (const item of items) {
    const range = names.get(item.label)?.input
    if (range) item.detail = range.kind + ' ≥ ' + range.min + ' ≤ ' + range.max
  }
  return items
}
