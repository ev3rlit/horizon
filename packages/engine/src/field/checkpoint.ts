import { z } from 'zod'
import { digest } from '../bundle/data.js'
import { checkTree, freeze, sameData } from '../declarations.js'
import { belongsTo, inventoryFormat } from './transfer-link.js'
import { capture, restore, type Contributor, type Receiver, type Boundary } from '../execution/bundle.js'
import type { ExecutionPlan } from '../execution/types.js'
import { id } from '../identifier.js'
import { entrySchema, type SaveStore } from '../persistence/store.js'
import { asIssue, EngineFault, err, issue, ok, type Result } from '../result.js'
import {
  openExecutionWorld,
  type ExecutionWorld,
  type WorldProgram,
  type SavedExecutionWorld,
} from '../worlds/execution.js'

const counter = z.int().nonnegative()
const pageSchema = z.strictObject({ id, format: z.string().min(1), text: z.string() })
const descriptor = pageSchema.omit({ text: true }).extend({ length: counter, digest: z.string().min(1) })
const manifest = z.strictObject({ storeRevision: z.int().positive(), pages: z.array(descriptor) })
export type CheckpointPage = Readonly<z.output<typeof pageSchema>>
type Slot = Readonly<{ store: SaveStore; key: string; plan: string }>
export type CheckpointOptions = Slot &
  Readonly<{
    expected: number
    cursor: number
    seed: number
    pages?: readonly CheckpointPage[]
    contributors?: readonly Contributor[]
  }>
export type RecoveryOptions<S> = Slot &
  Readonly<{
    execution: ExecutionPlan
    program: WorldProgram<S>
    participants?: readonly Receiver[]
    prediction?: boolean
  }>
export type Recovered<S> = Readonly<{
  revision: number
  boundary: Boundary
  world: ExecutionWorld<S>
  pages: readonly CheckpointPage[]
  participants: Readonly<Record<string, unknown>>
}>
function invalid(reason: string): never {
  throw new EngineFault(issue('field.checkpoint', { phase: 'effect', context: { reason } }))
}
function take<T>(result: Result<T>): T {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
const predictions = new WeakSet<object>()
const pageKey = (key: string, checksum: string) => JSON.stringify(['field.page', key, checksum])

async function verifiedPage(store: SaveStore, key: string, p: z.output<typeof descriptor>) {
  const entry = entrySchema.parse(take(await store.read(pageKey(key, p.digest))))
  if (entry.revision !== 1 || entry.text.length !== p.length || digest(entry.text) !== p.digest)
    invalid('page')
  return { id: p.id, format: p.format, text: entry.text }
}

/** Only the root replacement publishes a new recovery point. Unreferenced pages are safe to reclaim later. */
export async function checkpoint<S extends { revision: number }>(
  world: ExecutionWorld<S>,
  options: CheckpointOptions,
): Promise<Result<number>> {
  try {
    const { key, plan, store, expected, seed, cursor } = options
    if (predictions.has(world)) invalid('prediction')
    if (!key || !plan) invalid('slot')
    counter.parse(expected)
    const commit = world.read()
    const saved = take(world.snapshot())
    const revision = commit.state.revision
    const contributors = (options.contributors ?? []).map((member) => {
      const { id, format, read } = member
      if (format === inventoryFormat && !belongsTo(read, commit))
        throw new EngineFault(issue('execution.bundle.revision', { kind: 'rejection', path: [id] }))
      // A preceding reader can change the next descriptor. Use the checked
      // values throughout capture and preserve the original method receiver.
      return { id, format, read: () => read.call(member) }
    })
    const pages = z.array(pageSchema).parse(options.pages ?? [])
    const refs = pages.map((p) => ({
      id: p.id,
      format: p.format,
      length: p.text.length,
      digest: digest(p.text),
    }))
    if (new Set(pages.map((p) => p.id)).size !== pages.length) invalid('duplicate')
    const bundle = take(
      capture(
        {
          plan,
          scope: saved.execution.scope.id,
          revision,
          timeUs: saved.at,
          cursor,
          seed,
        },
        [
          { id: 'world', format: 'execution.world.v1', read: () => ({ revision, value: saved }) },
          {
            id: 'pages',
            format: 'field.pages.v1',
            read: () => ({
              revision,
              value: manifest.parse({ pages: refs, storeRevision: expected + 1 }),
            }),
          },
          ...contributors,
        ],
      ),
    )
    if (world.read() !== commit) invalid('boundary')
    const text = JSON.stringify(bundle)
    for (const [index, p] of pages.entries()) {
      const ref = refs[index],
        path = pageKey(key, ref.digest)
      if (take(await store.read(path)) === null) {
        const write = await store.write(path, 0, p.text)
        if (!write.ok && write.error.code !== 'save.conflict') throw new EngineFault(write.error)
      }
      await verifiedPage(store, key, ref)
    }
    try {
      const write = await store.write(key, expected, text)
      if (write.ok && write.value === expected + 1) return ok(write.value)
      if (!write.ok && write.error.code === 'save.conflict') return write
      if (!write.ok) throw new EngineFault(write.error)
      invalid('revision')
    } catch (error) {
      // A reply may be lost after commit. Resolve only an exact read-back, never repeat the write.
      const actual = take(await store.read(key))
      if (actual?.revision === expected + 1 && actual.text === text) return ok(actual.revision)
      throw error
    }
  } catch (error) {
    return err(asIssue(error, 'effect', 'field.checkpoint'))
  }
}

/** Prepare an isolated new generation and verify all participants and immutable pages before activation. */
export async function recover<S extends { revision: number }>(
  options: RecoveryOptions<S>,
): Promise<Result<Recovered<S>>> {
  const { key, store, plan, program, execution, prediction } = options
  let world: ExecutionWorld<S> | undefined
  try {
    const participants = (options.participants ?? []).map((receiver): Receiver => {
      const { id, format, prepare } = receiver
      return {
        id,
        format,
        prepare(value, header) {
          // A valid checksum on an older store can still cover two
          // different snapshots. Check before any inventory transformation.
          if (format === inventoryFormat && (!world || !sameData(value, world.read().state)))
            invalid('inventory')
          return prepare.call(receiver, value, header)
        },
      }
    })
    const entry = entrySchema.parse(take(await store.read(key)))
    const document: unknown = JSON.parse(entry.text)
    checkTree(document)
    let refs: z.output<typeof manifest> | undefined
    let boundary: Boundary | undefined
    const candidate = take(
      restore(document, {
        scope: program.scope.id,
        plan,
        participants: [
          {
            id: 'pages',
            format: 'field.pages.v1',
            prepare(value, header) {
              refs = manifest.parse(value)
              boundary = header
              if (
                refs.storeRevision !== entry.revision ||
                new Set(refs.pages.map((p) => p.id)).size !== refs.pages.length
              )
                invalid('manifest')
              return { value: refs }
            },
          },
          {
            id: 'world',
            format: 'execution.world.v1',
            prepare(value, header) {
              world = take(openExecutionWorld(execution, program, value as SavedExecutionWorld))
              const current = world.read()
              if (current.at !== header.timeUs || current.state.revision !== header.revision)
                invalid('boundary')
              return { value: world }
            },
          },
          ...participants,
        ],
      }),
    )
    try {
      if (!refs || !boundary || !world) invalid('missing')
      const pages: CheckpointPage[] = []
      for (const p of refs.pages) pages.push(await verifiedPage(store, key, p))
      const installed = candidate.install()
      if (prediction) predictions.add(world)
      return ok(
        Object.freeze({
          revision: entry.revision,
          boundary,
          world,
          pages: freeze(pages),
          participants: Object.freeze(
            Object.fromEntries(participants.map((p) => [p.id, installed[p.id]])),
          ),
        }),
      )
    } catch (error) {
      candidate.discard()
      throw error
    }
  } catch (error) {
    world?.dispose()
    return err(asIssue(error, 'effect', 'field.checkpoint'))
  }
}
