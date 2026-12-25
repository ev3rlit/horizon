import type { ViewCamera } from '../../../packages/scene/src/camera'
import * as T from 'three/webgpu'
import type { Geometry } from '../../../packages/engine/src/compile'
import type { Frame } from '../../../packages/engine/src/time'
import type { World } from '../../../packages/engine/src/world'
import type { spindrift } from './spindrift'
import type { BreakerMap } from './breakers'
import { organPipes } from './columns'
import { rockLayer } from '../contact'
import { shingle } from './shingle'
import { outcrops } from './outcrops'
import { arch, stacks } from './stonework'
import type { Block, CoastAtlas } from './atlas'

export function coastScene(
  world: World,
  data: Geometry,
  scene: T.Scene,
  origin: T.Vector3,
  surfaces: {
    spray: () => ReturnType<typeof spindrift> | undefined
    breakers?: BreakerMap
    details: CoastAtlas['details']
    stone: (id?: Block) => T.NodeMaterial
    pebble: () => T.NodeMaterial
    columns: () => T.NodeMaterial
  },
  gpu: T.WebGPURenderer | undefined,
  invalidate: () => void,
) {
  const group = new T.Group()
  group.name = 'Brimvík'
  scene.add(group)
  const gate =
    world.render.coast?.outcrops === false
      ? []
      : [arch(world.seed), ...stacks(world.seed), organPipes(world.seed)]
  const bedrock = surfaces.stone(),
    columns = surfaces.columns()
  for (const [i, g] of gate.entries()) {
    const wall = new T.Mesh(g, i === gate.length - 1 ? columns : bedrock)
    wall.name = i === gate.length - 1 ? 'Jointed basalt' : i ? 'Sea stack ' + i : 'Sea arch'
    wall.castShadow = wall.receiveShadow = true
    wall.layers.enable(rockLayer)
    group.add(wall)
  }
  let spray: ReturnType<typeof spindrift> | undefined
  const scans = outcrops(
    world,
    data.rocks,
    scene,
    group,
    surfaces.stone,
    surfaces.details,
    gpu,
    invalidate,
  )
  const beach =
    world.render.coast?.shingle === false
      ? undefined
      : shingle(
          group,
          data.terrain,
          world.seed,
          surfaces.pebble(),
          world.render.passes?.reflections === false ? undefined : world.water?.level,
        )
  return {
    ready: scans.ready.then(() => {
      const map = surfaces.breakers
      if (map) {
        gate.forEach((g) => map.include(g))
        scans.beach(map)
        map.bake()
        spray = surfaces.spray()
        if (spray) group.add(spray.mesh)
      }
    }),
    idle: scans.idle,
    get stats() {
      const items = scans.stats
      const sum = (
        k:
          | 'visible'
          | 'instances'
          | 'triangles'
          | 'source'
          | 'faces'
          | 'failed'
          | 'missing'
          | 'pending'
          | 'resident'
          | 'uploaded'
          | 'bytes'
          | 'clusters',
      ) => items.reduce((a, r) => a + r[k], 0)
      return {
        spray: spray?.count ?? 0,
        breakers: surfaces.breakers?.count ?? 0,
        scans: items,
        visible: sum('visible'),
        instances: sum('instances'),
        source: sum('source'),
        faces: sum('faces'),
        triangles: sum('triangles'),
        clusters: sum('clusters'),
        failed: sum('failed'),
        missing: sum('missing'),
        textureBudget: scans.budget,
        pending: sum('pending') + (scans.budget?.waiting ?? 0),
        resident: sum('resident'),
        uploaded: sum('uploaded'),
        bytes: sum('bytes'),
        shingle: beach?.count ?? 0,
        shingleFaces: beach?.triangles ?? 0,
        formations: gate.reduce((n, g) => n + g.index!.count / 3, 0),
      }
    },
    update(camera: ViewCamera, height: number, frame: Frame, still = false) {
      group.position.copy(origin).negate()
      scans.update(camera, height, origin, frame.render.rockPixelError ?? 1.2, still)
      beach?.update(camera, origin)
    },
    dispose() {
      spray?.dispose()
      scans.dispose()
      beach?.dispose()
      bedrock.dispose()
      columns.dispose()
      gate.forEach((g) => g.dispose())
      group.removeFromParent()
    },
  }
}
