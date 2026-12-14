import { plumeRadius } from '../engine/sand'
import { plumeMesh, plumeFadeEnd } from './sand-plumes'
import { rangeLayer, boulderLayer } from './contact'
import { pebbleWindow } from './pebbles'
import { grassWindow } from './cover'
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
  plumes?: T.Mesh
  plants: LeafBatch[]
  cover?: ReturnType<typeof grassWindow>
  pebbles?: ReturnType<typeof pebbleWindow>
  rocks: T.InstancedMesh[]
  structures: T.InstancedMesh[]
}

// One shared cube and a small set of eroded stones and grasses. Replacing instance buffers must
// not dispose these base meshes, their material graphs or the other batches.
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
    for (const mesh of [...parts.rocks, ...parts.structures, ...parts.plants])
      locate(mesh, centers.get(mesh)!)
  }
  const cube = new T.BoxGeometry()
  const stoneLimit = !!world.terrain.elevation ? 384 : 32000
  const grassLimit = 1536
  const rocks = !world.rocks?.length
    ? []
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
    plumes: materials.plumes,
    alloy: materials.metal(world.architecture.alloy),
    trim: materials.metal(world.architecture.trim),
    signal: materials.signal(),
    stone: rocks.length || world.terrain.elevation?.piedmont ? materials.stone() : undefined,
  }
  finishes.land.shadowSide = T.DoubleSide
  if (world.terrain.elevation?.piedmont && finishes.stone) finishes.stone.shadowSide = T.BackSide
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
    if (terrain.piedmont) land.layers.enable(rangeLayer)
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
      const variant =
        rocks.length === 1 || width < 0.76
          ? 0
          : width < 2.4
            ? 1 + Math.floor(stone.yaw / Math.PI)
            : 3 + Math.floor(stone.yaw * (1.5 / Math.PI))
      groups[variant].push(stone)
    }
    return groups.flatMap((rows, i) =>
      partition(rows, stoneLimit).map((group) => {
        const mesh = rockBatch(group, finishes.stone!, rocks[i])
        if (world.terrain.elevation?.piedmont && i > 0) mesh.layers.enable(boulderLayer)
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
      ...(parts.plumes ? [parts.plumes] : []),
      ...parts.rocks,
      ...(parts.pebbles ? [parts.pebbles.mesh] : []),
      ...parts.structures,
      ...parts.plants,
      ...(parts.cover ? [parts.cover.mesh] : []),
    ]
  }
  function release(parts: Parts, keep?: Parts) {
    if (parts.pebbles !== keep?.pebbles) parts.pebbles?.dispose()
    if (parts.cover !== keep?.cover) parts.cover?.dispose()
    if (parts.plumes !== keep?.plumes) parts.plumes?.geometry.dispose()
    if (parts.land !== keep?.land) parts.land.geometry.dispose()
    if (parts.plants !== keep?.plants) for (const batch of parts.plants) batch.dispose()
    if (parts.rocks !== keep?.rocks) for (const batch of parts.rocks) batch.dispose()
    if (parts.structures !== keep?.structures) for (const batch of parts.structures) batch.dispose()
  }
  let current: Parts | undefined
  let data: Geometry | undefined
  function install(next: Geometry, document: World = world) {
    const before = current
    const candidate = {
      plumes:
        before && next.terrain === data?.terrain
          ? before.plumes
          : finishes.plumes && next.terrain.crests
            ? plumeMesh(next.terrain.crests, finishes.plumes)
            : undefined,
      pebbles:
        !finishes.stone || !document.terrain.elevation?.piedmont?.pebbles
          ? undefined
          : before?.pebbles &&
              next.terrain === data?.terrain &&
              before.pebbles.density === document.terrain.elevation.piedmont.pebbles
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
      rocks: before && next.rocks === data?.rocks ? before.rocks : stones(next.rocks),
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
    minerals(eye: T.Vector3, hide: boolean) {
      let changed = false
      const patch = current?.pebbles
      if (patch) {
        const wasVisible = patch.mesh.visible
        changed = patch.update(eye, origin)
        patch.mesh.visible = !hide && patch.mesh.count > 0
        changed ||= wasVisible !== patch.mesh.visible
      }
      materials.setGravel?.(eye, patch?.mesh.visible ? patch.field : undefined)
      if (current) for (const mesh of current.rocks) mesh.visible = !hide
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
