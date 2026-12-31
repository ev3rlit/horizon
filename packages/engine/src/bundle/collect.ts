import { attempt, type Result, type SourcePath } from '../result.js'
import { compileGameResult } from '../composition/game-compiler.js'
import { isStandard } from '../composition/algebra-ids.js'
import { inspectOperation } from '../operation/catalog.js'
import {
  part,
  copy,
  fail,
  fingerprint,
  parts,
  trusted,
  ref,
  type Edge,
  type Binding,
  type GameSource,
  type Location,
  type OperationSource,
  type Part,
  type Site,
  type Unit,
} from './data.js'

// Object identity is only meaningful inside this trusted compiler. It is never serialized.
const bindings = new WeakMap<Unit, object[]>()
export function sameBindings(a: Unit, b: Unit) {
  const left = bindings.get(a),
    right = bindings.get(b)
  return (
    !!left &&
    !!right &&
    a.revision === b.revision &&
    left.length === right.length &&
    left.every((v, i) => v === right[i])
  )
}
// One ESM export can supply only one host object in a static deployment.
export function checkBindings(units: readonly Unit[]) {
  const exports = new Map<string, { value: object; revision?: string; part: string }>()
  for (const unit of units) {
    const values = bindings.get(unit)!
    for (const [i, [key, binding]] of Object.entries(unit.refs).entries()) {
      const id = binding.module + '#' + binding.name,
        previous = exports.get(id)
      if (previous && (previous.value !== values[i] || previous.revision !== binding.revision))
        fail('conflict', [unit.id, key], { first: previous.part, second: unit.id, binding: id })
      exports.set(id, { value: values[i], revision: binding.revision, part: unit.id })
    }
  }
}
function capture(
  id: string,
  kind: Unit['kind'],
  value: unknown,
  source: OperationSource & GameSource,
  document: unknown,
) {
  if (typeof id !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,127}$/.test(id)) fail('invalid', ['id'])
  const refs: Record<string, Binding> = {},
    options: Record<string, unknown> = {},
    bound: object[] = [],
    uncertain: string[] = []
  for (const name of ['inputs', 'algebra', 'ports', 'processors'] as const) {
    const item = source[name]
    if (!item) continue
    const binding = name === 'inputs' ? source.from : source.bindings?.[name]
    if (!binding) fail('unresolved', [name], { part: id })
    refs[name] = ref(copy(binding))
    if (binding.init === 'unknown') uncertain.push(name)
    bound.push(item)
  }
  for (const name of ['optimize', 'optimizations', 'telemetry'] as const)
    if (source[name] !== undefined) options[name] = copy(source[name])
  const original = copy(value)
  const revision = fingerprint([id, kind, original, document, options, refs, source.revision])
  const sites: Site[] = [],
    edges: Edge[] = []
  const at = (path: SourcePath = [], document = path, calls: SourcePath[] = []): Location => ({
    part: id,
    revision,
    path,
    document,
    calls,
  })
  const edge = (from: string, to: string, reason: string, location: Location, order?: number) =>
    edges.push({ from, to, reason, at: location, ...(order === undefined ? {} : { order }) })
  const site = (
    family: Site['family'],
    name: string,
    version: number,
    host: boolean,
    location: Location,
    parent = 'link',
  ) => {
    const binding = fingerprint([revision, location.document, name, host])
    const index = sites.length
    const node = 'site:' + index
    sites.push({
      family,
      id: name,
      version,
      host,
      at: location,
      binding,
      phase: family === 'port' || family === 'processor' ? 'open' : 'link',
    })
    edge(parent, node, 'bind', location)
    if (family === 'port' || family === 'processor') edge('open', node, 'create', location)
    if (kind === 'operation') edge('replay', node, 'ordered evaluation', location)
  }
  for (const stage of ['link', 'open', 'run', 'replay']) edge('root', stage, stage, at())
  for (const name of Object.keys(refs)) edge('open', 'binding:' + name, 'initialization', at())
  const access = (
    node: string,
    info: { reads?: readonly string[]; writes?: readonly string[]; emits?: readonly string[] },
    location: Location,
  ) => {
    for (const read of info.reads ?? []) edge(node, 'state:' + read, 'read', location)
    for (const write of info.writes ?? []) edge('state:' + write, node, 'writer', location)
    for (const [order, emit] of (info.emits ?? []).entries())
      edge(node, 'emit:' + emit, 'publish', location, order)
  }
  return {
    at,
    edge,
    site,
    access,
    finish(dynamic = false) {
      const unit: Unit = {
        id,
        kind,
        source: original,
        document,
        options,
        revision,
        sites,
        edges,
        refs,
        uncertain,
        dynamic,
      }
      bindings.set(unit, bound)
      return part([unit])
    },
  }
}

/** Capture the dependencies of one trusted operation compilation. Supply named module references for host values. */
export function operation(id: string, value: unknown, source: OperationSource = {}): Result<Part> {
  const linked = inspectOperation(value, source)
  if (!linked.ok) return linked
  return attempt(
    () => {
      const { plan, sites } = linked.value
      const c = capture(id, 'operation', value, source, plan.document)
      for (const [i, s] of sites.entries()) {
        const loc = c.at(s.path, s.document, s.calls)
        c.site(s.family, s.id, s.version, s.host, loc)
        if (s.family === 'port' && s.host && source.ports?.[s.id])
          c.access('site:' + i, source.ports[s.id].dependencies, loc)
      }
      for (const [name, port] of Object.entries(source.ports ?? {})) {
        c.edge('open', 'port:' + name, 'host registration', c.at(['ports', name]))
        c.access('port:' + name, port.dependencies, c.at(['ports', name]))
      }
      return c.finish()
    },
    'compile',
    'bundle.invalid',
  )
}

/** Compile a trusted game once. Collect complete linked rules and sites without creating a simulation. */
export function game(id: string, value: unknown, source: GameSource = {}): Result<Part> {
  const linked = compileGameResult(value, source)
  if (!linked.ok) return linked
  return attempt(
    () => {
      const plan = linked.value
      const c = capture(id, 'game', value, source, plan.ir)
      const location = (path: SourcePath) => {
        const origin = plan.declarationOf(path)
        return c.at(origin.path, path, origin.calls)
      }
      const owners = new Map<string, string>()
      for (const node of plan.graph.nodes) {
        const loc = location(node.path),
          label = 'state:' + node.id
        owners.set(JSON.stringify(node.path), label)
        c.edge('link', label, 'derive', loc)
        for (const input of node.inputs) c.edge(label, 'state:' + input, 'dependency', loc)
      }
      for (const [i, rule] of plan.graph.rules.entries()) {
        const name = 'rule:' + rule.id,
          loc = location(rule.path)
        owners.set(JSON.stringify(rule.path), name)
        const trigger =
          rule.trigger.kind === 'event' ? 'event:' + rule.trigger.name : 'trigger:' + rule.trigger.kind
        c.edge('link', name, 'validate rule', loc, i)
        c.edge('run', trigger, 'trigger', loc)
        c.edge(trigger, name, 'activate', loc, i)
        c.access(name, rule, loc)
        for (const watch of [
          ...(rule.watches ?? []),
          ...(rule.detailReads ?? []),
          ...(rule.relationReads ?? []),
        ])
          c.edge(name, 'state:' + watch, 'observe', loc)
        for (const failure of rule.failures)
          c.edge(name, 'failure:' + rule.id + ':' + failure.code, 'failure', location(failure.path))
        for (const handler of rule.handlers)
          c.edge('failure:' + rule.id + ':' + handler.code, name, 'recover', location(handler.path))
      }
      for (const op of plan.graph.operations) {
        let parent: string | undefined
        for (let i = op.path.length; i > 0 && !parent; i--)
          parent = owners.get(JSON.stringify(op.path.slice(0, i)))
        c.site('call', op.id, op.version, !isStandard(op.id), location(op.path), parent)
      }
      for (const [i, proc] of plan.processors.entries()) {
        const loc = c.at(['processors', i])
        c.site('processor', proc.id, proc.version, true, loc)
        c.edge('open', 'processor:' + proc.id, 'install', loc, i)
        c.access('processor:' + proc.id, proc, loc)
      }
      return c.finish(plan.ir.systems.some((system) => !!system.allowEmpty))
    },
    'compile',
    'bundle.invalid',
  )
}

/** Combine complete roots, retaining each distinct invocation and the first failure. */
export function combine(...inputs: Result<Part>[]): Result<Part> {
  const units = new Map<string, Unit>()
  for (const input of inputs) {
    if (!input.ok) return input
    const checked = attempt(() => {
      for (const u of trusted(parts, input.value).units) {
        const old = units.get(u.id)
        if (old && !sameBindings(old, u))
          fail('conflict', [u.id], { first: old.revision, second: u.revision })
        units.set(u.id, u)
      }
    })
    if (!checked.ok) return checked
  }
  return { ok: true, value: part([...units.values()]) }
}
