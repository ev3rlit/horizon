import {
  compileModelProject,
  openModelProject,
  type ProjectDocument,
  type ProjectChangeSet,
  type ProjectSource,
  type ProjectState,
} from 'everlight-engine/modeling'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { EngineFault, type Result } from 'everlight-engine/result'
import type { Connection, Snapshot } from './client'

function get<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}

// Only stage a complete, verified extension. A removed file or changed entry opens a fresh view.
function extension(state: ProjectState, source: ProjectSource): ProjectChangeSet | undefined {
  const old = state.source
  if (
    old.entry !== source.entry ||
    source.root.id !== old.root.id ||
    source.root.groups.length <= old.root.groups.length ||
    old.files.some((f) => !Object.hasOwn(source.digests, f.path))
  )
    return
  const changes: ProjectChangeSet['changes'][number][] = []
  for (const { path, text } of source.files) {
    if (!Object.hasOwn(old.digests, path)) changes.push({ op: 'add', path, text })
    else if (old.digests[path] !== source.digests[path])
      changes.push({ path, text, beforeDigest: old.digests[path] })
  }
  return { scope: state.scope, revision: state.revision, changes }
}

/** A disposable render projection. Reuse the document only for the same owner and generation.
 * Both field edits and structural extensions must reproduce the host's exact source digest. */
export function projection() {
  let document: ProjectDocument | undefined,
    closed = false
  async function update(snapshot: Snapshot, client: Pick<Connection, 'source'>) {
    if (closed || snapshot.revision === null) return
    const { id, generation } = snapshot.target
    const scope = document?.read().scope
    const current = scope?.id === id && scope.generation === generation ? document : undefined
    if (current) {
      const state = current.read()
      if (state.source.digest === snapshot.digest) return current
      if (Object.keys(snapshot.values).some((k) => snapshot.values[k] !== state.values[k])) {
        const candidate = current.edit(snapshot.values)
        if (candidate.ok && current.read().source.digest === snapshot.digest) return current
      }
    }
    const { entry, files, revision } = await client.source()
    if (closed || revision !== snapshot.revision) return
    const source = get(readModelProjectSync({ entry, files }))
    if (source.digest !== snapshot.digest || source.root.id !== id) throw Error('live.source')
    if (current && document === current) {
      const change = extension(current.read(), source)
      if (change) {
        const job = get(await current.stageSource(change))
        if (closed || document !== current) {
          job.cancel()
          return
        }
        get(job.complete())
        if (current.read().source.digest === source.digest) return current
      }
    }
    const next = get(
      openModelProject(get(compileModelProject(source)), {
        scope: { id, generation },
      }),
    )
    document?.dispose()
    document = next
    return document
  }
  return {
    update,
    close() {
      closed = true
      document?.dispose()
      document = undefined
    },
  }
}

/** A preview is evaluated independently. It never enters the committed document's history or cache. */
export async function previewProjection(
  snapshot: Snapshot,
  client: Pick<Connection, 'preview'>,
  current: () => boolean,
) {
  const progress = snapshot.progress
  if (!progress?.previewId || !current()) return
  const { run, previewId } = progress
  const reply = await client.preview(run, previewId)
  if (!current()) return
  if (reply.previewId !== previewId || reply.revision !== snapshot.revision) throw Error('live.stale')
  const source = get(readModelProjectSync({ entry: reply.entry, files: reply.files }))
  if (source.root.id !== snapshot.target.id || source.digest !== reply.digest) throw Error('live.source')
  const plan = get(compileModelProject(source))
  return {
    source,
    model: get(plan.evaluate(source.root.values, true)),
    groups: source.root.groups.length,
  }
}
