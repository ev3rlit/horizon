import { freeze, checkTree } from '../declarations.js'
import { attempt, err, issue, ok, type Result } from '../result.js'
import { sameBindings, checkBindings } from './collect.js'
import { builtins } from '../operation/catalog.js'
import { standardAlgebra } from '../composition/algebra.js'
import { kernels } from '../operation/kernels.js'
import type { Defaults } from './operation.js'
import {
  copy,
  fail,
  fingerprint,
  identity,
  key,
  parts,
  plans,
  ref,
  signed,
  trusted,
  type Catalog,
  type Choice,
  type Edge,
  type Location,
  type Part,
  type Plan,
  type Provider,
  type Reason,
  type Site,
  type Target,
  type Unit,
} from './data.js'

const standard: Provider[] = builtins.map(({ family, id, version, group, name }) => ({
  family,
  id,
  version,
  group,
  entry: { module: 'everlight-engine/bundle/' + group, name },
  contract:
    family === 'port'
      ? kernels[id].kind + ':' + kernels[id].arity
      : JSON.stringify(standardAlgebra.resolve(id)!.parameters),
  package: 'everlight-engine',
  release: '0.2.0',
  integrity: fingerprint([family, id, version, group, name]),
  conditions: [],
  init: 'pure',
}))
/** Build a catalog from trusted registrations and the host's installed extension descriptors. */
export function catalog(extensions: readonly Provider[] = [], revision = ''): Catalog {
  const providers = [...standard, ...copy(extensions)]
  return freeze({ providers, revision: fingerprint([revision, providers]) })
}
/** Configure a fixed, sealed deployment by default. All options are detached from callers. */
export function target(input: Partial<Target> = {}): Target {
  checkTree(input, 2000000, 128)
  const { scope, ...rest } = input
  const platform = input.platform ?? 'browser'
  return freeze({
    mode: 'selected' as const,
    interface: 'sealed' as const,
    platform,
    strict: false,
    conditions: [platform, 'import'],
    events: [],
    observations: [],
    routes: [],
    ...copy(rest),
    scope:
      scope?.kind === 'finite'
        ? { kind: 'finite' as const, alternatives: scope.alternatives.map((p) => trusted(parts, p)) }
        : copy(scope ?? { kind: 'fixed' as const }),
  })
}

function origin(unit: Unit): Location {
  return { part: unit.id, revision: unit.revision, path: [], document: [], calls: [] }
}
function graph(units: readonly Unit[], config: Target) {
  const edges: Edge[] = [],
    roots: string[] = [],
    labels = new Map<string, Unit>()
  for (const u of units) {
    labels.set(u.id, u)
    roots.push(u.id + ':root')
    for (const edge of u.edges)
      edges.push({ ...edge, from: u.id + ':' + edge.from, to: u.id + ':' + edge.to })
  }
  for (const [i, r] of config.routes.entries()) {
    const from = labels.get(r.emitter)
    if (!from || !labels.has(r.receiver)) fail('invalid', ['routes', i])
    edges.push({
      from: r.emitter + ':emit:' + r.output,
      to: r.receiver + ':event:' + r.input,
      reason: 'host.' + r.delivery,
      at: origin(from),
      order: i,
    })
  }
  for (const { part, name } of config.events) {
    if (!labels.has(part)) fail('invalid', ['events', part])
    roots.push(part + ':event:' + name)
  }
  for (const o of config.observations) {
    const u = labels.get(o.part)
    if (!u) fail('invalid', ['observations', o.part])
    const from = o.part + ':observe:' + o.kind + ':' + o.subject
    roots.push(from)
    edges.push({ from, to: o.part + ':state:' + o.subject, reason: o.clock, at: origin(u) })
  }
  const outgoing = new Map<string, string[]>(),
    parents = new Map<string, string[]>()
  for (const { from, to } of edges) {
    if (!outgoing.has(from)) outgoing.set(from, [])
    if (!parents.has(to)) parents.set(to, [])
    outgoing.get(from)!.push(to)
    parents.get(to)!.push(from)
  }
  // Each vertex enters the queue once even if an event is routed back to its origin.
  const queue = [...new Set(roots)].sort(),
    prev = new Map<string, string>(queue.map((v) => [v, '']))
  for (let i = 0; i < queue.length; i++) {
    const from = queue[i]
    for (const to of outgoing.get(from) ?? [])
      if (!prev.has(to)) {
        prev.set(to, from)
        queue.push(to)
      }
  }
  function witness(node: string) {
    const path: string[] = []
    while (node) {
      path.push(node)
      node = prev.get(node) ?? ''
    }
    return path.reverse()
  }
  return { roots, edges, parents, witness, reachable: (name: string) => prev.has(name) }
}

function resolve(
  site: Site,
  unit: Unit,
  registered: readonly Provider[],
  available: readonly Provider[],
): Provider {
  const binding =
    unit.refs[site.family === 'port' ? 'ports' : site.family === 'processor' ? 'processors' : 'algebra']
  const matching = available.filter(
    (p) =>
      p.family === site.family && p.id === site.id && (!site.host || p.package !== 'everlight-engine'),
  )
  if (
    !matching.length &&
    site.host &&
    binding &&
    !registered.some(
      (p) => p.family === site.family && p.id === site.id && p.package !== 'everlight-engine',
    )
  ) {
    return {
      id: site.id,
      version: site.version,
      family: site.family as Provider['family'],
      entry: binding,
      group: 'host',
      package: binding.module,
      release: binding.revision ?? unit.revision,
      integrity: binding.revision ?? unit.revision,
      init: binding.init ?? 'ordered',
      contract: site.family,
      conditions: [],
    }
  }
  const candidates = new Map(
    matching.filter((p) => p.version === site.version).map((p) => [identity(p), p]),
  )
  const ctx = { part: unit.id, id: site.id, version: String(site.version) }
  if (candidates.size !== 1)
    fail(candidates.size ? 'ambiguous' : matching.length ? 'version' : 'missing', site.at.path, ctx)
  const p = [...candidates.values()][0]
  if (
    site.host &&
    (!binding ||
      binding.module !== p.entry.module ||
      binding.name !== p.entry.name ||
      (binding.revision && binding.revision !== p.integrity))
  )
    fail('mismatch', site.at.path, ctx)
  if (!site.host && !standard.some((x) => identity(x) === identity(p)))
    fail('mismatch', site.at.path, ctx)
  return p
}

/** Compute the closed set of required bindings for each revision from checked, complete roots. */
export function plan(input: Part, config: Target, registry: Catalog = catalog()): Result<Plan> {
  return attempt(
    () => {
      const first = trusted(parts, input),
        t = target(config)
      if (
        !['selected', 'full'].includes(t.mode) ||
        !['fixed', 'open', 'finite'].includes(t.scope.kind) ||
        !['sealed', 'public'].includes(t.interface) ||
        !['node', 'browser', 'worker'].includes(t.platform)
      )
        fail('invalid', ['target'])
      if (t.host) ref(t.host)
      const { providers: candidates, revision: catalogRevision } = copy(registry)
      for (const item of candidates) {
        ref(item.entry)
        if (
          !['call', 'port', 'processor'].includes(item.family) ||
          !['ordered', 'unknown', 'pure'].includes(item.init) ||
          !Number.isSafeInteger(item.version) ||
          item.version < 1 ||
          ![item.id, item.group, item.package, item.release, item.integrity, item.contract].every(
            (v) => typeof v === 'string' && v.length,
          ) ||
          !Array.isArray(item.conditions) ||
          !item.conditions.every((c) => typeof c === 'string')
        )
          fail('invalid', ['providers', item.id])
      }
      const available = candidates.filter((p) => p.conditions.every((c) => t.conditions.includes(c)))
      const alternatives = t.scope.kind === 'finite' ? t.scope.alternatives : []
      const unique = new Map<string, Part>()
      for (const item of [first, ...alternatives]) {
        const previous = unique.get(item.revision)
        if (previous && item.units.some((u, i) => !sameBindings(u, previous.units[i])))
          fail('conflict', ['scope', item.revision])
        unique.set(item.revision, item)
      }
      checkBindings([...unique.values()].flatMap((item) => item.units))
      const required = new Map<string, Provider>(),
        kept: Reason[] = [],
        unknown: string[] = [],
        edges: Edge[] = [],
        roots: string[] = []
      const variants = [...unique.values()].map(({ revision, units }) => {
        const g = graph(units, t)
        edges.push(...g.edges)
        roots.push(...g.roots)
        const choices: Choice[] = units.map((u) => {
          const selected = new Map<string, Provider>()
          const reasons = new Set(u.uncertain)
          const keep = (p: Provider) => {
            if (p.init === 'unknown') reasons.add(p.id)
            required.set(identity(p), p)
            selected.set(identity(p), p)
          }
          for (const [index, s] of u.sites.entries()) {
            const node = u.id + ':site:' + index
            if (!g.reachable(node)) fail('mismatch', s.at.path, { site: s.id })
            const provider = s.family === 'direct' ? undefined : resolve(s, u, candidates, available)
            if (provider) keep(provider)
            kept.push({
              part: u.id,
              key: key(s),
              phase: s.phase,
              origin: s.at,
              parents: g.parents.get(node) ?? [],
              witness: g.witness(node),
              provider,
              reason: s.family === 'direct' ? 'evaluator' : s.host ? 'host' : 'linked',
            })
          }
          for (const [name, r] of Object.entries(u.refs))
            kept.push({
              part: u.id,
              key: r.module + '#' + r.name,
              phase: 'host',
              origin: origin(u),
              reason: 'binding',
              witness: g.witness(u.id + ':binding:' + name),
              parents: [u.id + ':open'],
            })
          for (const reason of reasons) {
            if (t.strict) fail('unresolved', [u.id, reason])
            unknown.push(u.id + ':' + reason)
          }
          const full =
            t.mode === 'full' ||
            t.scope.kind === 'open' ||
            (u.kind === 'game' && t.interface === 'public') ||
            reasons.size > 0
          if (full) {
            for (const p of standard) {
              if ((u.kind === 'game' && p.family === 'port') || selected.has(identity(p))) continue
              const entry = available.find((a) => identity(a) === identity(p))
              if (!entry) fail('missing', [u.id, p.id])
              keep(entry)
              kept.push({
                part: u.id,
                key: key(p),
                phase: 'link',
                origin: origin(u),
                parents: [u.id + ':root'],
                witness: [u.id + ':root', key(p)],
                provider: entry,
                reason: reasons.size ? 'unresolved' : t.mode === 'full' ? 'full' : 'open',
              })
            }
          }
          return { unit: u, providers: [...selected.values()], full }
        })
        return { revision, choices }
      })
      const providers = [...required.values()]
      if (t.host)
        kept.push({
          key: t.host.module + '#' + t.host.name,
          part: 'host',
          phase: 'host',
          reason: 'direct',
          parents: [],
          witness: ['host', t.host.module],
          origin: {
            part: 'host',
            revision: t.revision ?? fingerprint(t.host),
            path: [],
            document: [],
            calls: [],
          },
        })
      const hash = fingerprint([t, catalogRevision, candidates, variants.map((v) => v.revision)])
      const report = signed({
        version: 1,
        status: 'pending',
        target: { ...t, scope: t.scope.kind },
        fingerprint: hash,
        roots,
        edges,
        kept,
        unknown,
        removed: standard
          .filter((p) => !required.has(identity(p)))
          .map((p) => ({ key: key(p), entry: p.entry, reason: 'unreachable', absentInOutput: null })),
        artifacts: { files: [], external: [], assets: [], js: null, gzip9: null },
      })
      const output = freeze({ fingerprint: hash, target: t, variants, providers, report })
      plans.add(output)
      return output
    },
    'compile',
    'bundle.invalid',
  )
}

/** Check a proposed revision against the last installed revision before changing the live session. */
export function authorize(plan: Plan, current: string, base: string, next: Part): Result<string> {
  if (!plans.has(plan) || !parts.has(next)) return err(issue('bundle.invalid', { phase: 'validation' }))
  if (current !== base)
    return err(
      issue('bundle.stale', { kind: 'rejection', path: ['baseRevision'], context: { current } }),
    )
  if (
    plan.target.scope.kind !== 'open' &&
    (!plan.variants.some((v) => v.revision === current) ||
      !plan.variants.some(
        (v) =>
          v.revision === next.revision &&
          v.choices.every(({ unit }, i) => sameBindings(unit, next.units[i])),
      ))
  )
    return err(
      issue('bundle.unsupported', { kind: 'rejection', path: ['revision'], context: { current } }),
    )
  return ok(next.revision)
}

/** Resolve the selected engine defaults in a trusted build process. Host options remain separate. */
export function defaults(plan: Plan, id: string, revision?: string): Result<Defaults> {
  return attempt(
    () => {
      const unit = trusted(plans, plan)
        .variants.find((v) => v.revision === (revision ?? plan.variants[0].revision))
        ?.choices.find((c) => c.unit.id === id)
      if (!unit) fail('missing', [id])
      const ports: Defaults['ports'] = Object.create(null),
        primitives = []
      for (const p of unit.providers)
        if (p.package === 'everlight-engine') {
          if (p.family === 'port') ports[p.id] = kernels[p.id]
          else primitives.push({ operation: standardAlgebra.resolve(p.id)! })
        }
      return { ports, primitives }
    },
    'compile',
    'bundle.invalid',
  )
}
