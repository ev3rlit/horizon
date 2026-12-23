import * as world from 'everlight-engine/world'
import * as random from 'everlight-engine/random'
// Role bindings shared by the playable example and the standalone editor.
// The game rules, clocks, allowed assets and routes are in project.yaml.
const names = { battle: 'game', preview: 'preview', menu: 'ui' } as const
export const roles = Object.entries(names).map(([definition, id]) =>
  world.instance(id, definition, random.seed(71), world.running()),
)
export const helmets = Object.freeze(['', '붉은 깃', '황금 날개', '산양 뿔'])
type State = { status: string; pending: number; values: Readonly<Record<string, number>> }
export function matchesRole(definition: string, id: string) {
  return names[definition as keyof typeof names] === id
}

export function equipmentControls(
  game: State | undefined,
  preview: State | undefined,
  menu: State | undefined,
  linked: (route: string) => boolean,
) {
  const connected = ['select', 'equip', 'worn', 'refused', 'updated', 'cancelled'].every(linked)
  const waiting = preview?.values['Knight.waiting'] === 1
  const selected = preview?.values['Knight.helm']
  const dirty = selected !== preview?.values['Knight.confirmed']
  const canEdit =
    connected &&
    !waiting &&
    menu?.status === 'running' &&
    preview?.status === 'running' &&
    (game?.status === 'running' || game?.status === 'paused')
  return {
    connected,
    waiting,
    dirty,
    canEdit,
    canRequest: canEdit && dirty && selected === menu?.values['Rack.helm'],
  }
}

type Route = { id: string; from: string; to: string }
type Host<H> = {
  list(): H[]
  inspect(h: H): State & { definition: string; mode: string }
  snapshot(h: H): { inbox: readonly { event: string }[] }
  connections(): readonly { route: string; from: H; to: H }[]
  connect(id: string, from: H, to: H): unknown
}

/** The runtime binds the initial roles. Replacing an instance
 * requires fresh capabilities. Remember deliberate disconnections even
 * across replacements, never regrant them on unrelated registry edits. */
export function cast<H extends { id: string }>(live: Host<H>, routes: readonly Route[]) {
  const enabled = new Set(routes.map((r) => r.id))
  const assigned = new Map<string, H>()
  const resolve = (definition: string) => assigned.get(definition)
  function bind(op: string) {
    if (op === 'connect' || op === 'disconnect') {
      const edges = live.connections()
      for (const route of routes) {
        const from = resolve(route.from),
          to = resolve(route.to)
        if (!from || !to) continue
        if (edges.some((e) => e.route === route.id && e.from === from && e.to === to))
          enabled.add(route.id)
        else enabled.delete(route.id)
      }
      return
    }
    const next = new Map<string, H>()
    for (const h of live.list()) {
      const { definition, mode } = live.inspect(h)
      if (mode === 'live' && matchesRole(definition, h.id)) next.set(definition, h)
    }
    for (const route of routes) {
      const from = next.get(route.from),
        to = next.get(route.to)
      if (
        from &&
        to &&
        op !== 'open' &&
        enabled.has(route.id) &&
        (from !== resolve(route.from) || to !== resolve(route.to))
      )
        live.connect(route.id, from, to)
    }
    assigned.clear()
    for (const [key, h] of next) assigned.set(key, h)
  }
  bind('open')
  const linked = (id: string) => {
    const route = routes.find((r) => r.id === id)
    return !!route && enabled.has(id) && assigned.has(route.from) && assigned.has(route.to)
  }
  function refresh(op: string, sync: (target: H, helmet: number) => void) {
    const previous = new Map(assigned)
    const connected = routes.every((route) => linked(route.id))
    bind(op)
    const battle = resolve('battle')
    if (!battle) return
    const replaced = previous.get('battle') !== battle
    const reconnected = !connected && routes.every((route) => linked(route.id))
    const state = live.inspect(battle)
    if (state.status === 'failed') return
    const helmet = state.values['Knight.helm']
    const preview = resolve('preview')
    const mirror = preview && live.inspect(preview)
    let pending: boolean | undefined
    // An undelivered receipt is never replayed. After an explicit regrant,
    // publish the current selection only to authorized, out-of-sync roles.
    // A battle that still owns a request will send its own decision later.
    for (const [role, entity, permission] of [
      ['preview', 'Knight', 'worn'],
      ['menu', 'Rack', 'updated'],
    ]) {
      const target = resolve(role)
      if (!target || !linked(permission)) continue
      if (!replaced && !reconnected && previous.get(role) === target) continue
      const { status, values } = live.inspect(target)
      if (!['ready', 'running', 'paused'].includes(status)) continue
      // A denied item leaves the confirmed ID unchanged. The rack can
      // still show that item if its separate cancellation reply was lost.
      // Keep a draft that the preview displays or is about to consume.
      const staleChoice =
        role === 'menu' &&
        values['Rack.helm'] !== helmet &&
        mirror &&
        (mirror.values['Knight.waiting'] || (!mirror.pending && mirror.values['Knight.helm'] === helmet))
      if (
        !replaced &&
        !staleChoice &&
        !values[entity + '.waiting'] &&
        values[entity + '.confirmed'] === helmet
      )
        continue
      if (!replaced && live.snapshot(target).inbox.some((input) => input.event === 'sync')) continue
      pending ??= live.snapshot(battle).inbox.some((input) => input.event === 'equip')
      if (pending) return
      sync(target, helmet)
    }
  }
  return { resolve, refresh, linked }
}
