import { pixelScale, type ViewCamera } from '../../packages/scene/src/camera'
import {coastScene} from './coast/scene'
import { screeCover } from '../../packages/engine/src/scree'
import { trailWear } from '../../packages/engine/src/trail'
import { conifers, treeHabitat } from '../../packages/engine/src/woodland'
import { spruceBatches } from './spruce'
import directData from '../../examples/studio/assets/virtual/crags.avg?url&no-inline'
import { directBatch } from './virtual/direct'
import { surveyScans } from './virtual/scans'
import { microMaterial, microRocks } from './virtual/micro'
import { riverObstacles } from './river-flow'
import { openPages, virtualCrags } from './virtual/runtime'
import type { Cluster } from './virtual/archive'
import { rockLayer, turfShadowLayer } from './contact'
import { bedSampler } from '../../packages/engine/src/turf'
import { grassHabitat, type GrassSite } from '../../packages/engine/src/sward'
import { gravelPatch } from './gravel'
import { grassTiles } from './grass-tiles'
import type { Frame } from '../../packages/engine/src/time'
import cragData from '../../examples/studio/assets/alpine/crags.bin?url&inline'
import { readCrags } from './crags'
import { projectedCrags } from './crag-lod'
import { partition } from './partition'
import { splitTerrain, terrainShadowLayer } from './terrain-ranges'
import { virtualTerrain } from './virtual/terrain'
import { alpineTuft, stems, leafBatch, type LeafBatch } from './foliage'
import { projectionScale } from '../../packages/engine/src/policy'
import * as T from 'three/webgpu'
import type { Vec3, World } from '../../packages/engine/src/world'
import type { Geometry } from '../../packages/engine/src/compile'
import type { shading } from './shading'
import { basaltGeometry, rockBatch, rockGeometry, rockMatrix } from './rocks'

type Surfaces = ReturnType<typeof shading>
type Parts = {
  land: T.Mesh
  forest?: ReturnType<typeof spruceBatches>
  grass?: ReturnType<typeof grassTiles>
  gravel?: ReturnType<typeof gravelPatch>
  plants: LeafBatch[]
  rocks: T.InstancedMesh[]
  virtual?: ReturnType<typeof virtualCrags>
  projected?: ReturnType<typeof projectedCrags>
  structures: T.InstancedMesh[]
}

// One shared cube and a small set of eroded stones and grasses. Replacing instance buffers must
// not dispose these base meshes, their material graphs or the other batches.
export function geometry(
  scene: T.Scene,
  world: World,
  materials: Surfaces,
  origin: T.Vector3,
  initial: Geometry,
  beforeTerrain?: T.Mesh['onBeforeRender'],
  invalidate: () => void = () => {},
  gpu?: T.WebGPURenderer,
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
    parts.forest?.group.position.copy(origin).negate()
    for (const mesh of [...parts.rocks, ...parts.structures, ...parts.plants])
      locate(mesh, centers.get(mesh)!)
  }
  const terrain=initial.terrain
  const cube = new T.BoxGeometry()
  const stoneLimit = world.terrain.elevation ? 384 : 32000
  const grassLimit = 1536
  const packed =
    world.rocks?.length && world.terrain.elevation?.alpine
      ? Uint8Array.from(atob(cragData.slice(cragData.indexOf(',') + 1)), (c) => c.charCodeAt(0))
      : undefined
  const crags = packed ? readCrags(packed.buffer) : undefined
  const options = world.render.virtualGeometry
  const directGpu = options?.raster === 'direct' ? gpu : undefined
  const coast= materials.coast?coastScene(world,initial,scene,origin,materials.coast,directGpu,invalidate):undefined
  const pages =
    !directGpu && packed && world.render.virtualGeometry
      ? openPages(world.render.virtualGeometry, packed, invalidate)
      : undefined
  const rocks = crags
    ? crags.shapes
    : !world.rocks?.length
      ? []
      : world.terrain.elevation
        ? Array.from({ length: 6 }, (_, i) => basaltGeometry(i))
        : [rockGeometry()]
  const adaptive = crags && world.render.rockPixelError !== undefined ? crags : undefined
  const flora = world.meadows?.length
    ? { sedge: stems('sedge'), cotton: stems('cotton', !!world.terrain.elevation?.alpine) }
    : undefined
  const turf =
    flora && world.terrain.elevation?.alpine
      ? Array.from({ length: 6 }, (_, i) => alpineTuft(i))
      : undefined
  const finishes = {
    spruce: world.terrain.elevation?.alpine?.woodland ? materials.spruce() : undefined,
    leaves: flora ? materials.leaves() : undefined,
    land: materials.land(),
    gravel: materials.gravel?.create(),
    alloy: materials.metal(world.architecture.alloy),
    trim: materials.metal(world.architecture.trim),
    signal: materials.signal(),
    stone: rocks.length ? materials.stone() : undefined,
    micro: options?.micro?.triangles && adaptive ? microMaterial(materials.stone()) : undefined,
  }
  const direct =
    directGpu && options && finishes.stone
      ? directBatch(directGpu, directData, 1024, options, materials.stone(), invalidate)
      : undefined
  if (direct) scene.add(direct.group)
  const micro =
    options?.micro && adaptive && finishes.micro
      ? microRocks(adaptive, options.micro, finishes.micro, invalidate)
      : undefined
  if (micro) scene.add(micro.group)
  const scans = options?.scans
    ? surveyScans(
        options,
        terrain,
        scene,
        directGpu,
        world.render.passes?.reflections === false ? undefined : world.water?.level,
        materials.stone,
        invalidate,
        world.render.passes?.compactAlpine ? 512 : 1024,
      )
    : undefined
  // The GPU drawing pipelines evaluate colorNode on pulled vertices.
  // Keep the original opaque fragment graph for shadows and diagnostics.
  const pulled = pages ? new T.NodeMaterial() : undefined
  if (pulled) pulled.colorNode = finishes.stone!.fragmentNode as T.Node<'vec4'>
  finishes.land.shadowSide = T.DoubleSide
  const clips = new WeakMap<T.Mesh, ReturnType<typeof splitTerrain>>()
  const terrainPages = new WeakMap<T.Mesh, ReturnType<typeof virtualTerrain>>()
  function ground(terrain: Geometry['terrain']) {
    const { positions, indices, shelter, runoff, windShadow } = terrain.surround ?? terrain
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(positions, 3))
    if (shelter) g.setAttribute('shelter', new T.BufferAttribute(shelter, 1))
    if (runoff) g.setAttribute('runoff', new T.BufferAttribute(runoff, 1))
    if (windShadow) g.setAttribute('windShadow', new T.BufferAttribute(windShadow, 1))
    g.setIndex(new T.BufferAttribute(indices, 1))
    g.computeVertexNormals()
    const trail = world.terrain.elevation?.alpine?.trail
    const wear = trail && trailWear(trail, positions)
    if (wear) g.setAttribute('trailWear', new T.BufferAttribute(wear, 1))
    const fans = world.render.passes?.rockFissures
      ? screeCover(terrain, world.terrain.elevation?.focus ?? [0, 0], world.water?.level ?? 0)
      : undefined
    if (fans) g.setAttribute('scree', new T.BufferAttribute(fans, 1))
    if (finishes.spruce) {
      const cover = treeHabitat(world, terrain.surround ?? terrain, g.getAttribute('normal').array, fans)
      if (wear) for (let i = 0; i < wear.length; i++) cover[i] *= Math.max(0, 1 - 2 * wear[i])
      g.setAttribute('treeHabitat', new T.BufferAttribute(cover, 1))
    }
    if (materials.grass) {
      const habitat = grassHabitat(
        terrain.surround ?? terrain,
        g.getAttribute('normal').array,
        world.seed,
      )
      if (fans) for (let i = 0; i < fans.length; i++) habitat[i] *= 1 - fans[i]
      if (wear) for (let i = 0; i < wear.length; i++) habitat[i] *= Math.max(0, 1 - 1.59 * wear[i])
      g.setAttribute('grassHabitat', new T.BufferAttribute(habitat, 1))
    }
    const land = new T.Mesh(g, finishes.land)
    if (beforeTerrain) land.onBeforeRender = beforeTerrain
    land.position.copy(origin).negate()
    land.castShadow = land.receiveShadow = true
    // The reference WebGL software path deliberately drains once before
    // the single terrain draw. Preserve that ordering on this backend.
    if (options?.terrain) {
      terrainPages.set(
        land,
        virtualTerrain(
          land,
          terrain,
          options.terrain,
          world.water?.level,
          world.render.passes?.reflections !== false,
          invalidate,
        ),
      )
    } else if (terrain.branches && !beforeTerrain && world.render.passes?.terrainCulling === true) {
      clips.set(land, splitTerrain(land, terrain, world.water?.level))
    }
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
  const casters = new WeakMap<T.InstancedMesh, Geometry['rocks']>()
  const transform = new T.Object3D()
  // Remove the exact instances now cast by the deformed meshes. Rebuild
  // only affected batches and retain absolute centres for future rebases.
  function syncCasters(batches: T.InstancedMesh[]) {
    if (!micro?.membersChanged) return
    for (const mesh of batches) {
      const all = casters.get(mesh)!
      if (mesh.count === all.length && !all.some(micro.has)) continue
      const rows = all.filter((b) => !micro.has(b))
      mesh.count = rows.length
      mesh.userData.generators = rows.map((b) => b.id.split('/')[0])
      rows.forEach((stone, i) => mesh.setMatrixAt(i, rockMatrix(transform, stone)))
      centers.set(mesh, rows)
      locate(mesh, rows)
    }
  }
  function stones(data: Geometry['rocks']) {
    if (!finishes.stone) return []
    const groups = rocks.map((): Geometry['rocks'] => [])
    for (const stone of data) {
      const width = stone.scale[0]
      const variant = crags
        ? crags.index(stone)
        : rocks.length === 1 || width < 0.76
          ? 0
          : width < 2.4
            ? 1 + Math.floor(stone.yaw / Math.PI)
            : 3 + Math.floor(stone.yaw * (1.5 / Math.PI))
      groups[variant].push(stone)
    }
    return groups.flatMap((rows, i) =>
      partition(rows, stoneLimit).map((group) => {
        const mesh = batch(rockBatch(group, finishes.stone!, rocks[i]), group)
        if (micro) casters.set(mesh, group)
        // Keep the fixed, size-based casters for cached directional and
        // contact shadows. The viewing camera gets the projected batches.
        if (adaptive) mesh.layers.set(rockLayer)
        // The stone shadow map has 19 cm texels. Let only the smallest
        // shingle batches cast into the existing close vegetation map.
        if (crags?.isShingle(i) && world.water && world.render.passes?.contactShadows !== false)
          mesh.layers.enable(turfShadowLayer)
        return mesh
      }),
    )
  }
  function plantGroups(data: Geometry['plants'], site?: GrassSite) {
    if (!flora || !finishes.leaves) return []
    const batches: LeafBatch[] = []
    const sample = materials.grass?.turf && site ? bedSampler(site) : undefined
    for (const family of ['sedge', 'cotton'] as const) {
      const values = data.filter((t) => t.family === family)
      if (turf && family === 'sedge') {
        const rows = turf.map((): Geometry['plants'] => [])
        for (const plant of values) {
          const i = Math.floor((plant.yaw * 23) / (Math.PI * 2))
          rows[i < 20 ? i % 4 : 4 + (i % 2)].push(plant)
        }
        for (const [i, list] of rows.entries())
          for (const group of partition(list, grassLimit))
            batches.push(batch(leafBatch(group, finishes.leaves, turf[i], sample), group))
      } else
        for (const group of partition(values, grassLimit))
          batches.push(batch(leafBatch(group, finishes.leaves, flora[family], sample), group))
    }
    if (
      sample &&
      world.render.passes?.grassBlades !== false &&
      world.render.passes?.turfShadows !== false
    ) {
      finishes.leaves.shadowSide = T.DoubleSide
      for (const mesh of batches) {
        mesh.castShadow = true
        mesh.layers.enable(turfShadowLayer)
      }
    }
    return batches
  }
  function meshes(parts: Parts) {
    return [
      parts.land,
      ...(parts.forest ? [parts.forest.group] : []),
      ...(parts.gravel ? [parts.gravel.mesh] : []),
      ...parts.rocks,
      ...(parts.projected?.meshes ?? []),
      ...(parts.virtual ? [parts.virtual.group] : []),
      ...parts.structures,
      ...parts.plants,
      ...(parts.grass ? [parts.grass.group] : []),
    ]
  }
  function release(parts: Parts, keep?: Parts) {
    if (parts.land !== keep?.land) terrainPages.get(parts.land)?.dispose()
    if (parts.gravel !== keep?.gravel) parts.gravel?.dispose()
    if (parts.forest !== keep?.forest) parts.forest?.dispose()
    if (parts.grass !== keep?.grass) parts.grass?.dispose()
    if (parts.land !== keep?.land)
      parts.land.traverse((object) => {
        if (object instanceof T.Mesh) object.geometry.dispose()
      })
    if (parts.plants !== keep?.plants) for (const batch of parts.plants) batch.dispose()
    if (parts.rocks !== keep?.rocks) for (const batch of parts.rocks) batch.dispose()
    if (parts.virtual !== keep?.virtual) parts.virtual?.dispose()
    if (parts.projected !== keep?.projected)
      for (const batch of parts.projected?.meshes ?? []) batch.dispose()
    if (parts.structures !== keep?.structures) for (const batch of parts.structures) batch.dispose()
  }
  let current: Parts | undefined
  let data: Geometry | undefined
  function install(next: Geometry) {
    const before = current
    const land = before && next.terrain === data?.terrain ? before.land : ground(next.terrain)
    const site = materials.grass
      ? {
          terrain: next.terrain,
          potential: land.geometry.getAttribute('grassHabitat').array as Float32Array,
          seed: world.seed,
          level: world.water?.level ?? -50000,
        }
      : undefined
    const candidate = {
      land,
      forest:
        before && before.land === land
          ? before.forest
          : finishes.spruce && site
            ? spruceBatches(
                conifers(
                  {
                    ...site,
                    potential: land.geometry.getAttribute('treeHabitat').array as Float32Array,
                  },
                  world.terrain.elevation?.focus ?? [0, 0],
                ),
                finishes.spruce,
                origin,
              )
            : undefined,
      gravel:
        before && before.land === land
          ? before.gravel
          : materials.gravel && finishes.gravel && site
            ? gravelPatch(site, materials.gravel.heights, finishes.gravel)
            : undefined,
      grass:
        before && before.land === land
          ? before.grass
          : materials.grass && site
            ? grassTiles(world, site, materials.grass, materials.coats)
            : undefined,
      plants:
        before && next.plants === data?.plants && (!site || before.land === land)
          ? before.plants
          : plantGroups(next.plants, site),
      rocks: before && next.rocks === data?.rocks ? before.rocks : stones(next.rocks),
      virtual:
        before && next.rocks === data?.rocks
          ? before.virtual
          : (pages || direct) && adaptive
            ? virtualCrags(
                next.rocks,
                adaptive,
                pages,
                world.render.passes?.reflections === false ? undefined : world.water?.level,
                direct,
                micro,
              )
            : undefined,
      projected:
        before && next.rocks === data?.rocks
          ? before.projected
          : !pages && !direct && adaptive && finishes.stone
            ? projectedCrags(next.rocks, adaptive, finishes.stone, stoneLimit)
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
    coast,
    pages,
    direct,
    scans,
    micro,
    async prepareFlow(data: Geometry) {
      const flow = materials.flow
      if (!flow) return
      await scans?.ready
      const rocks = riverObstacles(flow.channel, data.rocks, crags)
      if (scans) rocks.push(...scans.sections())
      return flow.prepare(data.terrain, rocks)
    },
    get treeCount() {
      return current?.forest?.count ?? 0
    },
    get flowStats() {
      return materials.flow?.stats
    },
    get terrainPages() {
      return current ? terrainPages.get(current.land) : undefined
    },
    get virtualStats() {
      return current?.virtual?.stats
    },
    get virtualGroup() {
      return current?.virtual?.group
    },
    pull: false,
    full: undefined as Map<number, Cluster[]> | undefined,
    rebase() {
      if (current) position(current)
    },
    visibility(camera: ViewCamera, rasterHeight: number, frame: Frame, eager = false) {
      coast?.update(camera,rasterHeight,frame,eager)
      this.terrainPages?.update(camera, rasterHeight, origin, eager)
      scans?.update(camera, rasterHeight, origin, frame.render.rockPixelError!, eager)
      current?.virtual?.update(
        camera,
        rasterHeight,
        frame.render.rockPixelError!,
        origin,
        this.pull ? pulled! : finishes.stone!,
        this.full,
      )
      if (current) syncCasters(current.rocks)
      if (frame.render.rockPixelError !== undefined)
        current?.projected?.update(
          frame.pose.eye,
          'fov' in camera ? camera.fov : camera,
          rasterHeight,
          frame.render.rockPixelError,
          origin,
        )
      current?.gravel?.update(frame, origin)
      current?.grass?.update(frame, rasterHeight, origin, camera)
      if (current) clips.get(current.land)?.(camera, origin)
      if (!current?.plants.length) return
      const scale = 'fov' in camera
        ? projectionScale(camera.fov, camera.aspect, rasterHeight)
        : pixelScale(camera, rasterHeight)
      const reach = materials.grass?.turf ? materials.grass.reach.value.z : undefined
      for (const mesh of current.plants) {
        if (current.grass && (!frame.cover || world.render.passes?.grassBlades === false))
          mesh.visible = false
        else mesh.updateVisibility(camera.position, scale, reach, 'top' in camera)
      }
    },
    pick(camera: T.Camera, x: number, y: number) {
      const ray = new T.Raycaster()
      ray.setFromCamera(new T.Vector2(x, y), camera)
      if (direct) ray.layers.enable(rockLayer)
      if (this.terrainPages) ray.layers.enable(terrainShadowLayer)
      const hit = ray.intersectObjects(scene.children, true).find((h) => h.object.visible)
      if (hit?.instanceId !== undefined)
        return hit.object.userData.generators?.[hit.instanceId] as string | undefined
      return hit?.object.userData.generator as string | undefined
    },
    dispose() {
      if (current) {
        scene.remove(...meshes(current))
        release(current)
      }
      pages?.dispose()
      direct?.dispose()
      scans?.dispose()
      coast?.dispose()
      micro?.dispose()
      pulled?.dispose()
      for (const mat of Object.values(finishes)) mat?.dispose()
      cube.dispose()
      flora?.sedge.dispose()
      flora?.cotton.dispose()
      turf?.forEach((f) => f.dispose())
      rocks.forEach((g) => g.dispose())
      current = undefined
      data = undefined
    },
  }
}
