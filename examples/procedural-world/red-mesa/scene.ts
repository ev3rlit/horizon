import { instancePublisher, type RenderWorld, type Instance } from '@everlight/rendering/host'
import { worldHost, type WorldAllocations } from '@everlight/procedural-world/host'
import type { DriveSession, DriveState } from '@everlight/procedural-world/runtime'
import type { Landscape } from '@everlight/procedural-world/terrain'
import { camera, type Shot } from './camera'
import { sky, modules, sunlight } from './sky'
import { cliffs } from './cliffs'
import { pavement } from './paving'
import { planting, structures } from './objects'

type Truck = { world: RenderWorld; pose: (state: DriveState) => readonly Instance[] }
export function stage(budget: WorldAllocations, session: DriveSession) {
  const host = worldHost(budget.device, sky, modules(), session.commit(), () => [4, 0, 1])
  const publish = instancePublisher()
  const roads = new WeakMap<Landscape['main'], ReturnType<typeof pavement>>()
  const placements = new WeakMap<Landscape, ReturnType<typeof planting>>()
  let land: Landscape | undefined,
    vehicle: Truck | undefined,
    table: RenderWorld | undefined,
    weather: boolean | undefined
  let fixed: readonly Instance[] = []
  let rev = 0
  let tableLease: (() => void) | undefined, detailLease: (() => void) | undefined
  let presented: RenderWorld | undefined
  function assemble(next: Landscape, rig: Truck | undefined, sunset: boolean) {
    let paving = roads.get(next.main)
    if (!paving) {
      paving = pavement(next)
      roads.set(next.main, paving)
    }
    if (!placements.has(next)) placements.set(next, planting(next))
    const buildings = structures(next),
      ledges = cliffs(next)
    fixed = Object.freeze([...paving.instances, ...buildings.instances, ...ledges.instances])
    const tables = [paving, buildings, ledges, ...(rig ? [rig.world] : [])]
    vehicle = rig
    land = next
    weather = sunset
    return {
      id: 'red-mesa',
      revision: 0,
      meshes: tables.flatMap((b) => b.meshes),
      textures: tables.flatMap((b) => b.textures),
      surfaces: tables.flatMap((b) => b.surfaces),
      instances: [],
      environment: { 'weather.cloudCoverage': 0.4 },
      lights: [sunlight(sunset)],
    }
  }
  return {
    dispose() {
      presented = undefined
      try {
        host.dispose()
      } finally {
        tableLease?.()
        detailLease?.()
      }
    },
    presented: () => presented,
    seen: host.seen,
    async frame(
      next: Landscape,
      rig: Truck | undefined,
      sunset: boolean,
      shot: Shot,
      size: readonly [number, number],
      publication: number,
      cut = true,
      authorize = () => true,
      preview = false,
    ) {
      if (!table || next !== land || vehicle !== rig || sunset !== weather) {
        const candidate = assemble(next, rig, sunset)
        const lease = budget.retain(candidate, next)
        tableLease?.()
        tableLease = lease
        table = candidate
      }
      const commit = session.commit(),
        state = commit.state
      const [x, z] = state.rearXZ
      const view = camera(next, state, shot, sunset)
      const world = {
        ...table,
        revision: ++rev,
        instances: publish(fixed, placements.get(next)!.around(x, z), rig?.pose(state) ?? []),
      }
      const grids = { bed: next.raster, detail: next.detail(x, z, rev) }
      const detail = budget.retain(grids.detail.data)
      detailLease?.()
      detailLease = detail
      const result = await host.draw(
        { world, camera: view, commit, grids, size, publication },
        cut,
        authorize,
        preview ? 'preview' : 'detail',
      )
      if (result) presented = preview ? undefined : world
      return result && { ...result, camera: view, instances: world.instances.length }
    },
  }
}
