import { z } from 'zod'
import {
  compilePersistence,
  err,
  issue,
  ok,
  persistence,
  readSave,
  restoreGame,
  saveSchema,
  type SaveStore,
  type EngineIssue,
} from './core.js'
import { readOperand, located } from './input.js'
import { serializeJSON } from './json.js'
import { remapSource } from './locations.js'
import { checkCancelled, reject, unwrap, type Environment } from './protocol.js'

export const streamSaves = z.array(saveSchema).max(16384)
const detail = z.array(z.union([z.string(), z.int().nonnegative()]))

/** Private to one replay. Records come from a complete declaration and
 * leave as one declaration. No save slot in the project is mutated. */
export async function streamStorage(
  env: Environment,
  world: string,
  slots: ReadonlySet<string>,
  file?: string,
) {
  const id = 'stream.' + world
  const records = new Map<string, { revision: number; text: string; source?: number }>()
  const key = (slot: string) => id + '/' + slot
  const store: SaveStore = {
    read(address, signal) {
      checkCancelled(signal)
      const entry = records.get(address)
      return ok(entry ? { revision: entry.revision, text: entry.text } : null)
    },
    write(address, expected, text, signal) {
      checkCancelled(signal)
      if ((records.get(address)?.revision ?? 0) !== expected)
        return err(
          issue('save.conflict', {
            kind: 'rejection',
            phase: 'effect',
            context: { expected, committed: false },
          }),
        )
      const revision = expected + 1
      records.set(address, { revision, text })
      return ok(revision)
    },
  }
  const input = file ? await readOperand(env, file, 'saves') : undefined
  if (input) {
    const policy = compilePersistence(persistence(id, 1), store)
    const saves = input.interpret(streamSaves.parse)
    for (const [index, record] of saves.entries()) {
      checkCancelled(env.signal)
      const { slot, revision } = record
      input.interpret(() => {
        if (record.id !== id)
          reject('save.identity', [index, 'id'], '월드의 저장 ID가 다릅니다.', { expected: id })
        if (!slots.has(slot))
          reject('save.identity', [index, 'slot'], '이 월드에 없는 구역입니다.', { slot })
        if (records.has(key(slot)))
          reject('save.duplicate', [index, 'slot'], '구역마다 저장본 하나만 지정하세요.', { slot })
      })
      records.set(key(slot), { revision, text: serializeJSON(record), source: index })
      const result = await policy.load(slot, env.signal)
      const saved = located(
        remapSource(input.diagnose, input.diagnose, (path) => [index, ...path]),
        () => unwrap(result),
      )
      // A dormant chunk must not silently carry a corrupt cursor. This
      // uses only the embedded game. The asset is linked on the first visit.
      const snapshot = remapSource(input.diagnose, input.diagnose, (path) => [
        index,
        'snapshot',
        ...path,
      ])
      located(snapshot, () => restoreGame(saved.snapshot).dispose())
    }
  }
  return {
    store,
    exportRecords() {
      const out = []
      for (const slot of slots) {
        const entry = records.get(key(slot))
        if (entry) out.push(readSave(JSON.parse(entry.text)))
      }
      return out
    },
    locations(error: EngineIssue) {
      const slot = error.context.chunk
      if (!input || typeof slot !== 'string' || !error.code.startsWith('snapshot.')) return []
      const index = records.get(key(slot))?.source
      if (index === undefined) return []
      const path = detail.safeParse(error.context.detailPath)
      return input.diagnose({ ...error, path: [index, 'snapshot', ...(path.success ? path.data : [])] })
    },
  }
}
