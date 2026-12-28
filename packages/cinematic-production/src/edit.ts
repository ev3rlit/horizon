import { digest, snapshot, ok, fail, type Result } from 'everlight-engine/cinematic/data'
import type { Pair } from './take.js'

export type Media = {
  id: string
  revision: number
  role: string
  space: string
  contact: string
  handles: Pair
  dependencies: string[]
}
export type Placement = {
  id: string
  track: string
  parent: Pair
  source: Pair
  bindings: Record<string, string>
}
export type EditDocument = { id: string; revision: number; media: Media[]; placements: Placement[] }
export type Stamp = { document: string; revision: number; digest: string }
export type EditOp =
  | { op: 'split'; target: string; at: number; right: string }
  | { op: 'roll' | 'slip'; target: string; by: number }
  | { op: 'replace'; target: string; role: string; media: string }
  | { op: 'group'; changes: EditOp[] }
  | { op: 'undo' }
export type EditCommand = {
  schema?: 'cinematic.edit.1'
  version?: 1
  id: string
  base: Stamp
  change: EditOp
  at?: Pair
}
type Receipt = { command: EditCommand; before: EditDocument; after: Stamp; affected: Pair[] }
export type EditStore = {
  schema: 'cinematic.edits.1'
  document: EditDocument
  stamp: Stamp
  history: Receipt[]
}
export type EditPreview = {
  document: EditDocument
  affected: Pair[]
  changed: string[]
  dependencies: string[]
  inverse: EditDocument
}
const span = (r: Pair) =>
  Array.isArray(r) && r.length === 2 && r.every((x) => Number.isSafeInteger(x) && x >= 0) && r[0] < r[1]
const id = (name: string) => typeof name === 'string' && /^[a-zA-Z][\w-]{0,63}$/.test(name)
function validate(d: EditDocument): Result<EditDocument> {
  if (
    !id(d.id) ||
    !Number.isSafeInteger(d.revision) ||
    d.revision < 0 ||
    !Array.isArray(d.media) ||
    !Array.isArray(d.placements)
  )
    return fail('schema')
  const keys = new Set<string>()
  for (const [i, m] of d.media.entries()) {
    if (
      !id(m.id) ||
      keys.has(m.id) ||
      !id(m.role) ||
      !Number.isSafeInteger(m.revision) ||
      m.revision < 0 ||
      !m.space ||
      !m.contact ||
      !span(m.handles) ||
      !Array.isArray(m.dependencies) ||
      !m.dependencies.every(id)
    )
      return fail('schema', ['media', i])
    keys.add(m.id)
  }
  keys.clear()
  for (const [i, p] of d.placements.entries()) {
    if (
      !id(p.id) ||
      !id(p.track) ||
      keys.has(p.id) ||
      !span(p.parent) ||
      !span(p.source) ||
      p.parent[1] - p.parent[0] !== p.source[1] - p.source[0]
    )
      return fail('range', ['placements', i])
    keys.add(p.id)
    if (
      d.placements
        .slice(0, i)
        .some((q) => q.track === p.track && q.parent[1] > p.parent[0] && q.parent[0] < p.parent[1])
    )
      return fail('writer', ['placements', i])
    if (!Object.keys(p.bindings).length) return fail('missing', ['placements', i, 'bindings'])
    for (const [role, key] of Object.entries(p.bindings)) {
      const m = d.media.find((item) => item.id === key && item.role === role)
      if (!m) return fail('missing', ['placements', i, 'bindings', role])
      if (p.source[0] < m.handles[0] || p.source[1] > m.handles[1])
        return fail('range', ['placements', i, 'source'])
    }
  }
  return ok(d)
}
function stamp(document: EditDocument): Stamp {
  return { document: document.id, revision: document.revision, digest: digest(document) }
}
/** Validate and start an immutable edit journal from an authored timeline. */
export function createEdits(input: EditDocument): Result<EditStore> {
  try {
    const doc = snapshot(input)
    const valid = validate(doc)
    if (!valid.ok) return valid
    return ok(
      snapshot({
        schema: 'cinematic.edits.1',
        document: doc,
        stamp: stamp(doc),
        history: [],
      } as EditStore),
    )
  } catch {
    return fail('schema')
  }
}
function undoTarget(store: EditStore) {
  // Every undo consumes one earlier edit. The journal remains append-only for replay and retries.
  let consumed = 0
  for (let i = store.history.length - 1; i >= 0; i--) {
    const receipt = store.history[i]!
    if (receipt.command.change.op === 'undo') consumed++
    else if (consumed) consumed--
    else return receipt
  }
}

/** Return whether another unconsumed command can be reversed. */
export function canUndo(store: EditStore): boolean {
  return undoTarget(store) !== undefined
}

/** Return each active placement with its exact source tick and provenance in declaration order. */
export function inspectEdits(store: EditStore, frame: number, track?: string) {
  if (!Number.isSafeInteger(frame) || frame < 0) return fail('range', ['frame'])
  const placements = store.document.placements.flatMap((p, index) =>
    (track === undefined || p.track === track) && frame >= p.parent[0] && frame < p.parent[1]
      ? [{ ...p, path: ['placements', index], frame: p.source[0] + (frame - p.parent[0]) }]
      : [],
  )
  return placements.length ? ok({ stamp: store.stamp, placements }) : fail('range', ['frame', frame])
}

function run(d: EditDocument, op: EditOp, store: EditStore): Result<EditDocument> {
  if (op.op === 'group') {
    if (!op.changes.length) return fail('missing', ['changes'])
    for (const child of op.changes) {
      if (child.op === 'undo') return fail('unsupported', ['undo'])
      const r = run(d, child, store)
      if (!r.ok) return r
      d = r.value
    }
    return ok(d)
  }
  if (op.op === 'undo') {
    const previous = undoTarget(store)
    return previous ? ok(structuredClone(previous.before)) : fail('missing', ['history'])
  }
  const index = d.placements.findIndex((p) => p.id === op.target)
  if (index === -1) return fail('missing', ['target'])
  const p = d.placements[index]!
  const [a, b] = p.parent,
    [from, to] = p.source
  switch (op.op) {
    case 'split': {
      const x = op.at - a
      p.parent = [a, op.at]
      p.source = [from, from + x]
      d.placements.splice(index + 1, 0, {
        ...p,
        id: op.right,
        parent: [op.at, b],
        source: [from + x, to],
        bindings: { ...p.bindings },
      })
      break
    }
    case 'roll': {
      const left = d.placements.find((q) => q.track === p.track && q.parent[1] === a)
      if (!left) return fail('missing', ['leftEdge'])
      left.parent = [left.parent[0], a + op.by]
      left.source = [left.source[0], left.source[1] + op.by]
      p.parent = [a + op.by, b]
      p.source = [from + op.by, to]
      break
    }
    case 'slip':
      p.source = [from + op.by, to + op.by]
      break
    case 'replace': {
      const old = d.media.find((m) => m.id === p.bindings[op.role]),
        next = d.media.find((m) => m.id === op.media)
      if (!old || !next || next.role !== op.role) return fail('missing', ['media'])
      if (old.space !== next.space || old.contact !== next.contact)
        return fail('binding', ['media', op.media])
      p.bindings[op.role] = next.id
      break
    }
    default:
      return fail('unsupported', ['op'])
  }
  return validate(d)
}

/** Evaluate a single or grouped edit without advancing a document or touching its source media. */
export function preview(store: EditStore, change: EditOp): Result<EditPreview> {
  try {
    const before = store.document
    const r = run(structuredClone(before), snapshot(change), store)
    if (!r.ok) return r
    const doc = r.value
    doc.revision = before.revision + 1
    const affected: Pair[] = [],
      changed = new Set<string>(),
      deps = new Set<string>()
    for (const [a, b] of [
      [before, doc],
      [doc, before],
    ] as const) {
      for (const clip of a.placements) {
        const other = b.placements.find((p) => p.id === clip.id)
        if (other && digest(other) === digest(clip)) continue
        changed.add(clip.id)
        if (!affected.some(([x, y]) => x === clip.parent[0] && y === clip.parent[1]))
          affected.push(clip.parent)
        for (const key of Object.values(clip.bindings)) {
          deps.add(key)
          for (const dep of a.media.find((m) => m.id === key)!.dependencies) deps.add(dep)
        }
      }
    }
    if (!changed.size) return fail('empty', ['change'])
    return ok(
      snapshot({
        document: doc,
        changed: [...changed],
        dependencies: [...deps].sort(),
        affected,
        inverse: before,
      }),
    )
  } catch {
    return fail('schema', ['change'])
  }
}

/** Check command identity before optimistic concurrency, publishing a new immutable revision exactly once. */
export function apply(store: EditStore, input: EditCommand): Result<EditStore> {
  try {
    const command = snapshot(input)
    if (
      !id(command.id) ||
      (command.version !== undefined && command.version !== 1) ||
      (command.schema !== undefined && command.schema !== 'cinematic.edit.1')
    )
      return fail('version')
    const index = store.history.findIndex((i) => i.command.id === command.id)
    if (index !== -1) {
      const old = store.history[index]!
      if (digest(old.command) !== digest(command)) return fail('conflict', ['id'])
      // The next command's immutable preimage is this command's original result.
      const next = store.history[index + 1]
      if (!next) return ok(store)
      return ok(
        snapshot({
          schema: store.schema,
          document: next.before,
          stamp: old.after,
          history: store.history.slice(0, index + 1),
        }),
      )
    }
    if (
      digest(command.base) !== digest(store.stamp) ||
      digest(stamp(store.document)) !== digest(store.stamp)
    )
      return fail('revision.conflict', ['base'], { at: command.at ?? null, expected: store.stamp })
    const r = preview(store, command.change)
    if (!r.ok) return r
    const after = stamp(r.value.document)
    const receipt = { command, before: store.document, after, affected: r.value.affected }
    return ok(
      snapshot({
        schema: 'cinematic.edits.1',
        document: r.value.document,
        stamp: after,
        history: [...store.history, receipt],
      } as EditStore),
    )
  } catch {
    return fail('schema')
  }
}

/** Replay the journal when opening an edit file, refusing forged stamps or undo data. */
export function openEdits(input: unknown): Result<EditStore> {
  try {
    const file = snapshot(input) as EditStore
    if (file.schema !== 'cinematic.edits.1') return fail('version')
    let result = createEdits(file.history[0]?.before ?? file.document)
    for (const { command } of file.history) {
      if (!result.ok) return result
      result = apply(result.value, command)
    }
    return result.ok && digest(file) === digest(result.value) ? result : fail('corrupt', ['history'])
  } catch {
    return fail('schema')
  }
}

/** Compose reusable edit definitions from the same public operations used by the built-in tools. */
export function define<A extends unknown[]>(
  name: string,
  version: number,
  build: (...args: A) => EditOp,
) {
  if (!id(name) || !Number.isSafeInteger(version) || version < 1)
    throw new TypeError('Invalid edit definition')
  return Object.assign((...args: A) => snapshot(build(...args)), {
    id: name,
    version,
    effects: ['edit'] as const,
  })
}
/** The grouped operations return the same declarative type and apply as one revision. */
export const edit = {
  define,
  apply,
  preview,
  canUndo,
  inspect: inspectEdits,
  group: (...changes: EditOp[]): EditOp => ({ op: 'group', changes }),
  split: (target: string, at: number, right: string): EditOp => ({ op: 'split', target, at, right }),
  roll: (target: string, by: number): EditOp => ({ op: 'roll', target, by }),
  slip: (target: string, by: number): EditOp => ({ op: 'slip', target, by }),
  replace: (target: string, role: string, media: string): EditOp => ({
    op: 'replace',
    target,
    role,
    media,
  }),
  undo: (): EditOp => ({ op: 'undo' }),
}
