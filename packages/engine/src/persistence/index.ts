/**
 * Save and load games in slots, with version migration and automatic saving.
 * @module
 */
import { z } from 'zod'
import { checkSnapshotTree } from '../composition/game-tree.js'
import { checkTree, freeze } from '../declarations.js'
import { id as slotSchema } from '../composition/schema.js'
import { keyOf } from '../composition/model.js'
import { readSnapshot, type Snapshot } from '../composition/snapshot.js'
import type { GamePlan, Observers, Simulation } from '../composition/simulation.js'
import { asIssue, attempt, EngineFault, err, issue, ok, resultSchema, type Result } from '../result.js'
import { persistenceSchema, readSave, type Save } from './schema.js'
import { cancelled, entrySchema, type SaveStore } from './store.js'
import { watchChanges, type Binding, type WatchOptions } from './watch.js'
export type { WatchOptions, SaveWatcher } from './watch.js'
export { memoryStore, type Entry, type SaveStore } from './store.js'
export * from './schema.js'

export type Migration = (snapshot: Snapshot) => Result<Snapshot>
export type Migrations = Readonly<Record<string, Migration>>
const convertedResult = resultSchema(z.unknown())
const readResult = resultSchema(entrySchema.nullable())
const writeResult = resultSchema(z.int().positive())
const expectedRevision = z
  .int()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER - 1)
function fail(
  code: string,
  path: (string | number)[],
  context: Record<string, string | number> = {},
): never {
  throw new EngineFault(issue(code, { phase: 'compile', path, context }))
}

/** A slot is scoped by the game, not by its version. Reading an older save
 * never modifies the slot. Publishing the migrated state is an explicit CAS. */
export function compilePersistence(source: unknown, store: SaveStore, migrations: Migrations = {}) {
  checkTree(source)
  const ir = freeze(persistenceSchema.parse(source))
  const { id, gameVersion } = ir
  const steps = new Map<number, { convert: Migration; index: number }>()
  const bindings = new Map<string, Binding>()
  for (const [index, step] of ir.policies.entries()) {
    if (step.kind === 'saveOnChange') {
      for (const [offset, ref] of step.refs.entries()) {
        const name = keyOf(ref)
        const path = ['policies', index, 'refs', offset]
        if (bindings.has(name)) fail('save.duplicateReference', path, { name })
        bindings.set(name, { ref, path })
      }
      continue
    }
    const { from, operation } = step
    if (from >= gameVersion || steps.has(from))
      fail('save.migrationVersion', ['policies', index, 'from'], { from })
    if (!Object.hasOwn(migrations, operation) || typeof migrations[operation] !== 'function')
      fail('save.unknownMigration', ['policies', index, 'operation'], { operation })
    steps.set(from, { convert: migrations[operation], index })
  }
  const key = (slot: string) => id + '/' + slotSchema.parse(slot)

  async function save(
    slot: string,
    source: Pick<Simulation, 'snapshot'>,
    expected = 0,
    signal?: AbortSignal,
  ): Promise<Result<number>> {
    if (signal?.aborted) return cancelled()
    try {
      const name = key(slot)
      expectedRevision.parse(expected)
      const revision = expected + 1
      // Capture before yielding to the adapter. Later ticks cannot alter an in-flight write.
      const entry = readSave({
        kind: 'everlight.save',
        version: 1,
        id,
        slot,
        gameVersion,
        revision,
        snapshot: source.snapshot(),
      })
      const receipt = await store.write(name, expected, JSON.stringify(entry), signal)
      checkTree(receipt)
      const result = writeResult.parse(receipt)
      if (!result.ok) return err(result.error)
      if (result.value !== revision)
        return err(issue('save.receipt', { phase: 'effect', kind: 'invariant' }))
      return ok(revision)
    } catch (e) {
      return err(asIssue(e, 'effect', 'save.write'))
    }
  }

  /** Absence is a normal result when opening a slot for the first time.
   * An adapter error, even one named save.missing, must not imply absence. */
  async function find(slot: string, signal?: AbortSignal): Promise<Result<Save | null>> {
    if (signal?.aborted) return cancelled()
    let data
    try {
      const response = await store.read(key(slot), signal)
      if (signal?.aborted) return cancelled()
      checkTree(response)
      const result = readResult.parse(response)
      if (!result.ok) return err(result.error)
      if (result.value === null) return ok(null)
      data = result.value
    } catch (e) {
      return err(asIssue(e, 'effect', 'save.read'))
    }
    const parsed = attempt(() => readSave(JSON.parse(data.text)), 'validation', 'save.invalid')
    if (!parsed.ok) return parsed
    const record = parsed.value
    if (record.id !== id || record.slot !== slot)
      return err(issue('save.identity', { phase: 'validation' }))
    if (record.revision !== data.revision)
      return err(issue('save.revision', { phase: 'validation', path: ['revision'] }))
    if (record.gameVersion > gameVersion)
      return err(
        issue('save.newer', {
          phase: 'validation',
          path: ['gameVersion'],
          context: { saved: record.gameVersion, gameVersion },
        }),
      )
    let snapshot = record.snapshot
    for (let from = record.gameVersion; from < gameVersion; from++) {
      const step = steps.get(from)
      if (!step)
        return err(
          issue('save.migrationMissing', { phase: 'compile', path: ['gameVersion'], context: { from } }),
        )
      const converted = attempt(
        () => {
          const output = step.convert(snapshot)
          checkSnapshotTree(output, 'conversion')
          const next = convertedResult.parse(output)
          if (!next.ok) throw new EngineFault(next.error)
          return freeze(readSnapshot(next.value))
        },
        'compile',
        'save.invalidMigration',
      )
      if (!converted.ok)
        return err(
          issue('save.migration', {
            phase: 'compile',
            kind: converted.error.kind,
            path: ['policies', step.index],
            context: { from },
            cause: converted.error,
          }),
        )
      snapshot = converted.value
    }
    return ok(freeze({ ...record, gameVersion, snapshot }))
  }
  async function load(slot: string, signal?: AbortSignal): Promise<Result<Save>> {
    const result = await find(slot, signal)
    if (!result.ok) return result
    if (result.value === null)
      return err(issue('save.missing', { kind: 'rejection', phase: 'effect', context: { id, slot } }))
    return ok(result.value)
  }

  async function resume(slot: string, plan: GamePlan, observers: Observers = {}, signal?: AbortSignal) {
    const saved = await load(slot, signal)
    if (!saved.ok) return saved
    if (signal?.aborted) return cancelled()
    const { revision, snapshot } = saved.value
    const restored = plan.tryRestore(snapshot, observers)
    return restored.ok ? ok({ run: restored.value, revision }) : restored
  }
  function watch(slot: string, run: Simulation, options: WatchOptions = {}) {
    return attempt(
      () => {
        key(slot)
        const revision = expectedRevision.parse(options.revision ?? 0)
        if (!bindings.size) fail('save.noTriggers', ['policies'])
        return watchChanges(
          run,
          [...bindings.values()],
          revision,
          (snapshot, expected) => save(slot, { snapshot: () => snapshot }, expected),
          options.onError,
        )
      },
      'compile',
      'save.watch',
    )
  }
  return Object.freeze({ ir, save, find, load, resume, watch })
}
export const compilePersistenceResult = (source: unknown, store: SaveStore, migrations?: Migrations) =>
  attempt(() => compilePersistence(source, store, migrations), 'compile', 'save.invalidPolicy')
