import { z } from 'zod'
import { compileGame, records, rows as r } from '../../packages/engine/src/composition/index.js'
import {
  compileContexts,
  set,
  transitions,
  type ContextScope,
  type TransitionHost,
} from '../../packages/engine/src/context/index.js'
import { Screen, bindScreen, type Presentation } from '../../packages/engine/src/ui/index.js'
import { EngineFault } from '../../packages/engine/src/result.js'
import {
  book,
  ids,
  program,
  binding,
  inventory,
  screens,
  project,
  resources,
  type ViewId,
} from './declaration.js'
import { sword } from './source.js'

const forge = r.rules(records('Forge', 1, z.strictObject({ items: z.array(z.string()) })))
const count = r.pipe(r.read('state.items'), r.where(r.eq(r.read('row'), sword.id)), r.reduce(r.count()))
const available = r.op('lt', 0, r.view('count'))
const gamePlan = compileGame(
  forge.declare(
    { items: [sword.id, sword.id] },
    {
      data: {},
      views: { count },
      guards: { use: available, equip: available, restock: r.op('lt', r.view('count'), 2) },
      commands: {
        use: [r.remove('items', sword.id)],
        restock: [r.insert('items', sword.id)],
        equip: [r.emit('Equipped', sword.id)],
      },
    },
  ),
  { processors: [forge] },
)
export const displayPlan = compileContexts(program, book.operations)

export type InventoryView = { id: ViewId; ui: Screen; scope: ContextScope }
type Surface<T> = {
  ui: Screen
  font?: (asset: T) => string
  presented?: (view: InventoryView, frame: Presentation, resource: (key: string) => T) => void
  dispose: () => void
}
export type InventoryOptions<T> = {
  host: TransitionHost<T>
  textOnly?: boolean
  initial?: readonly ViewId[]
  surface?: (id: ViewId, press: (command: string) => void) => Surface<T>
  onCommand?: (id: ViewId, command: string, accepted: boolean) => void
}

export async function openInventory<T>(options: InventoryOptions<T>) {
  const run = gamePlan.create({ seed: 19127 })
  const records = run.processor(forge)
  const live = displayPlan.create()
  const game = live.open({
    id: 'game',
    kind: 'game',
    values: { 'inventory.count': records.read('count') as number },
  })
  live.open(project)
  const assets = transitions(
    live,
    options.textOnly ? resources.filter((r) => r.key !== 'voice') : resources,
    options.host,
  )
  const commands: string[] = []
  const views = new Map<ViewId, InventoryView>()
  let updates = 0,
    subscribers = 0,
    paused = false,
    disposed = false
  const unsubscribe = records.subscribe('count', (value) => {
    updates++
    game.apply([set('inventory.count', value as number)])
  })
  subscribers++
  function command(name: string, id: ViewId = 'play') {
    if (disposed || paused) return false
    const accepted = records.command(name)
    if (accepted) commands.push(name)
    options.onCommand?.(id, name, accepted)
    return accepted
  }
  async function open(id: ViewId) {
    const scope = live.open(screens[id])
    try {
      const result = await assets.mount(id)
      if (!result.ok) throw new EngineFault(result.error)
      const press = (name: string) => {
        command(name, id)
      }
      const surface = options.surface?.(id, press) ?? memory(press)
      const { ui } = surface
      const view = { id, ui, scope }
      views.set(id, view)
      scope.onClose(() => {
        views.delete(id)
        surface.dispose()
      })
      ui.commit(inventory.tree)
      bindScreen(ui, scope, binding, {
        font: () => surface.font?.(assets.resource(id, 'font')) ?? 'sans-serif',
        presented: (frame) => surface.presented?.(view, frame, (key) => assets.resource(id, key)),
      })
      if (id === 'play') ui.focus('equip')
      return view
    } catch (error) {
      scope.dispose()
      throw error
    }
  }
  function memory(press: (command: string) => void): Surface<T> {
    const ui = new Screen({ command: press, embedded: true })
    return { ui, dispose: () => ui.clear() }
  }
  function dispose() {
    if (disposed) return
    disposed = true
    unsubscribe()
    subscribers--
    try {
      live.dispose()
    } finally {
      assets.dispose()
      run.dispose()
    }
  }
  try {
    for (const id of options.initial ?? ids) await open(id)
  } catch (error) {
    dispose()
    throw error
  }
  return {
    live,
    assets,
    commands,
    events: records.events,
    open,
    command,
    dispose,
    get querySubscriptions() {
      return subscribers
    },
    get queryUpdates() {
      return updates
    },
    pause(value: boolean) {
      paused = value
    },
    advance(seconds: number) {
      if (!paused) run.advanceTo(run.time + seconds)
    },
    snapshot: () => run.snapshot(),
    views: () => [...views.values()],
    view(id: ViewId) {
      const view = views.get(id)
      if (!view) throw Error('Closed view ' + id)
      return view
    },
    close(id: ViewId) {
      live.scope(id).dispose()
    },
    apply: (id: ViewId | 'project', changes: Parameters<typeof assets.apply>[1], expected?: number) =>
      assets.apply(id, changes, expected),
  }
}
