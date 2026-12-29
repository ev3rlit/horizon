/**
 * Portable widget packages, revisioned edits and per-view preparation.
 * @module
 */
import { checkTree, freeze, sameData } from '../declarations.js'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import { declarations } from './definition.js'
import type { Catalog, Definition, Fields, Profile, Ref, Compiled } from './definition-types.js'
export { uiProposals, bindUIProposals, type UIProposalPart } from './progressive.js'

export type Provider = Ref & { build: string; target: string }
export type PackageLock = {
  catalog: Catalog
  releases: Readonly<Record<string, string>>
  providers?: readonly Provider[]
  capabilities?: readonly string[]
}
export type Bundle = {
  schema: 1
  roots: readonly Ref[]
  manifest: Record<string, { version: string; exports: string[]; requires: string[] }>
  catalog: Catalog
  providers: Provider[]
}
const address = ({ pkg, id, version }: Ref) => pkg + '/' + id + '@' + version
const fail = (code: string, path: (string | number)[] = []): never => {
  throw new EngineFault(issue('ui.' + code, { path }))
}
function get<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
function detached<T>(value: T) {
  checkTree(value)
  return freeze(structuredClone(value))
}

/** Package only reachable sources. Provider builds are data, never import paths or capabilities. */
export function pack(roots: readonly Ref[], lock: PackageLock): Result<Bundle> {
  return attempt(() => {
    const manifest: Bundle['manifest'] = Object.create(null)
    const catalog: Record<string, Definition[]> = Object.create(null)
    const required = new Map<string, Provider>(),
      providers = new Map<string, Provider>()
    for (const provider of lock.providers ?? []) {
      const k = address(provider)
      if (providers.has(k) || !provider.build || !provider.target) fail('provider', [k])
      providers.set(k, {
        pkg: provider.pkg,
        id: provider.id,
        version: provider.version,
        build: provider.build,
        target: provider.target,
      })
    }
    const seen = new Set<string>(),
      active = new Set<string>()
    function visit(ref: Ref) {
      const k = address(ref)
      if (active.has(k)) fail('cycle', [k])
      if (seen.has(k)) return
      const defs = Object.hasOwn(lock.catalog, ref.pkg) ? lock.catalog[ref.pkg] : []
      const hits = defs.filter((d) => d.id === ref.id && d.version === ref.version)
      if (hits.length !== 1 || !Object.hasOwn(lock.releases, ref.pkg) || !lock.releases[ref.pkg])
        fail('reference', [k])
      active.add(k)
      const doc = get(declarations.normalize(hits[0]))
      const pkg = (manifest[ref.pkg] ??= { version: lock.releases[ref.pkg], exports: [], requires: [] })
      pkg.exports.push(k)
      ;(catalog[ref.pkg] ??= []).push(doc)
      function dependency(r: Ref) {
        if (r.pkg !== ref.pkg && !pkg.requires.includes(r.pkg)) pkg.requires.push(r.pkg)
        visit(r)
      }
      function provider(r: Ref) {
        const key = address(r)
        required.set(key, providers.get(key) ?? fail('provider', [key]))
      }
      function part(p: import('./definition-types.js').Part) {
        if (p.ref) (p.kind === 'provider' ? provider : dependency)(p.ref)
        for (const edit of p.changes ?? []) change(edit)
        for (const child of [...(p.children ?? []), p.child, p.content, p.yes, p.no, p.fallback])
          if (child) part(child)
      }
      function change(e: import('./definition-types.js').Edit) {
        if (e.op === 'replace') dependency(e.use)
        if (e.op === 'add') part(e.child)
      }
      if (doc.base) dependency(doc.base)
      for (const e of doc.changes ?? []) change(e)
      for (const r of Object.values(doc.effects ?? {})) provider(r)
      if (doc.body) part(doc.body)
      for (const p of doc.placements ?? []) part(p.use)
      active.delete(k)
      seen.add(k)
    }
    if (!roots.length) fail('reference')
    for (const ref of roots) visit(ref)
    const used = [...required.values()]
    for (const docs of Object.values(catalog))
      for (const doc of docs)
        get(
          declarations.compile(doc, catalog, { capabilities: lock.capabilities ?? [], providers: used }),
        )
    return detached({
      schema: 1 as const,
      roots: roots.map(({ pkg, id, version }) => ({ pkg, id, version })),
      manifest,
      catalog,
      providers: used,
    })
  })
}

/** Compare against the receiving project's approved release set before reconnecting live handles. */
export function restore(saved: Bundle, approved: PackageLock): Result<Bundle> {
  return attempt(() => {
    checkTree(saved)
    const current = get(pack(saved.roots, approved))
    if (!sameData(current, saved)) {
      for (let i = 0; i < current.providers.length; i++) {
        const provider = current.providers[i]
        for (const field of ['pkg', 'id', 'version', 'build', 'target'] as const)
          if (saved.providers?.[i]?.[field] !== provider[field]) fail('lock', ['providers', i, field])
      }
      for (const field of ['schema', 'roots', 'manifest', 'catalog', 'providers'] as const)
        if (!sameData(saved[field], current[field])) fail('lock', [field])
      fail('lock')
    }
    return current
  })
}

export type EditScope = 'definition' | 'use' | 'placement'
export type Proposal = {
  commandId: string
  document: string
  baseRevision: number
  scope: EditScope
  path: readonly (string | number)[]
  before: unknown
  after: unknown
}
export type Revision = { revision: number; source: Definition; plan: Compiled }
export type PreparedView = { commit: () => void; discard: () => void }
export type ViewPreparation = (next: Revision) => PreparedView
type Receipt = { revision: number; committed: true; failedViews: string[] }
type AuthoringOptions = {
  catalog?: Catalog
  profile?: Profile
  allowed: (command: Proposal) => boolean
}
function update(source: Definition, command: Proposal): Definition {
  const { path, scope } = command
  if (!path.length || !['definition', 'use', 'placement'].includes(scope)) fail('path')
  if (
    (scope === 'placement') !== (path[0] === 'placements') ||
    ['schema', 'kind', 'id', 'version'].includes(String(path[0]))
  )
    fail('scope')
  const copy = structuredClone(source)
  let parent: unknown = copy
  let inUse = false
  for (let i = 0; i < path.length; i++) {
    let k = path[i]
    if (!parent || typeof parent !== 'object') return fail('path')
    if (Array.isArray(parent)) {
      // Child addresses survive reorder. No numeric indexing into lists of controls.
      if (typeof k !== 'string') fail('path')
      k = parent.findIndex((p) => p?.key === k)
    }
    if (!Object.hasOwn(parent, k)) fail('path')
    const fields = parent as Fields
    if (fields.kind === 'use' && k === 'changes') inUse = true
    if (i === path.length - 1) {
      if (scope === 'use' && !inUse) fail('scope')
      if (!sameData(fields[k], command.before)) fail('conflict')
      fields[k] = command.after
    } else parent = fields[k]
  }
  return copy
}

/** Validate edits and prepare every following view before changing the shared revision. */
export function editDocument(source: Definition, options: AuthoringOptions) {
  return attempt(() => {
    const compile = (input: Definition, revision: number): Revision => {
      const plan = get(declarations.compile(input, options.catalog, options.profile))
      return freeze({ revision, plan, source: plan.source })
    }
    let current = compile(source, 0),
      busy = false
    const history: Proposal[] = [],
      future: Proposal[] = []
    const views = new Map<string, ViewPreparation>()
    const receipts = new Map<string, { command: Proposal; receipt: Receipt }>()
    function preview(command: Proposal) {
      if (!command.commandId) fail('conflict', ['commandId'])
      if (command.document !== current.source.id) fail('conflict', ['document'])
      if (command.baseRevision !== current.revision) fail('conflict', ['baseRevision'])
      return compile(update(current.source, command), current.revision + 1)
    }
    function apply(input: Proposal, action: 'edit' | 'undo' | 'redo', authorized = () => true) {
      return attempt(() => {
        const command = detached(input)
        if (busy) fail('conflict')
        busy = true
        const prepared = new Map<string, PreparedView>()
        let committed = false
        try {
          if (!options.allowed(command)) fail('denied')
          const old = receipts.get(command.commandId)
          if (old) return sameData(old.command, command) ? old.receipt : fail('conflict')
          const candidate = preview(command)
          for (const [key, prepare] of views) prepared.set(key, prepare(candidate))
          if (!options.allowed(command) || !authorized() || current.revision !== command.baseRevision)
            fail('conflict')
          current = candidate
          committed = true
          if (action === 'edit') {
            history.push(command)
            future.length = 0
          } else if (action === 'undo') future.push(history.pop()!)
          else history.push(future.pop()!)
          const failedViews: string[] = []
          for (const [key, p] of prepared)
            try {
              p.commit()
            } catch {
              failedViews.push(key)
            }
          const receipt = freeze({ revision: current.revision, committed: true as const, failedViews })
          receipts.set(command.commandId, { command, receipt })
          return receipt
        } finally {
          if (!committed)
            for (const p of prepared.values())
              try {
                p.discard()
              } catch {
                /* finish discarding the rest */
              }
          busy = false
        }
      })
    }
    function replay(commandId: string, undo: boolean) {
      const cmd = (undo ? history : future).at(-1)
      if (!cmd) return attempt<Receipt>(() => fail('history'))
      return apply(
        {
          ...cmd,
          commandId,
          baseRevision: current.revision,
          ...(undo ? { before: cmd.after, after: cmd.before } : {}),
        },
        undo ? 'undo' : 'redo',
      )
    }
    // Host-issued closures confine a reviewer to a checked path. A serialized
    // proposal contains no approval, host callback or reference to the project.
    function reviewer(allowed: (action: 'propose' | 'read' | 'approve', command: Proposal) => boolean) {
      return (input: Proposal) =>
        attempt(() => {
          const command = detached(input)
          const check = (action: 'propose' | 'read' | 'approve') => {
            if (!allowed(action, command)) fail('denied')
            if (command.baseRevision !== current.revision) fail('conflict', ['baseRevision'])
          }
          check('propose')
          preview(command)
          return {
            read: (mode: 'original' | 'diff') =>
              attempt(() => {
                check('read')
                const { commandId, document, path, scope, baseRevision, before, after } = command
                return freeze({
                  commandId,
                  document,
                  path,
                  scope,
                  baseRevision,
                  before,
                  ...(mode === 'diff' ? { after } : {}),
                  valid: true as const,
                })
              }),
            approve: () =>
              attempt(() => {
                check('approve')
                return () =>
                  attempt(() => {
                    check('approve')
                    return get(apply(command, 'edit', () => allowed('approve', command)))
                  })
              }),
          }
        })
    }
    return {
      reviewer,
      read: () => current,
      preview: (cmd: Proposal) => attempt(() => preview(detached(cmd))),
      apply: (cmd: Proposal) => apply(cmd, 'edit'),
      undo: (id: string) => replay(id, true),
      redo: (id: string) => replay(id, false),
      follow(key: string, prepare: ViewPreparation) {
        if (busy || views.has(key)) return fail('conflict')
        views.set(key, prepare)
        return () => {
          if (busy) fail('conflict')
          views.delete(key)
        }
      },
    }
  })
}

/** Resolve aliases inside the selected scopes only. Higher precedence overrides do not mutate parents. */
export function resolveTokens(...layers: Fields[]): Result<Fields> {
  return attempt(() => {
    const merged = Object.assign(Object.create(null), ...detached(layers)) as Fields
    const resolved: Fields = Object.create(null)
    const active = new Set<string>()
    function resolve(key: string): unknown {
      if (active.has(key)) fail('cycle', [key])
      if (!Object.hasOwn(merged, key)) fail('reference', [key])
      if (Object.hasOwn(resolved, key)) return resolved[key]
      active.add(key)
      const x = merged[key]
      const alias = x && typeof x === 'object' && (x as Fields).alias
      const value = typeof alias === 'string' ? resolve(alias) : x
      active.delete(key)
      return (resolved[key] = value)
    }
    for (const k of Object.keys(merged)) resolve(k)
    return freeze({ ...resolved })
  })
}
