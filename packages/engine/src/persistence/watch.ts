import type { Ref } from '../composition/schema.js'
import type { Simulation } from '../composition/simulation.js'
import type { Snapshot } from '../composition/snapshot.js'
import {
  asIssue,
  causedBy,
  EngineFault,
  err,
  issue,
  ok,
  type EngineIssue,
  type Result,
  type SourcePath,
} from '../result.js'

export type WatchOptions = {
  revision?: number
  onError?: (error: EngineIssue) => void
}
export type SaveWatcher = {
  readonly revision: number
  flush(): Promise<Result<number>>
  retry(): Promise<Result<number>>
  close(): Promise<Result<number>>
}
export type Binding = { ref: Ref; path: SourcePath }

/** Bind only after every reference resolves. Simulation readers retain the
 * original branch and component lifetime across structural re-indexing. */
export function watchChanges(
  run: Simulation,
  bindings: Binding[],
  initial: number,
  write: (snapshot: Snapshot, expected: number) => Promise<Result<number>>,
  onError?: WatchOptions['onError'],
): SaveWatcher {
  const readers = bindings.map(({ ref, path }) => {
    try {
      return run.reader(ref)
    } catch (e) {
      if (e instanceof EngineFault && e.data.code !== 'ecs.component') throw e
      throw new EngineFault(
        issue('save.unknownReference', {
          phase: 'compile',
          path,
          context: { ...ref },
          cause: asIssue(e),
        }),
      )
    }
  })
  let revision = initial
  let closed = false,
    dirty = false
  let failure: EngineIssue | undefined
  let writing: Promise<Result<number>> | undefined
  let final: Snapshot | undefined
  const releases = bindings.map(({ ref }) => run.subscribe(ref, changed))
  function detach() {
    closed = true
    for (const release of releases.splice(0)) release()
  }
  function changed() {
    if (closed) return
    dirty = true
    // Do not capture a snapshot from inside a simulation delivery callback.
    // Multiple notifications and synchronous commands share the same drain.
    void flush()
  }
  function capture() {
    for (let i = 0; i < readers.length; i++) {
      try {
        readers[i]()
      } catch (e) {
        throw new EngineFault(
          issue('save.detached', {
            phase: 'effect',
            kind: 'cancelled',
            path: bindings[i].path,
            cause: asIssue(e),
          }),
        )
      }
    }
    return run.snapshot()
  }
  function pause(error: EngineIssue) {
    if (error.kind === 'cancelled' || error.code === 'save.conflict') detach()
    failure = error
    try {
      onError?.(error)
    } catch (e) {
      failure = causedBy(
        issue('save.notification', { phase: 'effect', context: { code: asIssue(e).code } }),
        error,
      )
    }
  }
  const status = () => (failure ? err(failure) : ok(revision))
  async function drain(): Promise<Result<number>> {
    try {
      while (dirty && !failure) {
        const snapshot = final ?? capture()
        final = undefined
        dirty = false
        const result = await write(snapshot, revision)
        if (result.ok) revision = result.value
        else pause(result.error)
      }
      return status()
    } catch (e) {
      pause(asIssue(e, 'effect', 'save.capture'))
      return status()
    } finally {
      writing = undefined
    }
  }
  function flush() {
    if (writing) return writing
    if (!dirty || failure) return Promise.resolve(status())
    writing = Promise.resolve().then(drain)
    return writing
  }
  function retry() {
    // A notification is part of the current attempt. Re-entry must not
    // clear that failure and turn the drain loop into an unbounded retry.
    if (writing) return writing
    if (!closed && failure) {
      failure = undefined
      dirty = true
    }
    return flush()
  }
  function close() {
    if (!closed) {
      detach()
      // A caller may immediately advance or dispose the simulation. Snapshot
      // the final dirty state now, even when an earlier write is in progress.
      if (dirty && !failure) {
        try {
          final = capture()
        } catch (e) {
          pause(asIssue(e, 'effect', 'save.capture'))
        }
      }
    }
    return flush()
  }
  return Object.freeze({
    get revision() {
      return revision
    },
    flush,
    retry,
    close,
  })
}
