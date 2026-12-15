import { plumeRadius } from '../engine/sand'
import { plumeMesh, plumeFadeEnd } from './sand-plumes'
import { rangeLayer, boulderLayer, apronLayer } from './contact'
import { pebbleWindow } from './pebbles'
import { stoneDetail, volcanicBases, volcanicShape } from './stone-detail'
import { buildScarps } from './scarps'
import { seat, surfaceAt, type Boulder } from '../engine/rocks'
import { scarpSites, talusFan } from '../engine/scarps'
import { grassWindow } from './cover'
import { availableScans, hasScans, scanRegion, scanShape } from './scan-pack'
import { partition } from './partition'
import { stems, leafBatch, type LeafBatch } from './foliage'
import { projectionScale } from '../engine/policy'
import * as T from 'three/webgpu'
import type { Vec3, World } from '../engine/world'
import type { Geometry } from '../engine/compile'
import type { shading } from './shading'
import { basaltGeometry, rockBatch, rockGeometry } from './rocks'

type Surfaces = ReturnType<typeof shading>
type Parts = {
  land: T.Mesh
  scarps: T.Mesh[]
  sites: string
  debris: Geometry['rocks']
  placements: Geometry['rocks']
  plumes?: T.Mesh
  plants: LeafBatch[]
  cover?: ReturnType<typeof grassWindow>
  pebbles?: ReturnType<typeof pebbleWindow>
  detail?: ReturnType<typeof stoneDetail>
  rocks: T.InstancedMesh[]
  structures: T.InstancedMesh[]
}

// Legacy fields describe the pivot of a round stone. The scanned
// shell is offset towards the base. Fit it to its support patch without
// moving a generator, changing its ID, or modifying the source world.
function settled(stones: Boulder[], terrain: Geometry['terrain']) {
  return stones.map((s): Boulder => {
    if (s.support || s.scale[0] < 0.32) return s
    const [x, y, z] = s.center,
      [width, height] = s.scale
    const floor = surfaceAt(terrain, x, z)
    const { support, sink } = seat(terrain, x, z, floor, width, height)
    return {
      ...s,
      support,
      center: [x, Math.min(y, floor - height * 0.063) - sink, z],
      tilt: s.tilt * 0.45,
    }
  })
}

// Instance batches can share stone shapes, grass, the cube and materials.
// Keep the CPU data even when an edit retires the last GPU instance.
export function geometry(
  scene: T.Scene,
  world: World,
  materials: Surfaces,
  origin: T.Vector3,
  beforeTerrain?: T.Mesh['onBeforeRender'],
) {
  // Preserve double-precision centers separately from the float32 instance
  // buffers. Repeated shifts must always start from the original numbers.
  type Centers = readonly { center: Vec3 }[]
  const centers = new WeakMap<T.InstancedMesh, Centers>()
  function locate(mesh: T.InstancedMesh, source: Centers) {
    const a = mesh.instanceMatrix.array
    for (let i = 0; i < source.length; i++) {
      const c = source[i].center,
        j = i * 16 + 12
      a[j] = c[0] - origin.x
      a[j + 1] = c[1] - origin.y
      a[j + 2] = c[2] - origin.z
    }
    mesh.instanceMatrix.needsUpdate = true
    mesh.boundingBox = null
    mesh.boundingSphere = null
  }
  function batch<M extends T.InstancedMesh>(mesh: M, source: Centers) {
    centers.set(mesh, source)
    if (origin.lengthSq()) locate(mesh, source)
    return mesh
  }
  function position(parts: Parts) {
    parts.land.position.copy(origin).negate()
    for (const mesh of parts.scarps) mesh.position.copy(origin).negate()
    for (const mesh of [...parts.rocks, ...parts.structures, ...parts.plants])
      locate(mesh, centers.get(mesh)!)
  }
  const cube = new T.BoxGeometry()
  const scanned = hasScans(world) ? availableScans(world) : undefined
  const volcanic = scanned && scanRegion(world) === 'highlands'
  const stoneLimit = world.terrain.elevation || volcanic ? 384 : 32000
  const grassLimit = 1536
  const rocks =
    !world.rocks?.length &&
    !(scanned && (world.terrain.ledges || world.terrain.elevation?.piedmont?.scarps?.length))
      ? []
      : scanned
        ? Array.from({ length: volcanic ? volcanicBases.length : 8 }, (_, i) => {
            const layer = volcanic ? volcanicBases[i].level : Math.floor(i / 2)
            const tier = Math.max(0, layer - (world.render.rockDetail === 'compact' ? 1 : 0))
            return scanShape(volcanic ? i : (i % 2) + (i < 2 ? 0 : 2), tier, scanned)
          })
        : !!world.terrain.elevation
          ? Array.from({ length: 6 }, (_, i) =>
              basaltGeometry(i, world.render.rockDetail === 'compact', !!world.terrain.elevation?.biome),
            )
          : [rockGeometry()]
  const flora = world.meadows?.length
    ? { sedge: stems('sedge'), cotton: stems('cotton'), fescue: stems('fescue') }
    : undefined
  const finishes = {
    leaves: flora ? materials.leaves() : undefined,
    cover: world.groundCover ? materials.leaves(true) : undefined,
    land: materials.land(),
    cliff: materials.cliff?.(),
    plumes: materials.plumes,
    alloy: materials.metal(world.architecture.alloy),
    trim: materials.metal(world.architecture.trim),
    signal: materials.signal(),
    stone: rocks.length || world.terrain.elevation?.piedmont ? materials.stone() : undefined,
  }
  finishes.land.shadowSide = T.DoubleSide
  if (finishes.cliff) finishes.cliff.shadowSide = T.DoubleSide
  if ((world.terrain.elevation?.piedmont || scanned) && finishes.stone)
    finishes.stone.shadowSide = T.BackSide
  function ground(terrain: Geometry['terrain']) {
    const { positions, indices, shelter, runoff, windShadow } = terrain.surround ?? terrain
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(positions, 3))
    if (shelter) g.setAttribute('shelter', new T.BufferAttribute(shelter, 1))
    if (runoff) g.setAttribute('runoff', new T.BufferAttribute(runoff, 1))
    if (windShadow) g.setAttribute('windShadow', new T.BufferAttribute(windShadow, 1))
    if (terrain.piedmont) {
      const { weights, offsets } = terrain.piedmont
      const count = positions.length / 3
      // The outer ring has no sediment survey. Zero coverage requests
      // an analytic slope fallback, blended at the stitched interface.
      const extend = (field: Float32Array, size: number) => {
        if (field.length === size * count) return field
        const padded = new Float32Array(size * count)
        padded.set(field)
        return padded
      }
      g.setAttribute('substrate', new T.BufferAttribute(extend(weights, 4), 4))
      g.setAttribute('sedimentChange', new T.BufferAttribute(extend(offsets, 1), 1))
      if (terrain.reliefDetail)
        g.setAttribute('surveyUV', new T.BufferAttribute(extend(terrain.reliefDetail.uv, 2), 2))
    }
    if (terrain.sandBudget) {
      const { offsets } = terrain.sandBudget
      const field = terrain.surround ? new Float32Array(positions.length / 3) : offsets
      if (field !== offsets) field.set(offsets)
      g.setAttribute('sandChange', new T.BufferAttribute(field, 1))
    }
    g.setIndex(new T.BufferAttribute(indices, 1))
    g.computeVertexNormals()
    const land = new T.Mesh(g, finishes.land)
    if (beforeTerrain) land.onBeforeRender = beforeTerrain
    land.position.copy(origin).negate()
    if (terrain.piedmont) {
      land.layers.enable(rangeLayer)
      land.layers.enable(boulderLayer)
    }
    land.castShadow = land.receiveShadow = true
    return land
  }
  function structures(data: Geometry['sections']) {
    const batches: T.InstancedMesh[] = []
    const matrix = new T.Matrix4()
    for (const finish of ['alloy', 'trim', 'signal'] as const) {
      const sections = data.filter((s) => s.finish === finish)
      if (!sections.length) continue
      const mesh = new T.InstancedMesh(cube, finishes[finish], sections.length)
      mesh.castShadow = mesh.receiveShadow = finish !== 'signal'
      mesh.userData.generators = sections.map((s) => s.generator)
      sections.forEach(({ x, y, z, center: c }, i) => {
        matrix.set(x[0], y[0], z[0], c[0], x[1], y[1], z[1], c[1], x[2], y[2], z[2], c[2], 0, 0, 0, 1)
        mesh.setMatrixAt(i, matrix)
      })
      batches.push(batch(mesh, sections))
    }
    return batches
  }
  function stones(data: Geometry['rocks']) {
    if (!finishes.stone) return []
    const groups = rocks.map((): Geometry['rocks'] => [])
    for (const stone of data) {
      const width = stone.scale[0]
      const band = width < 0.65 ? 0 : width < 1.65 ? 2 : width < 4.3 ? 4 : 6
      const variant = volcanic
        ? volcanicShape(stone)
        : scanned
          ? band + ((stone.yaw * (4 / Math.PI)) % 2 >= 1 ? 1 : 0)
          : rocks.length === 1 || width < 0.76
            ? 0
            : width < 2.4
              ? 1 + Math.floor(stone.yaw / Math.PI)
              : 3 + Math.floor(stone.yaw * (1.5 / Math.PI))
      groups[variant].push(stone)
    }
    function clusters(rows: Geometry['rocks']) {
      if (!scanned || !world.terrain.elevation?.piedmont) return partition(rows, stoneLimit)
      // A single batch spanning independent cliffs also spans all of
      // their shadow frusta. Partition each talus fan in its own bounds.
      const sites = new Map<string, Geometry['rocks']>()
      for (const item of rows) {
        const site = item.id.slice(0, item.id.lastIndexOf('/'))
        let group = sites.get(site)
        if (!group) {
          group = []
          sites.set(site, group)
        }
        group.push(item)
      }
      return Array.from(sites.values()).flatMap((items) => partition(items, stoneLimit))
    }
    return groups.flatMap((rows, i) =>
      clusters(rows).map((group) => {
        const mesh = rockBatch(
          group,
          finishes.stone!,
          rocks[i],
          volcanic
            ? volcanicBases[i].height
            : scanned && i >= 2
              ? world.terrain.ledges && i % 2 === 1
                ? 0.65
                : 0.76
              : 1,
        )
        if (world.terrain.elevation?.piedmont || world.terrain.ledges) mesh.layers.enable(boulderLayer)
        if (scanned) mesh.layers.enable(apronLayer)
        return batch(mesh, group)
      }),
    )
  }
  function plantGroups(data: Geometry['plants']) {
    if (!flora || !finishes.leaves) return []
    const batches: LeafBatch[] = []
    for (const family of ['sedge', 'cotton', 'fescue'] as const) {
      const values = data.filter((t) => t.family === family)
      for (const group of partition(values, grassLimit))
        batches.push(batch(leafBatch(group, finishes.leaves, flora[family]), group))
    }
    return batches
  }
  function meshes(parts: Parts) {
    return [
      parts.land,
      ...parts.scarps,
      ...(parts.plumes ? [parts.plumes] : []),
      ...parts.rocks,
      ...(parts.detail?.meshes ?? []),
      ...(parts.pebbles?.meshes ?? []),
      ...parts.structures,
      ...parts.plants,
      ...(parts.cover ? [parts.cover.mesh] : []),
    ]
  }
  function release(parts: Parts, keep?: Parts) {
    if (parts.detail !== keep?.detail) parts.detail?.dispose()
    if (parts.pebbles !== keep?.pebbles) parts.pebbles?.dispose()
    if (parts.cover !== keep?.cover) parts.cover?.dispose()
    if (parts.plumes !== keep?.plumes) parts.plumes?.geometry.dispose()
    if (parts.scarps !== keep?.scarps) {
      for (const mesh of parts.scarps) mesh.geometry.dispose()
      // Some seeds have no suitable slope at all. Release the GPU
      // allocations on commit or rollback, keeping the decoded maps
      // for a later edit. The entire stage owns final disposal.
      if (keep && parts.scarps.length && !keep.scarps.length) materials.releaseCliffMaps?.()
    }
    if (parts.land !== keep?.land) parts.land.geometry.dispose()
    if (parts.plants !== keep?.plants) for (const batch of parts.plants) batch.dispose()
    if (parts.rocks !== keep?.rocks) {
      for (const batch of parts.rocks) batch.dispose()
      if (keep && scanned) {
        const used = new Set(keep.rocks.map((batch) => batch.geometry))
        const retired = new Set(parts.rocks.map((batch) => batch.geometry))
        for (const shape of retired) if (!used.has(shape)) shape.dispose()
      }
    }
    if (parts.structures !== keep?.structures) for (const batch of parts.structures) batch.dispose()
  }
  let current: Parts | undefined
  let data: Geometry | undefined
  function install(next: Geometry, document: World = world) {
    const before = current
    const config = document.terrain.ledges
    const density =
      document.terrain.elevation?.piedmont?.pebbles ?? (scanned ? config?.pebbles : undefined)
    const sites = JSON.stringify(
      config
        ? [config.seed ?? document.seed, config.fields, document.water?.level]
        : (document.terrain.elevation?.piedmont?.scarps ?? []),
    )
    const reuse = before && next.terrain === data?.terrain && sites === before.sites
    const anchors = finishes.cliff && !reuse ? scarpSites(document, next.terrain) : []
    const debris = reuse ? before.debris : talusFan(document, next.terrain, anchors)
    function place() {
      const rows = config && scanned ? settled(next.rocks, next.terrain) : next.rocks
      return debris.length ? rows.concat(debris) : rows
    }
    const placements =
      before && next.rocks === data?.rocks && before.debris === debris ? before.placements : place()
    const groups = before?.placements === placements ? before.rocks : stones(placements)
    const candidate = {
      debris,
      placements,
      sites,
      scarps: reuse
        ? before.scarps
        : finishes.cliff
          ? buildScarps(anchors, next.terrain, finishes.cliff, origin, document.terrain.ledges?.face)
          : [],
      plumes:
        before && next.terrain === data?.terrain
          ? before.plumes
          : finishes.plumes && next.terrain.crests
            ? plumeMesh(next.terrain.crests, finishes.plumes)
            : undefined,
      pebbles:
        !finishes.stone || !density
          ? undefined
          : before?.pebbles && next.terrain === data?.terrain && before.pebbles.density === density
            ? before.pebbles
            : pebbleWindow(document, next.terrain, finishes.stone),
      cover: !finishes.cover
        ? undefined
        : before?.cover &&
            next.terrain === data?.terrain &&
            before.cover.settings === JSON.stringify(document.groundCover)
          ? before.cover
          : grassWindow(document, next.terrain, finishes.cover),
      land: before && next.terrain === data?.terrain ? before.land : ground(next.terrain),
      plants: before && next.plants === data?.plants ? before.plants : plantGroups(next.plants),
      rocks: groups,
      detail:
        groups === before?.rocks
          ? before.detail
          : scanned && groups.length && finishes.stone
            ? stoneDetail(groups, finishes.stone, world.render.rockDetail === 'compact', scanned)
            : undefined,
      structures:
        before && next.sections === data?.sections ? before.structures : structures(next.sections),
    }
    if (before) scene.remove(...meshes(before))
    scene.add(...meshes(candidate))
    current = candidate
    return {
      commit() {
        if (before) release(before, candidate)
        data = next
      },
      rollback() {
        scene.remove(...meshes(candidate))
        current = before
        if (before) {
          position(before)
          scene.add(...meshes(before))
        }
        release(candidate, before)
      },
    }
  }
  return {
    install,
    rebase() {
      if (current) position(current)
    },
    blowingSand(enabled: boolean, eye: T.Vector3) {
      if (!current?.plumes) return
      const [x, z] = world.terrain.elevation?.focus ?? [0, 0]
      current.plumes.visible =
        enabled && Math.hypot(x - eye.x, z - eye.z) < plumeRadius + plumeFadeEnd + 24
    },
    minerals(eye: T.Vector3, hide: boolean, focal: number) {
      let changed = false
      const patch = current?.pebbles
      if (patch) {
        changed = patch.update(eye, origin, focal)
        for (const mesh of patch.meshes) {
          const show = !hide && mesh.count > 0
          changed ||= mesh.visible !== show
          mesh.visible = show
        }
      }
      materials.trackContacts?.(eye, hide ? undefined : current?.placements, data?.plants)
      const gravel = patch?.meshes.some((mesh) => mesh.visible) ? patch.field : undefined
      const staticContacts = !hide && current?.detail && (!patch || gravel)
      materials.setGravel?.(eye, gravel, staticContacts ? current?.placements : undefined)
      if (current) {
        if (current.detail) {
          const updated = current.detail.update(eye, origin, focal)
          changed ||= updated
          for (const mesh of current.detail.meshes) mesh.visible = !hide && mesh.count > 0
        }
        for (const mesh of current.rocks) mesh.visible = !hide
        for (const mesh of current.scarps) mesh.visible = !hide
      }
      return changed
    },
    vegetation(camera: T.PerspectiveCamera, rasterHeight: number) {
      current?.cover?.update(camera, origin)
      if (!current?.plants.length) return
      const scale = projectionScale(camera.fov, camera.aspect, rasterHeight)
      for (const mesh of current.plants) mesh.updateVisibility(camera.position, scale)
    },
    pick(camera: T.Camera, x: number, y: number) {
      const ray = new T.Raycaster()
      ray.layers.mask = camera.layers.mask
      ray.setFromCamera(new T.Vector2(x, y), camera)
      const hit = ray.intersectObjects(scene.children, false).find((h) => h.object.visible)
      if (hit?.instanceId !== undefined)
        return hit.object.userData.generators?.[hit.instanceId] as string | undefined
    },
    dispose() {
      if (current) {
        scene.remove(...meshes(current))
        release(current)
      }
      for (const mat of Object.values(finishes)) mat?.dispose()
      cube.dispose()
      flora?.sedge.dispose()
      flora?.cotton.dispose()
      flora?.fescue.dispose()
      rocks.forEach((g) => g.dispose())
      current = undefined
      data = undefined
    },
  }
}
