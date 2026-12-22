// Role bindings shared by the playable example and the standalone editor.
// The game rules, clocks, allowed assets and routes are in project.yaml.
const names = { battle: 'game', preview: 'preview', menu: 'ui' } as const
const seed = 71
export const helmets = Object.freeze(['', '붉은 깃', '황금 날개', '산양 뿔'])
type Route = { id: string; from: string; to: string }
type Host<H> = {
  instantiate(definition: string, id: string, seed: number): H
  list(): H[]
  inspect(h: H): { definition: string; mode: string }
  connections(): readonly { route: string; from: H; to: H }[]
  connect(id: string, from: H, to: H): unknown
}

/** The host explicitly binds the three roles. Replacing an instance
 * requires fresh capabilities. Remember deliberate disconnections even
 * across replacements, never regrant them on unrelated registry edits. */
export function cast<H extends { id: string }>(live: Host<H>, routes: readonly Route[]) {
  for (const [definition, id] of Object.entries(names)) live.instantiate(definition, id, seed)
  const enabled = new Set(routes.map((r) => r.id))
  const assigned = new Map<string, H>()
  const resolve = (definition: string) => assigned.get(definition)
  function refresh(op: string) {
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
      if (mode === 'live' && names[definition as keyof typeof names] === h.id) next.set(definition, h)
    }
    for (const route of routes) {
      const from = next.get(route.from),
        to = next.get(route.to)
      if (
        from &&
        to &&
        enabled.has(route.id) &&
        (from !== resolve(route.from) || to !== resolve(route.to))
      )
        live.connect(route.id, from, to)
    }
    assigned.clear()
    for (const [key, h] of next) assigned.set(key, h)
  }
  refresh('open')
  const linked = (id: string) => {
    const route = routes.find((r) => r.id === id)
    return !!route && enabled.has(id) && assigned.has(route.from) && assigned.has(route.to)
  }
  return { resolve, refresh, linked }
}
