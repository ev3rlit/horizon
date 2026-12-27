export type Index = 0 | 1
export type Panels = { views: [string, string]; active: Index }

// Clicking a registry entry already on screen focuses that viewport. An
// explicit viewport selector may also pin the same world to both cameras.
export function focus(panels: Panels, id: string, slot?: Index): Panels {
  if (slot === undefined) {
    const index = panels.views.indexOf(id)
    if (index === 0 || index === 1) return { ...panels, active: index }
  }
  const active = slot ?? panels.active
  const views: Panels['views'] = [...panels.views]
  views[active] = id
  return { views, active }
}
