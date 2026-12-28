import { attempt, asIssue, err, type Result, type SourcePath } from 'everlight-engine/result'
import type { Scope } from 'everlight-engine/execution'
import { declarationReader } from 'everlight-engine/authoring'
import { limits, canonical, deepFreeze, reject, take, size, budget } from './schema.js'
import { packWorldRecipe, pathOf, readWorldRecipe, reparse, textOf, type WorldSource } from './source.js'
import {
  compileProceduralWorld,
  evaluateNow,
  type Candidate,
  type ProceduralPlan,
  type BuildPorts,
  type WorldCut,
} from './plan.js'

type Path = readonly (string | number)[]
export type Change = { node: string; path: Path; before: unknown; value: unknown; targetId?: string }
export type Edit = {
  scope: Scope
  basePublication: number
  request: number
  kind: 'preview' | 'detail'
  drag?: string
  changes: readonly Change[]
}
export type Boundary = { stationary: boolean; supported: boolean }
export type FrameKey = {
  scope: Scope
  publication: number
  seq: number
  tick: number
  device: number
  view: string
  quality: 'detail' | 'preview'
}
export type Hit = { node: string; path: Path; key: readonly string[] }
type SavePort = (text: string, expectedFileRevision: string) => Promise<Result<string>>
export type AuthorPorts = BuildPorts & {
  boundary?: () => Boundary
  fileRevision?: string
  save?: SavePort
  discard?: (candidate: Candidate) => void
}
type Action = 'edit' | 'undo' | 'redo'
let nextGeneration = 0
function match(a: Scope, b: Scope) {
  return a.id === b.id && a.generation === b.generation
}
function stale() {
  return reject('stale', [], {}, 'runtime')
}
function at(source: WorldSource, node: string, path: Path) {
  const address = pathOf(source.recipe, node, [...path])
  let value: any = source.recipe
  let target: string | undefined
  for (const [index, key] of address.entries()) {
    // The only optional argument in world@1 is a zero lateral offset. Its
    // original anchor is the insertion point, never a made-up source span.
    if (
      key === 'offsetM' &&
      index === address.length - 1 &&
      path.length === 3 &&
      path[0] === 'anchors' &&
      typeof path[1] === 'number' &&
      target &&
      !Object.hasOwn(value, key)
    )
      return { value: 0, address, target, insertAt: address.slice(0, -1) }
    if (
      !value ||
      typeof value !== 'object' ||
      (Array.isArray(value) ? typeof key !== 'number' : typeof key !== 'string') ||
      !Object.hasOwn(value, key)
    )
      reject('reference', address, { node })
    value = value[key]
    if (typeof key === 'number' && typeof value?.id === 'string') target = value.id
  }
  return { value, address, target }
}
function patch(source: WorldSource, changes: readonly Change[]) {
  if (!changes.length) reject('schema', ['changes'])
  const paths: SourcePath[] = []
  const text = textOf(source)
  const edits = changes
    .map(({ node, path, value, before, targetId }) => {
      const current = at(source, node, path)
      if (
        !path.length ||
        canonical(current.value) !== canonical(before) ||
        (targetId !== undefined && current.target !== targetId)
      )
        reject('conflict', current.address, { node }, 'runtime')
      if (
        paths.some((p) => p.slice(0, current.address.length).every((k, i) => k === current.address[i]))
      )
        reject('conflict', current.address, { node }, 'runtime')
      paths.push(current.address)
      if (current.insertAt) {
        const { start } = take(source.span(current.insertAt))
        const flow = text[start.offset] === '{'
        const pos = start.offset + Number(flow)
        const line = text.includes('\r\n') ? '\r\n' : '\n'
        const suffix = flow ? ', ' : line + ' '.repeat(start.column - 1)
        return {
          start: pos,
          end: pos,
          text: value === 0 ? '' : '"offsetM": ' + canonical(value) + suffix,
        }
      }
      const { start, end } = take(source.span(current.address))
      return { start: start.offset, end: end.offset, text: canonical(value) }
    })
    .sort((a, b) => b.start - a.start)
  let pos = text.length
  const parts: string[] = []
  for (const e of edits) {
    if (e.end > pos) reject('conflict')
    parts.push(text.slice(e.end, pos), e.text)
    pos = e.start
  }
  return reparse(source, text.slice(0, pos) + parts.reverse().join(''))
}
function open(plan: ProceduralPlan, ports: AuthorPorts) {
  const scope = Object.freeze({ id: plan.source.recipe.id, generation: ++nextGeneration })
  let serial = 1,
    publication = 1,
    closed = false
  let active = evaluateNow(
    plan.source,
    { scope, basePublication: 0, request: serial, kind: 'detail' },
    ports,
  )
  let pending: { candidate: Candidate; action: Action } | undefined
  const past: WorldSource[] = [],
    future: WorldSource[] = []
  let saved = active.source.content,
    revision = ports.fileRevision ?? active.source.delivery.lock.source
  let writing = false
  let frame: FrameKey | undefined
  const check = () => {
    if (closed) stale()
  }
  const cut = (): WorldCut =>
    Object.freeze({
      scope,
      publication,
      source: active.source.delivery.lock.source,
      content: active.source.content,
      products: active.keys,
    })
  function cancel(candidate?: Candidate) {
    if (pending && (!candidate || pending.candidate === candidate)) {
      const previous = pending.candidate
      pending = undefined
      ports.discard?.(previous)
    }
  }
  function prepare(
    next: WorldSource,
    action: Action,
    kind: Edit['kind'] = 'detail',
    request = serial + 1,
  ) {
    check()
    if (!Number.isSafeInteger(request) || request <= serial) stale()
    serial = request
    cancel()
    const candidate = evaluateNow(
      next,
      { scope, basePublication: publication, request, kind, previous: active.products },
      ports,
      active.source,
    )
    pending = { candidate, action }
    return candidate
  }
  function edit(input: Edit) {
    return attempt(
      () => {
        check()
        if (input.basePublication !== publication || !match(input.scope, scope)) stale()
        if (!['preview', 'detail'].includes(input.kind) || (input.kind === 'preview' && !input.drag))
          reject('schema', ['kind'])
        // A newer, correctly addressed intent supersedes older pending work
        // even if its values fail validation. A late message cannot cancel it.
        if (!Number.isSafeInteger(input.request) || input.request <= serial) stale()
        cancel()
        return prepare(patch(active.source, input.changes), 'edit', input.kind, input.request)
      },
      'runtime',
      'pw.schema',
    )
  }
  function stage(node: string, path: Path, value: unknown, kind: Edit['kind'] = 'detail') {
    return attempt(
      () => {
        const { value: before, target } = at(active.source, node, path)
        return take(
          edit({
            scope,
            basePublication: publication,
            request: serial + 1,
            kind,
            drag: kind === 'preview' ? node : undefined,
            changes: [{ node, path, value, before, targetId: target }],
          }),
        )
      },
      'runtime',
      'pw.schema',
    )
  }
  function history(action: 'undo' | 'redo') {
    return attempt(
      () => {
        const next = (action === 'undo' ? past : future).at(-1)
        if (!next) reject('conflict', [], { action }, 'runtime')
        return prepare(next, action)
      },
      'runtime',
      'pw.conflict',
    )
  }
  function publish(candidate: Candidate, boundary?: Boundary) {
    return attempt(
      () => {
        check()
        if (
          !pending ||
          candidate !== pending.candidate ||
          candidate.kind !== 'detail' ||
          candidate.basePublication !== publication ||
          candidate.request !== serial ||
          !match(scope, candidate.scope)
        )
          return stale()
        if (active.source.content === candidate.source.content) {
          cancel()
          return active.recipe
        }
        const b = boundary ?? ports.boundary?.()
        const physical = candidate.rebuilt.some((id) => {
          const n = candidate.recipe.nodes.find((n) => n.id === id)!
          return (
            !['daylight@1', 'drive@1', 'tiles@1', 'build@1'].includes(n.op) ||
            (n.op === 'build@1' &&
              canonical(n.args.buildings) !==
                canonical(active.recipe.nodes.find((x) => x.id === id)!.args.buildings))
          )
        })
        if (physical && b && (!b.stationary || !b.supported)) {
          cancel()
          reject('contact', [], { stationary: b.stationary, supported: b.supported }, 'runtime')
        }
        const { action } = pending
        if (action === 'undo') {
          past.pop()
          future.push(active.source)
        } else {
          if (action === 'redo') future.pop()
          else future.length = 0
          past.push(active.source)
        }
        pending = undefined
        active = candidate
        publication++
        frame = undefined
        return active.recipe
      },
      'runtime',
      'pw.stale',
    )
  }
  function commit(candidate: Result<Candidate>) {
    return candidate.ok ? publish(candidate.value) : candidate
  }
  function pack(expectedPublication = publication) {
    return attempt(
      () => {
        check()
        if (publication !== expectedPublication) stale()
        return take(packWorldRecipe(active.source))
      },
      'effect',
      'pw.storage',
    )
  }
  return Object.freeze({
    scope,
    get source() {
      return active.source
    },
    get recipe() {
      return active.recipe
    },
    get publication() {
      return publication
    },
    get request() {
      return serial
    },
    get canUndo() {
      return past.length > 0
    },
    get canRedo() {
      return future.length > 0
    },
    get dirty() {
      return saved !== active.source.content
    },
    get fileRevision() {
      return revision
    },
    active: () =>
      attempt(() => {
        check()
        return Object.freeze({ cut: cut(), products: active.products, recipe: active.recipe })
      }),
    text: () => textOf(active.source),
    pack,
    stage,
    publish,
    cancel,
    /** Stage a batch under one expected publication and undo step. */
    edit: async (input: Edit) => edit(input),
    /** Validate and publish one argument change on the current snapshot. */
    change: (node: string, path: Path, value: unknown) => commit(stage(node, path, value)),
    /** Return a detached display-only recipe. It cannot be packed or published as detail. */
    preview: (node: string, path: Path, value: unknown) =>
      attempt(() => take(stage(node, path, value, 'preview')).recipe),
    stageUndo: () => history('undo'),
    stageRedo: () => history('redo'),
    undo: () => commit(history('undo')),
    redo: () => commit(history('redo')),
    /** Bind picks only after device completion of the current detail frame. */
    confirm: (seen: FrameKey) =>
      attempt(() => {
        check()
        if (
          !match(scope, seen.scope) ||
          ![seen.seq, seen.tick, seen.device].every((v) => Number.isSafeInteger(v) && v >= 0) ||
          !seen.view ||
          seen.publication !== publication ||
          seen.quality !== 'detail' ||
          (frame &&
            (seen.device < frame.device ||
              (seen.device === frame.device && (seen.seq <= frame.seq || seen.tick < frame.tick))))
        )
          stale()
        frame = deepFreeze(structuredClone(seen))
      }),
    /** Resolve a checked hit through its original node and argument addresses. */
    locate: (seen: FrameKey, hit: Hit) =>
      attempt(() => {
        check()
        if (!frame || canonical(frame) !== canonical(seen)) stale()
        const address = at(active.source, hit.node, hit.path).address
        return deepFreeze({
          node: hit.node,
          key: [...hit.key],
          inputPaths: [address],
          definition: take(active.source.span(address)),
        })
      }),
    /** Save with host compare-and-swap. Delayed success never marks later edits clean. */
    async save(expectedFileRevision = revision): Promise<Result<string>> {
      if (!ports.save || writing || expectedFileRevision !== revision)
        return attempt(() => reject('conflict', [], {}, 'effect'))
      const packed = pack()
      if (!packed.ok) return packed
      writing = true
      const content = active.source.content
      try {
        const result = await ports.save(JSON.stringify(packed.value), revision)
        check()
        if (result.ok) {
          revision = result.value
          saved = content
        }
        return result
      } catch (e) {
        return err(asIssue(e, 'effect', 'pw.storage'))
      } finally {
        writing = false
      }
    },
    dispose() {
      if (!closed) {
        closed = true
        cancel()
        past.length = 0
        future.length = 0
        frame = undefined
      }
    },
  })
}
export type WorldDocument = ReturnType<typeof open>
/** Start a new authoring generation and evaluate its first detailed publication. */
export function openWorldDocument(plan: ProceduralPlan, ports: AuthorPorts = {}): Result<WorldDocument> {
  return attempt(() => open(plan, ports), 'runtime', 'pw.incomplete')
}
/** Open a root plus TALUS text, or a single portable delivery in either host. */
export function openRecipe(
  worldText: string,
  talusText = '',
  ports: AuthorPorts = {},
): Result<WorldDocument> {
  return attempt(
    () => {
      budget(limits, 'packageBytes', size(worldText))
      const entry = 'red-mesa.world.json'
      const packaged = declarationReader(
        (value) =>
          typeof value === 'object' &&
          value !== null &&
          'kind' in value &&
          value.kind === 'procedural-world-package',
      ).json(worldText)
      const source = take(
        readWorldRecipe(
          packaged
            ? { packageText: worldText }
            : {
                entry,
                files: [
                  { path: entry, text: worldText },
                  { path: 'talus.model.json', text: talusText },
                ],
              },
        ),
      )
      return take(openWorldDocument(take(compileProceduralWorld(source)), ports))
    },
    'validation',
    'pw.schema',
  )
}
