import { z } from 'zod'
import { ui, type Definition, type Part, type Edit, type Action, type Ref } from 'everlight-engine/ui'
import { restore, type Bundle } from 'everlight-engine/ui/authoring'
import type { SourcePath } from 'everlight-engine/result'
import type { PanelPorts, Plan } from './types.js'
import { identifier, parse, reject } from './validation.js'

const ref = z.strictObject({ pkg: identifier, id: identifier, version: z.int().positive() })
const release = z.strictObject({
  version: z.string().trim().min(1),
  exports: z.array(z.string()),
  requires: z.array(identifier),
})
const envelope = z.strictObject({
  schema: z.literal(1),
  roots: z.array(ref).length(1),
  catalog: z.record(identifier, z.array(z.unknown())),
  manifest: z.record(identifier, release),
  providers: z.array(ref.extend({ target: identifier, build: z.string().min(1) })),
})
const address = (r: Ref) => r.pkg + '/' + r.id + '@' + r.version

// A closed contract includes nested fields, optionality, units and clocks.
// Comparing JSON strings would incorrectly reject a different key order.
function exact(a: unknown, b: unknown, at: SourcePath) {
  if (a === b) return
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    reject('panel.contract', at)
  for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const path = [...at, Array.isArray(a) ? Number(name) : name]
    if (!Object.hasOwn(a, name) || !Object.hasOwn(b, name)) reject('panel.contract', path)
    exact(Reflect.get(a, name), Reflect.get(b, name), path)
  }
}

const actions = z.strictObject({ port: identifier, args: z.record(identifier, z.unknown()) })
function inspect(
  doc: Definition,
  owner: boolean,
  plan: Plan,
  expected: PanelPorts,
  at: SourcePath,
  roots: ReadonlySet<string>,
) {
  function action(kind: 'emit' | 'request', input: unknown, path: SourcePath) {
    // Unknown widget-local emissions belong to the parent's mapping. Only
    // actions that can reach the host have the editor's closed argument shape.
    if (kind === 'emit' && !owner) return
    const { port, args } = parse(actions, input, 'panel.contract', path)
    const table = kind === 'request' ? expected.effects : expected.outputs
    if (!owner || !Object.hasOwn(table, port)) reject('panel.contract', [...path, 'port'])
    const names = port === 'edit' ? ['field', 'raw'] : port === 'restartLatest' ? ['key'] : []
    exact(Object.keys(args).sort(), names, [...path, 'args'])
    for (const name of names) {
      const expr = args[name]
      const literal =
        expr && typeof expr === 'object' && Object.hasOwn(expr, 'constant')
          ? Reflect.get(expr, 'constant')
          : expr
      if (
        literal === expr &&
        expr &&
        typeof expr === 'object' &&
        !Array.isArray(expr) &&
        ['input', 'event', 'item', 'compute', 'state', 'context'].some((k) => Object.hasOwn(expr, k))
      )
        continue
      if (typeof literal !== 'string' || (name === 'field' && !plan.edit?.fields.includes(literal)))
        reject('panel.contract', [...path, 'args', name])
    }
  }
  function changes(edits: Edit[] | undefined, path: SourcePath, root: boolean) {
    edits?.forEach((edit, i) => {
      if (edit.op === 'add') walk(edit.child, [...path, i, 'child'], root)
      if (edit.op === 'replace' && roots.has(address(edit.use)))
        reject('panel.contract', [...path, i, 'use'])
    })
  }
  function walk(part: Part, path: SourcePath, root: boolean) {
    // A base may supply the tool's own ports. Using it as a nested child
    // would install the same direct host requests under a second owner.
    if (part.kind === 'use' && part.ref && roots.has(address(part.ref)))
      reject('panel.contract', [...path, 'ref'])
    if (part.kind === 'provider') reject('panel.contract', [...path, 'kind'])
    for (const [event, binding] of Object.entries(part.outputs ?? {})) {
      if (!binding || typeof binding !== 'object') continue
      for (const kind of ['emit', 'request'] as const)
        if (Object.hasOwn(binding, kind)) {
          const origin = [...path, 'outputs', event, kind]
          if (!root && kind === 'request') reject('panel.contract', origin)
          if (root) action(kind, Reflect.get(binding, kind), origin)
        }
    }
    changes(part.changes, [...path, 'changes'], false)
    part.children?.forEach((child, i) => walk(child, [...path, 'children', i], root))
    for (const name of ['child', 'content', 'yes', 'no', 'fallback'] as const)
      if (part[name]) walk(part[name], [...path, name], root)
  }
  if (!owner && Object.keys(doc.effects ?? {}).length) reject('panel.contract', [...at, 'effects'])
  if (doc.body) walk(doc.body, [...at, 'body'], owner)
  changes(doc.changes, [...at, 'changes'], owner)
  doc.placements?.forEach((placement, i) => walk(placement.use, [...at, 'placements', i, 'use'], false))
  doc.rules?.forEach((r, i) => {
    for (const kind of ['request', 'emit'] as const) {
      const call: Action | undefined = r[kind]
      if (call) action(kind, call, [...at, 'rules', i, kind])
    }
  })
}

export function checkBundle(
  item: { bundle: unknown; id: string; version: number },
  plan: Plan,
  expected: PanelPorts,
  at: SourcePath,
): Bundle {
  const data = parse(envelope, item.bundle, 'panel.lock', at)
  const root = data.roots[0]
  if (root.id !== item.id || root.version !== item.version) reject('panel.contract', [...at, 'roots', 0])
  const docs = new Map<string, { doc: Definition; path: SourcePath }>()
  for (const [pkg, entries] of Object.entries(data.catalog)) {
    for (const [i, entry] of entries.entries()) {
      const path = [...at, 'catalog', pkg, i]
      const normalized = ui.normalize(entry)
      if (!normalized.ok) reject('panel.contract', [...path, ...normalized.error.path], normalized.error)
      const doc = normalized.value
      const id = address({ pkg, ...doc })
      if (docs.has(id)) reject('panel.lock', path)
      docs.set(id, { doc, path })
    }
  }
  // A derived tool can inherit the root's effect list. A child cannot borrow it.
  const owners = new Set<string>()
  let here: Ref | undefined = root
  while (here) {
    const name = address(here)
    const entry = docs.get(name)
    if (!entry || owners.has(name)) reject('panel.lock', [...at, 'catalog', here.pkg])
    if (entry.doc.kind !== 'tool') reject('panel.contract', [...entry.path, 'kind'])
    owners.add(name)
    if (!entry.doc.base) {
      for (const k of ['inputs', 'outputs', 'effects'] as const)
        exact(entry.doc[k] ?? {}, expected[k], [...entry.path, k])
    }
    here = entry.doc.base
  }
  for (const [name, { doc, path }] of docs) {
    inspect(doc, owners.has(name), plan, expected, path, owners)
  }
  const providers = Object.values(expected.effects).map((r) => ({ ...r, target: 'editor', build: '1' }))
  const releases = Object.fromEntries(
    Object.entries(data.manifest).map(([name, r]) => [name, r.version]),
  )
  // Restore reconstructs the reachable closure, including edits and fallbacks.
  // The release names here are the author's claims, never the host's grants.
  const saved = data as Bundle
  const checked = restore(saved, { catalog: saved.catalog, releases, providers })
  if (!checked.ok) reject('panel.lock', [...at, ...checked.error.path], checked.error)
  const entry = docs.get(address(root))!
  const compiled = ui.compile(entry.doc, checked.value.catalog, { providers })
  if (!compiled.ok) reject('panel.contract', [...entry.path, ...compiled.error.path], compiled.error)
  const result = compiled.value.root
  if (!result.body) reject('panel.contract', [...entry.path, 'body'])
  for (const k of ['inputs', 'outputs', 'effects'] as const)
    exact(result[k] ?? {}, expected[k], [...entry.path, k])
  return checked.value
}
