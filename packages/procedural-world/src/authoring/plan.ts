import {
  compileExecution,
  type Scope,
  type Ticket,
  type Unit,
  type Work,
  type ExecutionPlan,
} from 'everlight-engine/execution'
import { attempt, asIssue, ok, type Result } from 'everlight-engine/result'
import {
  deepFreeze,
  digest,
  operations,
  reject,
  take,
  budget,
  type Recipe,
  type Node,
  type Limits,
} from './schema.js'
import type { WorldSource } from './source.js'

export type WorldCut = Readonly<{
  scope: Scope
  publication: number
  source: string
  content: string
  products: Readonly<Record<string, string>>
}>
export type BuildRequest = {
  scope: Scope
  basePublication: number
  request: number
  kind: 'preview' | 'detail'
  previous?: ProductSet
}
export type Product = Readonly<{ id: string; key: string; scope: string; value: unknown }>
export type ProductSet = Readonly<Record<string, Product>>
export type BuildPorts = {
  signal?: AbortSignal
  produce?: (node: Node, inputs: ProductSet, ticket: Ticket) => unknown
}
export type Candidate = Readonly<{
  scope: Scope
  basePublication: number
  request: number
  kind: 'preview' | 'detail'
  recipe: Recipe
  source: WorldSource
  products: ProductSet
  keys: WorldCut['products']
  rebuilt: readonly string[]
  reused: readonly string[]
  ticket: Ticket
}>
export type ProceduralPlan = Readonly<{
  source: WorldSource
  order: readonly string[]
  execution: ExecutionPlan
  evaluate: (request: BuildRequest, ports?: BuildPorts) => Promise<Result<Candidate>>
}>
function schedule(source: WorldSource) {
  const contracts: Record<string, 'value'> = {}
  const work: Record<string, Work> = {}
  const children: Unit[] = source.recipe.nodes.map((node) => {
    const op = operations[node.op]
    contracts[op.out] = 'value'
    work[node.id] = {
      inputs: op.read,
      outputs: { value: op.out },
      writes: [node.id],
      effects: [],
      executor: 'cpu',
    }
    return {
      kind: 'unit',
      id: node.id,
      work: node.id,
      clock: 'author',
      when: { kind: 'request', channel: 'build' },
      reads: Object.fromEntries(
        Object.entries(node.read).map(([slot, child]) => [
          slot,
          { mode: 'hold', from: { child, port: 'value' } },
        ]),
      ),
    }
  })
  return take(
    compileExecution(
      {
        version: 1,
        sources: {},
        maps: {},
        root: { kind: 'group', id: 'generate', pause: 'independent', inputs: {}, outputs: {}, children },
      },
      { work, contracts },
    ),
  )
}
const schedules = new WeakMap<WorldSource, ExecutionPlan>()
const provenance = new WeakMap<ProductSet, { scope: Scope; produce: BuildPorts['produce'] }>()
/** Compile typed data dependencies into an isolated author-clock Execution plan. */
export function compileProceduralWorld(source: WorldSource): Result<ProceduralPlan> {
  return attempt(
    () => {
      const execution = schedule(source)
      schedules.set(source, execution)
      return Object.freeze({
        source,
        order: source.order,
        execution,
        async evaluate(request: BuildRequest, ports: BuildPorts = {}) {
          return attempt(() => evaluateNow(source, request, ports), 'runtime', 'pw.incomplete')
        },
      })
    },
    'compile',
    'pw.operation',
  )
}
export function evaluateNow(
  source: WorldSource,
  request: BuildRequest,
  ports: BuildPorts = {},
  parent?: WorldSource,
): Candidate {
  const { kind, basePublication, previous } = request
  const scope = Object.freeze({ ...request.scope })
  if (
    (kind !== 'preview' && kind !== 'detail') ||
    !Number.isSafeInteger(basePublication) ||
    basePublication < 0
  )
    reject('schema', ['request'])
  if (previous) {
    const cache = provenance.get(previous)
    if (
      !cache ||
      cache.scope.id !== scope.id ||
      cache.scope.generation !== scope.generation ||
      cache.produce !== ports.produce
    )
      reject('stale', ['previous'], {}, 'runtime')
  }
  const { recipe } = source
  const nodes = new Map(recipe.nodes.map((n) => [n.id, n]))
  // Edits address args only. Share the compiled graph, never its open session.
  const plan = schedules.get(source) ?? (parent && schedules.get(parent)) ?? schedule(source)
  schedules.set(source, plan)
  const products: Record<string, Product> = Object.create(null)
  const keys: Record<string, string> = {}
  const reused: string[] = [],
    rebuilt: string[] = []
  let ticket: Ticket | undefined
  const live = () => {
    if (ports.signal?.aborted) reject('cancelled', [], {}, 'runtime')
  }
  live()
  const session = take(
    plan.open({
      scope,
      sources: {},
      initial: {},
      authorize: (_, work) => ok(Object.fromEntries(work.writes.map((k) => [k, k]))),
      prepare(job) {
        try {
          live()
          const node = nodes.get(job.work)!
          const op = operations[node.op]
          const read = Object.fromEntries(
            Object.entries(node.read).map(([slot, id]) => [slot, products[id]]),
          )
          const deps = Object.fromEntries(Object.entries(read).map(([slot, x]) => [slot, x.key]))
          const key = digest({
            op: source.delivery.lock.operations[node.op],
            id: node.id,
            args: node.args,
            deps,
            space: recipe.space,
            seed: op.seeded ? recipe.seed : null,
            asset: node.op === 'rig@1' ? recipe.assets[node.args.asset].digest : null,
            detail: node.op === 'rig@1' || node.op === 'tiles@1' ? kind : null,
          })
          keys[node.id] = key
          if (previous && Object.hasOwn(previous, node.id) && previous[node.id].key === key) {
            products[node.id] = previous[node.id]
            reused.push(node.id)
          } else {
            const value = ports.produce
              ? ports.produce(node, Object.freeze(read), job.ticket)
              : node.args
            if (value instanceof Promise) reject('incomplete', [], { node: node.id }, 'runtime')
            products[node.id] = Object.freeze({ id: node.id, key, scope: op.scope, value })
            rebuilt.push(node.id)
          }
          if (node.id === recipe.emit) ticket = job.ticket
          return {
            status: 'ready',
            outputs: [
              {
                scope,
                clock: 'author',
                at: job.ticket.at,
                revision: job.ticket.run,
                source: [...job.ticket.path, 'value'],
              },
            ],
          }
        } catch (e) {
          return { status: 'failed', error: asIssue(e, 'runtime', 'pw.incomplete'), retry: false }
        }
      },
      commit: () => ({ status: 'committed', warnings: [] }),
      discard() {},
    }),
  )
  try {
    const report = take(
      session.advance({
        scope,
        seq: request.request,
        clock: 'author',
        channel: 'build',
        through: request.request,
        inputs: [],
        cuts: {},
      }),
    )
    for (const n of report.notices)
      if (n.receipt.status === 'failed') take({ ok: false, error: n.receipt.error })
    live()
    if (
      !ticket ||
      report.waiting.length ||
      report.pending.length ||
      Object.keys(keys).length !== nodes.size
    )
      reject('incomplete', [], {}, 'runtime')
    provenance.set(products, { scope, produce: ports.produce })
    return Object.freeze({
      scope,
      kind,
      basePublication,
      request: request.request,
      recipe,
      source,
      ticket,
      keys: deepFreeze(keys),
      products: Object.freeze(products),
      rebuilt: Object.freeze(rebuilt),
      reused: Object.freeze(reused),
    })
  } finally {
    session.dispose()
  }
}

/** Count each acquired CPU and device allocation once until its last lease is returned. */
export function worldBudget(policy: Limits) {
  const live = new Map<object, { cpuBytes: number; deviceBytes: number; owners: number }>()
  const usage = { cpuBytes: 0, deviceBytes: 0 }
  return {
    usage: () => ({ ...usage }),
    reserve(resource: object, cpuBytes: number, deviceBytes: number) {
      return attempt(
        () => {
          const existing = live.get(resource)
          if (existing && (existing.cpuBytes !== cpuBytes || existing.deviceBytes !== deviceBytes))
            reject('conflict', [], {}, 'runtime')
          const entry = existing ?? { cpuBytes, deviceBytes, owners: 0 }
          if (!existing) {
            for (const k of ['cpuBytes', 'deviceBytes'] as const) {
              budget(policy, k, entry[k], [], 'runtime')
              budget(policy, k, usage[k] + entry[k], [], 'runtime')
            }
            usage.cpuBytes += cpuBytes
            usage.deviceBytes += deviceBytes
            live.set(resource, entry)
          }
          entry.owners++
          let released = false
          return () => {
            if (released) return
            released = true
            if (--entry.owners === 0) {
              usage.cpuBytes -= cpuBytes
              usage.deviceBytes -= deviceBytes
              live.delete(resource)
            }
          }
        },
        'runtime',
        'pw.budget',
      )
    },
  }
}
