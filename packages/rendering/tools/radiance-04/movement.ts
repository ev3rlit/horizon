/** Shared 10 km² synthetic input. IDs, source values and motion match the 03 trajectory. */
import * as radiance from '@everlight/rendering/radiance'
export const stable = 100000,
  moving = 10000,
  count = stable + moving
export const options = { unit: 'W/(m^2*sr)', band: 'visible.500-600nm.v1', leafSize: 32 } as const
export type Frame = { tick: number; extent: number; off: boolean }
export const start: Frame = { tick: 360, extent: 0, off: false }
export function element(id: number, f: Frame): radiance.BandElement {
  const dynamic = id >= stable,
    j = id - stable,
    group = dynamic ? j % 5000 : Math.floor(id / 20)
  const x = ((group % 100) + 0.5) * 40,
    y = (Math.floor(group / 100) + 0.5) * 50
  if (dynamic)
    return {
      position: [(x + (j < 5000 ? 0 : 3) + (f.tick * (j < 5000 ? 1 : -1)) / 8 + 4000) % 4000, y + 10, 1],
      area: 0.5,
      radiance: f.off && f.extent === stable ? 0 : 1 + ((j + f.tick / 60 + 703) % 5),
    }
  return {
    position: [x + (id % 5) - 2, y + Math.floor((id % 20) / 5) - 2, 2],
    area: 1,
    radiance: f.off && id < f.extent ? 0 : 1 + ((id + 703) % 11),
  }
}
export const make = (f: Frame) => radiance.bandHierarchy(count, (i) => element(i, f), options)
export function updates(f: Frame, changed = f.extent) {
  const changes: radiance.BandChange[] = []
  for (let index = 0; index < changed; index++)
    changes.push({ index, radiance: element(index, f).radiance })
  for (let index = stable; index < count; index++) changes.push({ index, ...element(index, f) })
  return changes
}

/** Delay materialization until the decision. Both routes are projections of
 * the same immutable frame, including current positions during a blackout. */
export function publish(
  tree: radiance.BandHierarchy,
  frame: Frame,
  changed: number,
  route: 'patch' | 'replace' | radiance.EditCosts,
) {
  const { method, baseRevision } =
    typeof route === 'string'
      ? { method: route, baseRevision: tree.revision() }
      : tree.planEdit(frame.tick === 0 ? 0 : moving + changed, route)
  const work =
    method === 'patch'
      ? tree.update(frame.tick === 0 ? [] : updates(frame, changed), baseRevision)
      : tree.replace((id) => element(id, frame), baseRevision)
  return { method, work }
}
