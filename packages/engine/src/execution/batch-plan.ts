import { z } from 'zod'
import { checkTree, freeze, sameData } from '../declarations.js'
import { EngineFault, type Result, type SourcePath } from '../result.js'
import { link, type Node } from './link.js'
import { compileExecution } from './plan.js'
import {
  executionRegistrationSchema,
  executionBatchSchema,
  executionBatchSnapshotSchema,
} from './batch-schema.js'
import { get, registrySchema, reject } from './schema.js'
import type {
  ExecutionAdapter,
  ExecutionBatchSnapshot,
  ExecutionBatchSource,
  ExecutionRegistration,
} from './batch-types.js'

const limits = z.strictObject({ workBytes: z.int().nonnegative(), replyBytes: z.int().nonnegative() })

export function take<T>(result: Result<T>, prefix: SourcePath = []): T {
  if (!result.ok) throw new EngineFault({ ...result.error, path: [...prefix, ...result.error.path] })
  return result.value
}

export function detach<T>(input: T): T {
  checkTree(input)
  return freeze(structuredClone(input))
}

// Profile and configuration equality must preserve the distinction between -0 and +0.
export function identical(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((name) => Object.hasOwn(b, name) && identical(Reflect.get(a, name), Reflect.get(b, name)))
  )
}

function key(item: ExecutionRegistration) {
  return JSON.stringify([item.id, item.version, item.schema])
}

/** Capture functions by value. A later change to the caller's table cannot replace an operation. */
export function register(adapters: readonly ExecutionAdapter[]) {
  const table = new Map<string, ExecutionAdapter>()
  if (!Array.isArray(adapters)) reject('adapter', ['adapters'])
  for (const [i, item] of adapters.entries()) {
    const registration = executionRegistrationSchema.safeParse(item?.registration)
    if (!registration.success || table.has(key(registration.data)))
      reject('adapter', ['adapters', i, 'registration'])
    const { work, validate, authorize, compute, validateResult, prepare } = item
    if (![validate, authorize, compute, validateResult, prepare].every((f) => typeof f === 'function'))
      reject('adapter', ['adapters', i])
    checkTree(work)
    const parsed = registrySchema.shape.work.safeParse(work)
    if (!parsed.success)
      reject('adapter', ['adapters', i, 'work', ...parsed.error.issues[0].path.map(String)])
    table.set(
      key(registration.data),
      freeze({
        registration: registration.data,
        work: parsed.data,
        validate,
        authorize,
        compute,
        validateResult,
        prepare,
      }),
    )
  }
  return (item: ExecutionRegistration) => table.get(key(item)) ?? reject('adapter', ['adapter'])
}

export function preparePair(nodes: Node[]) {
  const [a, b, c] = nodes
  if (
    nodes.length !== 3 ||
    a.reads.length ||
    b.reads.length ||
    a.work.effects.length ||
    b.work.effects.length ||
    !c.dependencies.has(a) ||
    !c.dependencies.has(b)
  )
    reject('unsupported', ['placement'])
}

export type BatchPlan = ReturnType<typeof batchPlan>
export function batchPlan(
  find: ReturnType<typeof register>,
  input: ExecutionBatchSource,
  saved?: ExecutionBatchSnapshot,
) {
  const source = detach(input)
  const shape = executionBatchSchema.safeParse(source)
  if (!shape.success) {
    const path = shape.error.issues[0].path.map((k) => (typeof k === 'number' ? k : String(k)))
    reject(path[0] === 'adapter' ? 'adapter' : 'unsupported', path)
  }
  return linkBatch(find, source, saved)
}

// The policy job already owns a detached, schema-checked and frozen source.
// Linking remains per admission: adapters, authorizations and resume data can change.
export function linkBatch(
  find: ReturnType<typeof register>,
  source: ExecutionBatchSource,
  saved?: ExecutionBatchSnapshot,
) {
  const adapter = find(source.adapter)
  const { document, registry, sessions } = source
  const plan = take(compileExecution(document, registry))
  const graph = link(plan.document, registry)
  if (graph.clocks.size !== 1 || graph.sources.size || Object.keys(document.maps).length)
    reject(
      'unsupported',
      graph.sources.size ? ['sources'] : Object.keys(document.maps).length ? ['maps'] : ['root'],
    )
  const [clock, nodes] = [...graph.clocks][0]
  const first = nodes[0].rate
  for (const node of nodes) {
    const work = node.work
    if (
      !node.rate ||
      !first ||
      BigInt(node.rate.count) * BigInt(first.window) !== BigInt(first.count) * BigInt(node.rate.window)
    )
      reject('unsupported', [...node.origin, 'when'])
    if (
      work.executor !== 'cpu' ||
      work.effects.some((k) => k !== 'publish') ||
      (work.effects.length && node !== nodes.at(-1))
    )
      reject('unsupported', [...node.origin, 'work'])
    if (!sameData(get(adapter.work, node.unit.work), work)) reject('adapter', [...node.origin, 'work'])
    for (const { name, read, port } of node.reads) {
      if (!port.producer || read.mode !== 'same' || read.map || read.initial)
        reject('unsupported', [...node.origin, 'reads', name])
    }
    for (const port of node.outputs.values())
      if (registry.contracts[port.contract] !== 'value')
        reject('unsupported', [...node.origin, 'work', 'outputs', port.name])
  }
  const resume = saved === undefined ? undefined : detach(saved)
  if (
    resume !== undefined &&
    (!executionBatchSnapshotSchema.safeParse(resume).success ||
      !sameData(resume.adapter, source.adapter) ||
      resume.sessions.length !== sessions.length)
  )
    reject('snapshot', ['resume'])
  const ids = new Map<string, number>()
  const budgets = sessions.map(({ scope, config }, i) => {
    const path = ['sessions', i]
    if (ids.has(scope.id)) reject('unsupported', [...path, 'scope', 'id'])
    ids.set(scope.id, i)
    if (config === undefined) reject('adapter', [...path, 'config'])
    const bounds = limits.safeParse(take(adapter.validate(config), [...path, 'config']))
    if (!bounds.success) reject('adapter', [...path, 'config'])
    const prior = resume?.sessions[i]
    if (prior) {
      if (
        !prior.snapshot ||
        !sameData(prior.scope, prior.snapshot.scope) ||
        !identical(prior.config, config)
      )
        reject('snapshot', ['resume', ...path])
      if (prior.scope.id !== scope.id || prior.scope.generation >= scope.generation)
        reject('generation', ['resume', ...path, 'scope'])
    }
    return bounds.data
  })
  return { plan, source, adapter, clock, nodes, resume, ids, budgets, graph }
}
