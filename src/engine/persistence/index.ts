import { z } from 'zod'
import { checkTree, freeze } from '../declarations.js'
import { id as slotSchema } from '../composition/schema.js'
import { readSnapshot, type Snapshot } from '../composition/snapshot.js'
import type { GamePlan, Observers, Simulation } from '../composition/simulation.js'
import { asIssue, attempt, EngineFault, err, issue, ok, type Result } from '../result.js'
import { persistenceSchema, readSave, type Save } from './schema.js'
import { cancelled, type SaveStore } from './store.js'
export { memoryStore, type Entry, type SaveStore } from './store.js'
export * from './schema.js'

export type Migration = (snapshot: Snapshot) => Result<Snapshot>
export type Migrations = Readonly<Record<string, Migration>>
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
  for (const [index, step] of ir.policies.entries()) {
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
      const result = await store.write(name, expected, JSON.stringify(entry), signal)
      if (!result.ok) return err(result.error)
      if (result.value !== revision)
        return err(issue('save.receipt', { phase: 'effect', kind: 'invariant' }))
      return ok(revision)
    } catch (e) {
      return err(asIssue(e, 'effect', 'save.write'))
    }
  }

  async function load(slot: string, signal?: AbortSignal): Promise<Result<Save>> {
    if (signal?.aborted) return cancelled()
    let data
    try {
      const result = await store.read(key(slot), signal)
      if (signal?.aborted) return cancelled()
      if (!result.ok) return err(result.error)
      if (result.value === null)
        return err(issue('save.missing', { kind: 'rejection', phase: 'effect', context: { id, slot } }))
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
          const next = step.convert(snapshot)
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
  async function resume(slot: string, plan: GamePlan, observers: Observers = {}, signal?: AbortSignal) {
    const saved = await load(slot, signal)
    if (!saved.ok) return saved
    if (signal?.aborted) return cancelled()
    const { revision, snapshot } = saved.value
    const restored = plan.tryRestore(snapshot, observers)
    return restored.ok ? ok({ run: restored.value, revision }) : restored
  }
  return Object.freeze({ ir, save, load, resume })
}
export const compilePersistenceResult = (source: unknown, store: SaveStore, migrations?: Migrations) =>
  attempt(() => compilePersistence(source, store, migrations), 'compile', 'save.invalidPolicy')
