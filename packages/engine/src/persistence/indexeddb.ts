/**
 * Store saved games in the browser with IndexedDB.
 * @module
 */
import { asIssue, err, issue, ok, type Result } from '../result.js'
import { cancelled, conflict, entrySchema, type Entry, type SaveStore } from './store.js'

// The browser provides these interfaces. Expose only the capability the
// adapter uses so applications can still compile the core without lib.dom.
type Events = Pick<EventTarget, 'addEventListener'>
interface Request<T> extends Events {
  readonly result: T
  readonly error: unknown
}
interface ObjectStore {
  openCursor(key: string): Request<{ readonly value: unknown } | null>
  put(value: Entry, key: string): unknown
}
interface Transaction extends Events {
  readonly error: unknown
  objectStore(name: string): ObjectStore
  abort(): void
}
interface Database extends Events {
  readonly objectStoreNames: { contains(name: string): boolean }
  createObjectStore(name: string): unknown
  transaction(name: string, mode: 'readonly' | 'readwrite'): Transaction
  close(): void
}
export interface DatabaseFactory {
  open(name: string, version: number): Request<Database> & { readonly transaction: Transaction | null }
}
export type BrowserStore = SaveStore & { close(): void }
const table = 'everlight_saves'
const unavailable = () => err(issue('save.unavailable', { phase: 'effect' }))

function connection(db: Database): BrowserStore {
  let closed = false
  function close() {
    if (closed) return
    closed = true
    db.close()
  }
  db.addEventListener('versionchange', close)
  db.addEventListener('close', () => {
    closed = true
  })

  function execute<T>(
    key: string,
    mode: 'readonly' | 'readwrite',
    handle: (current: Entry | null, store: ObjectStore) => Result<T>,
    signal?: AbortSignal,
  ): Promise<Result<T>> {
    if (signal?.aborted) return Promise.resolve(cancelled())
    if (closed) return Promise.resolve(err(issue('save.closed', { kind: 'cancelled', phase: 'effect' })))
    const code = mode === 'readonly' ? 'save.read' : 'save.write'
    return new Promise((resolve) => {
      let transaction: Transaction
      let result: Result<T> | undefined
      let stopped = false
      function finish(value: Result<T>) {
        signal?.removeEventListener('abort', cancel)
        resolve(value)
      }
      function cancel() {
        try {
          transaction.abort()
          stopped = true
        } catch {
          // Once committing, abort is too late. Wait for the real outcome.
        }
      }
      try {
        transaction = db.transaction(table, mode)
        transaction.addEventListener('abort', () => {
          finish(stopped ? cancelled() : err(asIssue(transaction.error, 'effect', code)))
        })
        transaction.addEventListener('complete', () => {
          finish(result ?? err(issue('save.receipt', { kind: 'invariant', phase: 'effect' })))
        })
        signal?.addEventListener('abort', cancel, { once: true })
        const store = transaction.objectStore(table)
        // get() conflates a missing key with a stored undefined value. A
        // corrupted row must never be replaced as if this were a new slot.
        const request = store.openCursor(key)
        request.addEventListener('success', () => {
          if (stopped) return
          try {
            const current = request.result === null ? null : entrySchema.parse(request.result.value)
            // Schedule put synchronously in the read callback. Both operations
            // belong to the same readwrite transaction, including across tabs.
            result = handle(current, store)
          } catch (e) {
            result = err(asIssue(e, 'effect', code))
          }
        })
      } catch (e) {
        finish(err(asIssue(e, 'effect', code)))
      }
    })
  }
  return Object.freeze<BrowserStore>({
    close,
    read: (key, signal) => execute(key, 'readonly', (current) => ok(current), signal),
    write: (key, expected, text, signal) =>
      execute(
        key,
        'readwrite',
        (current, store) => {
          if ((current?.revision ?? 0) !== expected) return conflict(expected)
          const revision = expected + 1
          store.put({ revision, text }, key)
          return ok(revision)
        },
        signal,
      ),
  })
}

/** Use a database dedicated to Everlight. Version changes close old handles.
 * Canceled or blocked open requests may still finish, so release late handles. */
export async function indexedDBStore(
  name: string,
  options: { factory?: DatabaseFactory; signal?: AbortSignal } = {},
): Promise<Result<BrowserStore>> {
  const { signal } = options
  if (signal?.aborted) return cancelled()
  try {
    const factory = options.factory ?? (globalThis as { indexedDB?: DatabaseFactory }).indexedDB
    if (!factory) return unavailable()
    const request = factory.open(name, 1)
    return await new Promise<Result<BrowserStore>>((resolve) => {
      let settled = false
      function finish(result: Result<BrowserStore>) {
        settled = true
        signal?.removeEventListener('abort', cancel)
        resolve(result)
      }
      function cancel() {
        finish(cancelled())
      }
      signal?.addEventListener('abort', cancel, { once: true })
      request.addEventListener('error', () => finish(err(asIssue(request.error, 'effect', 'save.open'))))
      request.addEventListener('blocked', () => finish(err(issue('save.blocked', { phase: 'effect' }))))
      request.addEventListener('upgradeneeded', () => {
        if (settled) request.transaction?.abort()
        else request.result.createObjectStore(table)
      })
      request.addEventListener('success', () => {
        const db = request.result
        if (settled) {
          db.close()
          return
        }
        if (!db.objectStoreNames.contains(table)) {
          db.close()
          finish(err(issue('save.layout', { phase: 'effect' })))
          return
        }
        finish(ok(connection(db)))
      })
    })
  } catch (e) {
    return err(asIssue(e, 'effect', 'save.open'))
  }
}
