import { freeze, sameData, descend } from '../declarations.js'
import { id } from '../identifier.js'
import { attempt, EngineFault, type SourcePath, type Result } from '../result.js'
import type {
  Definition,
  Catalog,
  Profile,
  Compiled,
  Part,
  Ref,
  SlotContract,
  Fields,
  Edit,
  Origin,
  Ports,
} from './definition-types.js'
import { normalize, fail, span, portable } from './definition-codec.js'
import { expression, record, compatible, validatePort } from './definition-values.js'

export { evaluateOperation, validatePort } from './definition-values.js'
const named = (r: Ref) => r.pkg + '/' + r.id + '@' + r.version
const identity = ({ kind, id, version }: Definition) => ({ kind, id, version })
function unique(keys: unknown[], path: SourcePath, doc: Definition) {
  const found = new Set()
  for (const [i, key] of keys.entries()) {
    if (!((typeof key === 'string' && key.length > 0) || Number.isSafeInteger(key)) || found.has(key))
      fail('duplicateKey', [...path, i], doc)
    found.add(key)
  }
}

function validateRules(doc: Definition) {
  const writes = new Set<string>()
  const rules = doc.rules ?? []
  unique(
    rules.map((r) => r.id),
    ['rules'],
    doc,
  )
  for (const [name, v] of Object.entries(doc.state ?? {})) expression(v, ['state', name], doc)
  for (const [i, rule] of rules.entries()) {
    const path = ['rules', i]
    if (doc.events && !Object.hasOwn(doc.events, rule.on)) fail('reference', [...path, 'on'], doc)
    if (rule.when !== undefined) expression(rule.when, [...path, 'when'], doc, { type: 'boolean' })
    function write(dest: string) {
      const key = rule.on + ':' + dest
      if (rule.when === undefined) {
        if (writes.has(key)) fail('conflictingWrite', path, doc)
        writes.add(key)
      }
    }
    for (const [name, v] of Object.entries(rule.set ?? {})) {
      if (!Object.hasOwn(doc.state ?? {}, name)) fail('reference', [...path, 'set', name], doc)
      write(name)
      expression(v, [...path, 'set', name], doc)
    }
    if (rule.request) write('$request')
    for (const kind of ['emit', 'request'] as const) {
      const action = rule[kind]
      if (action)
        validateAction(action, kind === 'emit' ? doc.outputs : doc.effects, [...path, kind], doc)
    }
  }
  const edges = new Map<string, string[]>()
  const owners = new Set<string>()
  for (const [i, link] of (doc.links ?? []).entries()) {
    if ('owner' in link) {
      if (owners.has(link.output)) fail('conflictingWrite', ['links', i], doc)
      owners.add(link.output)
    } else {
      if (link.map !== undefined) expression(link.map, ['links', i, 'map'], doc)
      if (edges.has(link.to)) fail('conflictingWrite', ['links', i], doc)
      edges.set(link.to, [link.from])
    }
  }
  if (doc.tokens)
    for (const [name, v] of Object.entries(doc.tokens)) {
      if (record(v) && typeof v.alias === 'string') {
        if (!Object.hasOwn(doc.tokens, v.alias)) fail('reference', ['tokens', name], doc)
        edges.set('tokens.' + name, ['tokens.' + v.alias])
      }
    }
  const seen = new Set<string>(),
    active = new Set<string>()
  function visit(k: string) {
    if (active.has(k)) fail('cycle', k.startsWith('tokens.') ? ['tokens', k.slice(7)] : ['links'], doc)
    if (seen.has(k)) return
    active.add(k)
    for (const child of edges.get(k) ?? []) visit(child)
    active.delete(k)
    seen.add(k)
  }
  for (const k of edges.keys()) visit(k)
}

function validateAction(value: unknown, ports: Fields | undefined, path: SourcePath, doc: Definition) {
  if (!record(value) || typeof value.port !== 'string' || !Object.hasOwn(ports ?? {}, value.port))
    fail('reference', [...path, 'port'], doc)
  if (value.args !== undefined && !record(value.args)) fail('type', [...path, 'args'], doc)
  for (const [name, v] of Object.entries(value.args ?? {})) expression(v, [...path, 'args', name], doc)
}
function bindings(
  inputs: Fields = {},
  outputs: Fields = {},
  target: Definition,
  path: SourcePath,
  doc: Definition,
) {
  for (const [name, port] of Object.entries(target.inputs ?? {})) {
    if (!Object.hasOwn(inputs, name)) {
      if (!port.optional && port.default === undefined) fail('input', [...path, 'inputs', name], doc)
    } else expression(inputs[name], [...path, 'inputs', name], doc, port)
  }
  for (const k of Object.keys(inputs))
    if (!Object.hasOwn(target.inputs ?? {}, k)) fail('input', [...path, 'inputs', k], doc)
  for (const k of Object.keys(outputs))
    if (!Object.hasOwn(target.outputs ?? {}, k)) fail('output', [...path, 'outputs', k], doc)
}
function connects(p: Part, path: SourcePath, doc: Definition) {
  for (const [k, v] of Object.entries(p.outputs ?? {})) {
    const at = [...path, 'outputs', k]
    if (!record(v) || Object.keys(v).length !== 1) fail('conflictingWrite', at, doc)
    if ('emit' in v) validateAction(v.emit, doc.outputs, [...at, 'emit'], doc)
    else if ('request' in v) validateAction(v.request, doc.effects, [...at, 'request'], doc)
    else if (typeof v.on !== 'string' || (doc.events && !Object.hasOwn(doc.events, v.on)))
      fail('reference', at, doc)
  }
}

function accepts(contract: SlotContract, target: Definition, path: SourcePath, doc: Definition) {
  const invalid = () => fail('slot', path, doc)
  function subset(given: Ports = {}, required: Ports = {}) {
    for (const [name, dest] of Object.entries(required)) {
      if (!Object.hasOwn(given, name)) {
        if (!dest.optional && dest.default === undefined) invalid()
      } else compatible(given[name], dest, path, doc)
    }
  }
  if (contract.inputs) subset(contract.inputs, target.inputs)
  if (contract.outputs) subset(target.outputs, contract.outputs)
  for (const [name, v] of Object.entries(target.effects ?? {}))
    if (!sameData(contract.effects?.[name], v)) invalid()
  for (const key of Object.keys(target.outputs ?? {}))
    if (!Object.hasOwn(contract.outputs ?? {}, key)) invalid()
  if (contract.role && target.body?.role !== contract.role) invalid()
  if (contract.decorative && target.body?.role && target.body.role !== 'presentation') invalid()
}

function parts(p: Part): Part[] {
  return [...(p.children ?? []), ...[p.content, p.child, p.yes, p.no].filter((v): v is Part => !!v)]
}
function applyEdit(body: Part, edit: Edit, doc: Definition, at: SourcePath) {
  const { path } = edit
  let current = body
  const keys = path[0] === 'body' || path[0] === body.key ? path.slice(1) : path
  let group: Part | undefined
  for (const key of keys) {
    const next = parts(current).find((c) => c.key === key)
    if (!next) fail('slot', at, doc)
    group = current
    current = next
  }
  switch (edit.op) {
    case 'add': {
      if (current.kind !== 'group') fail('slot', at, doc)
      const children = (current.children ??= [])
      const index = edit.before ? children.findIndex((v) => v.key === edit.before) : children.length
      if (index < 0) fail('slot', at, doc)
      children.splice(index, 0, structuredClone(edit.child))
      break
    }
    case 'remove': {
      const siblings = group?.children
      if (!siblings?.includes(current) || (current.kind === 'slot' && !current.optional))
        fail('slot', at, doc)
      siblings.splice(siblings.indexOf(current), 1)
      break
    }
    case 'inherit': {
      if (current.context) delete current.context[edit.name]
      break
    }
    case 'setField': {
      const field = edit.field
      if (
        ![
          'name',
          'style',
          'layout',
          'context',
          'text',
          'value',
          'inputs',
          'coverage',
          'disabled',
          'max',
          'min',
          'step',
          'clip',
          'transform',
        ].includes(field[0])
      )
        fail('slot', at, doc)
      const parent = descend(current, field.slice(0, -1)),
        name = field.at(-1)!
      if (!record(parent) || !Object.hasOwn(parent, name)) fail('slot', at, doc)
      parent[name] = structuredClone(edit.value)
      break
    }
    case 'replace': {
      if (current.kind !== 'slot' || current.content?.kind !== 'use') fail('slot', at, doc)
      current.content.ref = edit.use
      break
    }
  }
}

function checkRepeat(p: Part, path: SourcePath, doc: Definition) {
  if (!p.child || p.keyBy === undefined || p.items === undefined) fail('schema', path, doc)
  expression(p.items, [...path, 'items'], doc)
  expression(p.keyBy, [...path, 'keyBy'], doc)
  const rows = record(p.items) ? p.items.constant : p.items
  const key = p.keyBy
  if (Array.isArray(rows) && record(key) && Array.isArray(key.item)) {
    const parts = key.item
    unique(
      rows.map((row) => descend(row, parts)),
      [...path, 'items'],
      doc,
    )
  }
}

function available(profile: Profile, req?: string[]) {
  return !req?.length || req.every((k) => profile.capabilities?.includes(k))
}

/** Resolve immutable sources with exact references, retaining each use and edit location. */
export function compile(input: unknown, catalog: Catalog = {}, profile: Profile = {}): Result<Compiled> {
  return attempt(
    () => {
      const linkCounts = { sources: 0, normalizations: 0, references: 0 }
      function verified(raw: unknown) {
        const data = normalize(raw)
        if (!data.ok) throw new EngineFault(data.error)
        linkCounts.sources++
        // The codec returns its exact frozen input only on the normalized fast path.
        if (data.value !== raw) linkCounts.normalizations++
        return data.value
      }
      const source = verified(input)
      portable(catalog)
      portable(profile)
      const refs = new Map<string, Definition>(),
        providers = new Set<string>()
      for (const [pkg, defs] of Object.entries(catalog)) {
        if (!id.safeParse(pkg).success || !Array.isArray(defs)) fail('reference', [pkg])
        for (const raw of defs) {
          const d = verified(raw),
            key = named({ pkg, ...identity(d) })
          if (refs.has(key)) fail('reference', [pkg, d.id], d)
          refs.set(key, d)
        }
      }
      for (const ref of profile.providers ?? []) {
        if (providers.has(named(ref))) fail('provider', ['providers'])
        providers.add(named(ref))
      }
      const origins: Origin[] = [],
        support: Compiled['support'] = []
      let remaining = 50000
      function track(doc: Definition, path: SourcePath, use: string[], ref?: Ref) {
        const range = span(doc, path)
        origins.push({
          document: identity(doc),
          path,
          use,
          ...(ref && { ref }),
          ...(range && { span: range }),
        })
      }
      function get(ref: Ref | undefined, path: SourcePath, doc: Definition) {
        const target = ref && refs.get(named(ref))
        if (!target) fail('reference', path, doc)
        linkCounts.references++
        return target
      }
      const active = new Set<Definition>()
      function resolve(doc: Definition, use: string[], edits: Edit[] = []): Definition {
        if (active.has(doc)) fail('cycle', ['body'], doc)
        if (active.size > 64) fail('limit', [], doc)
        active.add(doc)
        let root = doc
        if (doc.base) {
          const target = get(doc.base, ['base'], doc)
          if (doc.kind !== target.kind) fail('type', ['base'], doc)
          track(doc, ['base'], use, doc.base)
          // Resolve the unexpanded source first. Never mutate a catalog or another use.
          root = { ...resolve(target, use), ...identity(doc) }
        }
        const changes = [...(doc.changes ?? []), ...edits]
        if (changes.length) {
          if (!root.body) fail('slot', ['changes'], doc)
          let body = structuredClone(root.body)
          for (const [index, change] of changes.entries()) {
            const path = ['changes', index]
            track(doc, path, use, change.op === 'replace' ? change.use : undefined)
            applyEdit(body, change, doc, path)
            // Validate every intermediate state, including a replacement overwritten later.
            link(body, ['body'], root, use)
          }
          root = { ...root, body }
        }
        validateRules(root)
        if (!available(profile, root.requires)) fail('unsupported', ['requires'], doc)
        for (const [name, port] of Object.entries(root.inputs ?? {}))
          if (port.default !== undefined && !validatePort(port, port.default))
            fail('type', ['inputs', name, 'default'], doc)
        if (profile.providers)
          for (const [name, ref] of Object.entries(root.effects ?? {}))
            if (!providers.has(named(ref))) fail('provider', ['effects', name], doc)
        const result = { ...root }
        if (root.body) result.body = link(root.body, ['body'], root, use)
        if (root.placements) {
          unique(
            root.placements.map((p) => p.key),
            ['placements'],
            doc,
          )
          result.placements = root.placements.map((p, i) => ({
            ...p,
            use: link(p.use, ['placements', i, 'use'], root, [...use, p.key]),
          }))
        }
        active.delete(doc)
        return result
      }
      function link(p: Part, path: SourcePath, doc: Definition, parent: string[]): Part {
        if (--remaining < 0 || parent.length > 128) fail('limit', path, doc)
        const use = [...parent, p.key]
        track(doc, path, use, p.ref)
        const provider = p.kind === 'provider'
        if (!available(profile, p.requires) || (provider && (!p.ref || !providers.has(named(p.ref))))) {
          if (p.fallback) {
            if (p.role !== p.fallback.role || !sameData(p.outputs, p.fallback.outputs))
              fail('unsupported', path, doc)
            support.push({ path: use, mode: 'fallback' })
            return link({ ...p.fallback, key: p.key }, [...path, 'fallback'], doc, parent)
          }
          if (p.optional && (!p.role || p.role === 'presentation') && !p.outputs && !p.children) {
            support.push({ path: use, mode: 'omit' })
            return { kind: 'group', key: p.key, children: [] }
          }
          fail('unsupported', path, doc)
        }
        support.push({ path: use, mode: 'direct' })
        const out = { ...p }
        connects(p, path, doc)
        for (const k of [
          'name',
          'text',
          'value',
          'min',
          'max',
          'step',
          'disabled',
          'coverage',
          'checked',
          'hidden',
        ]) {
          if (Object.hasOwn(p, k))
            expression(p[k], [...path, k], doc, k === 'coverage' ? { type: 'ratio' } : undefined)
        }
        if (p.children) {
          unique(
            p.children.map((v) => v.key),
            [...path, 'children'],
            doc,
          )
          out.children = p.children.map((c, i) => link(c, [...path, 'children', i], doc, use))
        }
        switch (p.kind) {
          case 'control':
            if (!p.role || p.name === undefined) fail('role', path, doc)
            break
          case 'use': {
            const child = get(p.ref, [...path, 'ref'], doc)
            const resolved = resolve(child, use, p.changes)
            bindings(p.inputs, p.outputs, resolved, path, doc)
            out.resolved = resolved
            break
          }
          case 'repeat': {
            checkRepeat(p, path, doc)
            out.child = link(p.child!, [...path, 'child'], doc, use)
            break
          }
          case 'when':
            if (!p.yes || p.test === undefined) fail('schema', path, doc)
            expression(p.test, [...path, 'test'], doc, { type: 'boolean' })
            out.yes = link(p.yes, [...path, 'yes'], doc, use)
            if (p.no) out.no = link(p.no, [...path, 'no'], doc, use)
            break
          case 'slot': {
            if (!p.content || !p.contract) fail('slot', path, doc)
            out.content = link(p.content, [...path, 'content'], doc, use)
            const child = out.content.resolved
            if (!child) fail('slot', path, doc)
            accepts(p.contract, child, path, doc)
            if (p.contract.decorative) checkDecoration(child, path, doc)
            break
          }
        }
        return out
      }
      return freeze({ source, root: resolve(source, []), origins, support, linkCounts })
    },
    'compile',
    'ui.invalid',
  )
}

function checkDecoration(child: Definition, path: SourcePath, doc: Definition) {
  if (Object.keys(child.effects ?? {}).length || Object.keys(child.outputs ?? {}).length)
    fail('slot', path, doc)
  function walk(node: Part) {
    if (
      (node.role && node.role !== 'presentation') ||
      node.kind === 'control' ||
      node.kind === 'provider' ||
      Object.keys(node.outputs ?? {}).length
    )
      fail('slot', path, doc)
    if (node.resolved) checkDecoration(node.resolved, path, doc)
    for (const nested of parts(node)) walk(nested)
  }
  if (child.body) walk(child.body)
}
