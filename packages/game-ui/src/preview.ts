/** @module Local interactive world copies and read-only forecasts for an editor viewport. */
import { previewPlan } from 'everlight-engine/interface'
import { EngineFault, type Result } from 'everlight-engine/result'
import { ui, type Definition, type Catalog, type Fields } from 'everlight-engine/ui'
import type { WorldRuntime, WorldPlan, WorldHandle, WorldSnapshot } from 'everlight-engine/worlds'

export type PreviewOptions = {
  widget: Definition
  catalog?: Catalog
  /** Only these fields cross into the widget. */
  fields: Readonly<Record<string, Parameters<WorldRuntime['read']>[1]>>
  /** Map a declared local output to one world input. No host callbacks or live effects. */
  actions: Readonly<Record<string, string>>
  capture: Readonly<Record<string, 'capture'>>
}
function value<T>(r: Result<T>) {
  if (!r.ok) throw new EngineFault(r.error)
  return r.value
}
type Resource = { detach(): void; completed?: Promise<unknown>; release(): void }

/** Accept portable games only, using the same output classification as previewPlan.
 * Each restored interactive copy owns a fresh runtime with no external host or routes.
 * A prediction is a field projection only, never a world handle or a widget session. */
export function openPreview(plan: WorldPlan, initial: WorldSnapshot, options: PreviewOptions) {
  const widget = value(ui.compile(options.widget, options.catalog, { providers: [], capabilities: [] }))
  const { fields, actions, capture } = structuredClone({
    fields: options.fields,
    actions: options.actions,
    capture: options.capture,
  })
  function read(world: WorldRuntime, h: WorldHandle): Fields {
    return Object.fromEntries(Object.entries(fields).map(([name, ref]) => [name, world.read(h, ref)]))
  }
  function prepare(saved: WorldSnapshot) {
    if (saved.mode !== 'live') throw Error('ui.unsupported: prediction cannot mount')
    previewPlan(plan, saved, { steps: 0, inputs: [] }, capture)
    const world = plan.create()
    try {
      const handle = world.restore(saved, 'preview')
      if (world.inspect(handle).status === 'ready') world.start(handle)
      if (world.inspect(handle).status === 'running') world.pause(handle)
      if (world.inspect(handle).status !== 'paused') throw Error('ui.unsupported: stopped')
      const session = value(
        value(widget.prepare({ inputs: read(world, handle) }, { mode: 'play' })).commit(),
      )
      return { world, handle, session, resources: new Set<Resource>() }
    } catch (error) {
      world.close()
      throw error
    }
  }
  let current: ReturnType<typeof prepare> | undefined = prepare(initial),
    revision = 0
  function requireActive() {
    if (!current) throw Error('ui.closed')
    return current
  }
  const errors: unknown[] = []
  const retiring = new Set<Promise<void>>()
  function retire(old: ReturnType<typeof prepare>) {
    old.session.revoke()
    old.world.close()
    for (const resource of old.resources) {
      const release = async () => {
        try {
          resource.detach()
        } finally {
          try {
            await resource.completed
          } finally {
            resource.release()
          }
        }
      }
      const completion = release()
      retiring.add(completion)
      const done = () => retiring.delete(completion)
      void completion.then(done, (error) => {
        errors.push(error)
        done()
      })
    }
    old.resources.clear()
  }
  function event(port: string) {
    if (!Object.hasOwn(actions, port)) throw Error('ui.event')
    return actions[port]
  }
  function restore(saved: WorldSnapshot) {
    const old = requireActive()
    const next = prepare(saved)
    revision++
    current = next
    retire(old)
  }
  return {
    get view() {
      const { session } = requireActive()
      return { read: session.read, subscribe: session.subscribe }
    },
    predict(port: string) {
      const { world, handle } = requireActive()
      const branch = world.fork(world.snapshot(handle), 'forecast')
      try {
        world.post(branch, event(port))
        world.step(branch)
        return Object.freeze(read(world, branch))
      } finally {
        world.dispose(branch)
      }
    },
    /** Returns a one-use release bound to this particular use, even across same-key restores. */
    begin(key: string) {
      const owner = requireActive()
      const token = owner.session.begin(key)
      if (token === undefined) return
      const { session, world, handle } = owner
      return (cancel = false) => {
        if (owner !== current || !session.cancel(token) || cancel) return false
        const result = session.dispatch(key, 'activate')
        if (!result.ok || result.value.events.length !== 1 || current !== owner) return false
        const port = result.value.events[0].port
        if (!Object.hasOwn(actions, port)) return false
        world.post(handle, event(port))
        world.step(handle)
        revision++
        value(session.update(read(world, handle)))
        return true
      }
    },
    restore,
    /** Last request wins. An intervening local action also invalidates a pending reply. */
    async load(response: Promise<WorldSnapshot>) {
      requireActive()
      const pending = ++revision
      try {
        const saved = await response
        if (pending !== revision) return false
        restore(saved)
        return true
      } catch (error) {
        if (pending !== revision) return false
        throw error
      }
    },
    attach(resource: Resource) {
      requireActive().resources.add(resource)
    },
    inspect() {
      const session = current?.session.inspect()
      return {
        subscriptions: session?.subscriptions ?? 0,
        pending: session?.pending ?? 0,
        instances: session?.instances ?? 0,
        worlds: current?.world.list().length ?? 0,
        resources: (current?.resources.size ?? 0) + retiring.size,
      }
    },
    async close() {
      if (current) {
        const old = current
        current = undefined
        revision++
        retire(old)
      }
      await Promise.allSettled([...retiring])
      if (errors.length) throw new AggregateError(errors.splice(0), 'ui.preview.release')
    },
  }
}
