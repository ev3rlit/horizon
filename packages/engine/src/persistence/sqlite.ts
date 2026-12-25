/**
 * Store saved games on Node.js with SQLite.
 * @module
 */
import type { DatabaseSync } from 'node:sqlite'
import { attempt, EngineFault, issue, type Result } from '../result.js'
import { cancelled, conflict, type SaveStore } from './store.js'

/** The host owns the connection. Each insertion or conditional update is a
 * single SQLite statement, including when competing across processes. */
export function sqliteStore(db: DatabaseSync): Result<SaveStore> {
  return attempt<SaveStore>(
    () => {
      function independent() {
        if (db.isTransaction)
          throw new EngineFault(
            issue('save.transaction', {
              kind: 'rejection',
              phase: 'effect',
              context: { committed: false },
            }),
          )
      }
      independent()
      db.exec(
        'CREATE TABLE IF NOT EXISTS everlight_saves (slot TEXT PRIMARY KEY, revision INTEGER NOT NULL, data TEXT NOT NULL) STRICT',
      )
      const read = db.prepare('SELECT revision, data AS text FROM everlight_saves WHERE slot=?')
      const insert = db.prepare(
        'INSERT INTO everlight_saves(slot,revision,data) VALUES (?,1,?) ON CONFLICT(slot) DO NOTHING',
      )
      const update = db.prepare(
        'UPDATE everlight_saves SET revision=revision+1, data=? WHERE slot=? AND revision=?',
      )
      return {
        read(key, signal) {
          if (signal?.aborted) return cancelled()
          return attempt(
            () => {
              independent()
              const row = read.get(key)
              if (!row) return null
              if (typeof row.revision !== 'number' || typeof row.text !== 'string')
                throw TypeError('Invalid save row')
              return { revision: row.revision, text: row.text }
            },
            'effect',
            'save.read',
          )
        },
        write(key, expected, text, signal) {
          if (signal?.aborted) return cancelled()
          return attempt(
            () => {
              independent()
              const result = expected === 0 ? insert.run(key, text) : update.run(text, key, expected)
              if (Number(result.changes) !== 1) throw new EngineFault(conflict(expected).error)
              return expected + 1
            },
            'effect',
            'save.write',
          )
        },
      }
    },
    'effect',
    'save.open',
  )
}
