/** Shared editor document and isolated, host-supplied widget previews. */
import { ui, type Definition, type Fields, type ViewNode, type UISession } from 'everlight-engine/ui'
import {
  editDocument,
  restore,
  type Proposal,
  type Bundle,
  type PackageLock,
} from 'everlight-engine/ui/authoring'
import { EngineFault, type Result } from 'everlight-engine/result'
import { layoutFrame, forwardInput } from '@everlight/game-ui/portable'
import type { UIEvent, UIFrame } from '@everlight/game-ui/dom'

export type WidgetProjectOptions = {
  lock: PackageLock
  allowed: (command: Proposal) => boolean
}
export type WidgetSample = {
  read: () => Fields
  subscribe?: (notify: () => void) => () => void
}
export type PreviewSnapshot = {
  revision: number
  view: ViewNode | null
  frame: UIFrame
  last?: { port: string; args: Fields }
  error?: string
}

const project = 'projectDraft'
function unwrap<T>(r: Result<T>): T {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
function projectLock(source: Definition, lock: PackageLock) {
  if (Object.hasOwn(lock.catalog, project)) throw Error('ui.duplicateKey')
  return {
    ...lock,
    catalog: { ...lock.catalog, [project]: [source] },
    releases: { ...lock.releases, [project]: 'editor' },
  }
}

/** Recover editable source and check all dependencies against this project's own approvals. */
export function restoreWidgetDocument(saved: Bundle, options: WidgetProjectOptions) {
  const root = saved.roots[0]
  const source = saved.catalog[project]?.[0]
  if (
    saved.roots.length !== 1 ||
    root?.pkg !== project ||
    !source ||
    root.id !== source.id ||
    root.version !== source.version
  )
    throw Error('ui.reference')
  unwrap(restore(saved, projectLock(source, options.lock)))
  return widgetDocument(source, options)
}

/** Edit a definition shared by several placements. Live sample values and sessions stay out of save(). */
export function widgetDocument(source: Definition, options: WidgetProjectOptions) {
  const { lock, allowed } = options
  const { catalog, capabilities, providers } = lock
  const profile = { capabilities: capabilities ?? [], providers: providers ?? [] }
  const document = unwrap(editDocument(source, { catalog, profile, allowed }))
  let serial = 0
  function save() {
    const { source } = document.read()
    return unwrap(ui.pack([ui.ref(project, source.id, source.version)], projectLock(source, lock)))
  }
  function open(sample: WidgetSample, width = 320, height = 120) {
    let current: PreviewSnapshot
    let live: UISession
    let last: PreviewSnapshot['last']
    let closed = false
    const listeners = new Set<() => void>()
    const publish = (state: PreviewSnapshot) => {
      current = state
      for (const notify of [...listeners]) if (listeners.has(notify)) notify()
    }
    function prepare(next: ReturnType<typeof document.read>) {
      const plan = unwrap(ui.compile(next.source, catalog, profile))
      const candidate = unwrap(
        unwrap(
          plan.prepare(
            {
              inputs: sample.read(),
              // Only record local outputs. No command resolver, live authority or external emitter.
              emit(port, args) {
                last = { port, args }
              },
            },
            { mode: 'sample' },
          ),
        ).commit(),
      )
      let frame: UIFrame
      try {
        frame = layoutFrame(candidate.read(), width, height)
      } catch (error) {
        candidate.dispose()
        throw error
      }
      return {
        discard: () => candidate.dispose(),
        commit() {
          live?.dispose()
          live = candidate
          last = undefined
          publish({ view: live.read(), frame, revision: next.revision })
        },
      }
    }
    prepare(document.read()).commit()
    const detach = document.follow('preview-' + ++serial, prepare)
    function refresh() {
      const view = live.read()
      publish({
        revision: document.read().revision,
        view,
        frame: layoutFrame(view, width, height),
        last,
      })
    }
    const onSample = () => {
      if (closed) return
      try {
        unwrap(live.update(sample.read()))
        refresh()
      } catch {
        // A disconnected source may mean revoked visibility. Drop its previous values.
        live.revoke()
        last = undefined
        publish({
          revision: document.read().revision,
          view: null,
          frame: layoutFrame(null, width, height),
          error: 'ui.unavailable',
        })
      }
    }
    let unsubscribe: (() => void) | undefined
    try {
      unsubscribe = sample.subscribe?.(onSample)
    } catch (error) {
      detach()
      live!.dispose()
      throw error
    }
    return {
      read: () => current,
      subscribe(fn: () => void) {
        if (!closed) listeners.add(fn)
        return () => {
          listeners.delete(fn)
        }
      },
      input(action: string, event: UIEvent) {
        if (closed || !current.view) return false
        const result = forwardInput(live, action, event)
        if (result.ok) refresh()
        else publish({ ...current, error: result.error.code })
        return result.ok
      },
      dispose() {
        if (closed) return
        closed = true
        detach()
        listeners.clear()
        live.dispose()
        last = undefined
        current = { revision: current.revision, view: null, frame: layoutFrame(null, width, height) }
        unsubscribe?.()
      },
    }
  }
  return { ...document, save, open }
}
export type WidgetDocument = ReturnType<typeof widgetDocument>
