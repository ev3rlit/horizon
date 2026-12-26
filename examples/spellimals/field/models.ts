import * as T from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { habitats, height, type HabitatId, type PropId } from '../habitats'

const names = ['Belfry', 'Chime', 'Market', 'Cottage', 'Arrow', 'Target', 'Wheel', 'Bell'] as const
type Model = (typeof names)[number]
type Vegetation = (prop: PropId, count: number) => T.InstancedMesh
const borrowed = new WeakSet<T.Mesh>()
export function clearGroup(root: T.Group) {
  const geometry = new Set<T.BufferGeometry>()
  const materials = new Set<T.Material>()
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return
    if (o instanceof T.InstancedMesh) o.dispose()
    if (borrowed.has(o)) return
    geometry.add(o.geometry)
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) materials.add(m)
  })
  geometry.forEach((g) => g.dispose())
  materials.forEach((m) => m.dispose())
  root.clear()
}

export async function hamlet(source: string | ArrayBuffer) {
  const loader = new GLTFLoader()
  const { scene } = await (typeof source === 'string'
    ? loader.loadAsync(source)
    : loader.parseAsync(source, ''))
  const models = new Map<Model, T.Mesh>()
  for (const name of names) {
    const mesh = scene.getObjectByName(name)
    if (!(mesh instanceof T.Mesh) || !mesh.geometry.attributes.color)
      throw Error('Missing landmark ' + name)
    models.set(name, mesh)
  }
  function copy(name: Model) {
    const node = models.get(name)!.clone()
    borrowed.add(node)
    node.castShadow = node.receiveShadow = true
    return node
  }
  function arrangement(root: T.Group, id: HabitatId, vegetation: Vegetation, flat = false) {
    const floor = (x: number, z: number) => (flat ? 0 : height(habitats[id], x, z))
    function place(name: Model, x: number, z: number, scale = 1, yaw = 0, lift = 0) {
      const node = copy(name)
      node.scale.setScalar(scale)
      node.position.set(x, floor(x, z) + lift, z)
      node.rotation.y = yaw
      root.add(node)
      return node
    }
    const plants = new Map<PropId, T.Matrix4[]>()
    function plant(id: PropId, x: number, z: number, scale = 1, yaw = 0, lift = 0, stretch = 1) {
      const m = new T.Matrix4().makeRotationY(yaw)
      m.scale(new T.Vector3(scale * stretch, scale, scale))
      m.setPosition(x, floor(x, z) + lift, z)
      if (!plants.has(id)) plants.set(id, [])
      plants.get(id)!.push(m)
    }
    function finish() {
      for (const [id, values] of plants) {
        const mesh = vegetation(id, values.length)
        borrowed.add(mesh)
        values.forEach((v, i) => mesh.setMatrixAt(i, v))
        root.add(mesh)
      }
    }
    function fence(x: number, z: number, width: number, yaw = 0) {
      const scale = 0.94
      plant('fence', x, z, scale, yaw, 0, width / (2.4 * scale))
    }
    function meadow(x: number, z: number, scale = 1) {
      plant('daisy', x, z, scale, 1.47)
      plant('cornflower', x + 0.22, z - 0.23, scale * 0.93, 2.26)
      plant('poppy', x - 0.22, z + 0.16, scale * 0.92)
    }
    return { place, plant, finish, fence, meadow }
  }
  return { copy, arrangement, dispose: () => clearGroup(scene) }
}
export type Hamlet = Awaited<ReturnType<typeof hamlet>>
export type Layout = ReturnType<Hamlet['arrangement']>
