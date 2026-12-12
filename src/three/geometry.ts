import * as T from 'three/webgpu'
import type { World } from '../engine/world'
import type { Geometry } from '../engine/compile'
import type { shading } from './shading'
import { rockBatch, rockGeometry } from './rocks'

type Surfaces = ReturnType<typeof shading>
type Parts = { land: T.Mesh; rocks: T.InstancedMesh[]; structures: T.InstancedMesh[] }

// One shared cube and one eroded stone. Replacing instance buffers must
// not dispose these base meshes, their material graphs or the other batches.
export function geometry(scene: T.Scene, world: World, materials: Surfaces) {
  const cube = new T.BoxGeometry()
  const rock = world.rocks?.length ? rockGeometry() : undefined
  const finishes = {
    land: materials.land(),
    alloy: materials.metal(world.architecture.alloy),
    trim: materials.metal(world.architecture.trim),
    signal: materials.signal(),
    stone: rock ? materials.stone() : undefined,
  }
  finishes.land.shadowSide = T.DoubleSide
  function ground({ positions, indices }: Geometry['terrain']) {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.BufferAttribute(positions, 3))
    g.setIndex(new T.BufferAttribute(indices, 1))
    g.computeVertexNormals()
    const land = new T.Mesh(g, finishes.land)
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
      batches.push(mesh)
    }
    return batches
  }
  function stones(data: Geometry['rocks']) {
    return data.length && rock && finishes.stone ? [rockBatch(data, finishes.stone, rock)] : []
  }
  function meshes(parts: Parts) {
    return [parts.land, ...parts.rocks, ...parts.structures]
  }
  function release(parts: Parts, keep?: Parts) {
    if (parts.land !== keep?.land) parts.land.geometry.dispose()
    if (parts.rocks !== keep?.rocks) for (const batch of parts.rocks) batch.dispose()
    if (parts.structures !== keep?.structures) for (const batch of parts.structures) batch.dispose()
  }
  let current: Parts | undefined
  let data: Geometry | undefined
  function install(next: Geometry) {
    const before = current
    const candidate = {
      land: before && next.terrain === data?.terrain ? before.land : ground(next.terrain),
      rocks: before && next.rocks === data?.rocks ? before.rocks : stones(next.rocks),
      structures:
        before && next.sections === data?.sections ? before.structures : structures(next.sections),
    }
    if (before) scene.remove(...meshes(before))
    scene.add(...meshes(candidate))
    return {
      commit() {
        if (before) release(before, candidate)
        current = candidate
        data = next
      },
      rollback() {
        scene.remove(...meshes(candidate))
        if (before) scene.add(...meshes(before))
        release(candidate, before)
      },
    }
  }
  return {
    install,
    pick(camera: T.Camera, x: number, y: number) {
      const ray = new T.Raycaster()
      ray.setFromCamera(new T.Vector2(x, y), camera)
      const hit = ray.intersectObjects(scene.children, false)[0]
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
      rock?.dispose()
      current = undefined
      data = undefined
    },
  }
}
