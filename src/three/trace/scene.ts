import * as T from 'three/webgpu'
import { smooth, type Frame } from '../../engine/time'
import type { Tree } from './tree'

type Input = Pick<Tree, 'vertices' | 'faces'>

// Octahedral direction in 2 x 12 bits. Every 24-bit integer is represented
// exactly in a float lane. Never create NaN payloads when packing a normal.
export function packNormal(x: number, y: number, z: number) {
  const l = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1
  let u = x / l,
    v = y / l
  if (z < 0) {
    const a = (1 - Math.abs(v)) * (u < 0 ? -1 : 1)
    v = (1 - Math.abs(u)) * (v < 0 ? -1 : 1)
    u = a
  }
  return Math.round((u + 1) * 2047.5) + 4096 * Math.round((v + 1) * 2047.5)
}
function reflectance(rgb: T.Color) {
  const scale = (v: number) => Math.round(Math.min(0.92, Math.max(v, 0)) * 255)
  return scale(rgb.r) + 256 * scale(rgb.g) + 65536 * scale(rgb.b)
}

// Freeze the exact meshes, LOD and rolling pebble window used for the shot.
// Compute in eye-relative metres *before* narrowing to float. The secondary
// path uses the deposited material's mean diffuse colour per triangle. UVs,
// PBR maps, micro-shadows and the display transform stay on the primary.
export function triangles(scene: T.Scene, camera: T.PerspectiveCamera, frame: Frame): Input {
  const objects: T.Mesh[] = []
  let points = 0,
    triangles = 0
  scene.updateMatrixWorld(true)
  scene.traverseVisible((obj) => {
    if (!(obj instanceof T.Mesh) || !obj.castShadow || !camera.layers.test(obj.layers)) return
    const g = obj.geometry as T.BufferGeometry
    const count = obj instanceof T.InstancedMesh ? obj.count : 1
    if (!count) return
    objects.push(obj)
    points += g.attributes.position.count * count
    triangles += ((g.index?.count ?? g.attributes.position.count) * count) / 3
  })
  if (!triangles || triangles > 4_000_000 || points > 6_000_000)
    throw Error('경로 추적용 메시의 크기를 확인하세요. 최대 400만 삼각형입니다.')
  const vertices = new Float32Array(4 * points)
  const faces = new Uint32Array(4 * triangles)
  let vertex = 0,
    face = 0
  const { rock, high, sand, earth } = frame.pigments
  const pigments = [rock, high, sand ?? high, earth ?? high].map((s) => new T.Color(s))
  const mean = new T.Color(rock).lerp(pigments[1], 0.27)
  const stones = reflectance(mean)
  const sandBed = reflectance(pigments[2].clone().lerp(pigments[1], 0.18))
  const base = new T.Color()
  const snow = new T.Color(0.65, 0.73, 0.79)
  const mineral = frame.strata
    ? new T.Color(frame.strata.oxide).lerp(new T.Color(frame.strata.tuff), 0.47)
    : pigments[0]
  const herb = pigments[1].clone().multiplyScalar(0.69)
  const vector = new T.Vector3()
  const basis = new T.Matrix3(),
    matrix = new T.Matrix4()
  for (const obj of objects) {
    const g = obj.geometry as T.BufferGeometry
    const { position: p, normal: n, substrate } = g.attributes
    const indices = g.getIndex()
    const instances = obj instanceof T.InstancedMesh ? obj.count : 1
    const count = indices?.count ?? p.count
    const at = (i: number) => (indices ? indices.getX(i) : i)
    const ground = !(obj instanceof T.InstancedMesh) && !g.attributes.clearance
    const upland = ground && !frame.transport
    const colours = substrate || upland ? new Uint32Array(count / 3) : undefined
    if (substrate && colours) {
      for (let j = 0; j < count; j += 3) {
        base.setRGB(0, 0, 0)
        for (let k = 0; k < 4; k++) {
          const m =
            (substrate.getComponent(at(j), k) +
              substrate.getComponent(at(j + 1), k) +
              substrate.getComponent(at(j + 2), k)) /
            3
          base.r += m * pigments[k].r
          base.g += m * pigments[k].g
          base.b += m * pigments[k].b
        }
        colours[j / 3] = reflectance(base) || stones
      }
    } else if (upland && colours) {
      // Mean secondary reflectance for each patch of the measured bed.
      // Keep white snow, iron-rich tuff and vegetated slopes distinct.
      const shelter = g.attributes.shelter
      for (let j = 0; j < count; j += 3) {
        const a = at(j),
          b = at(j + 1),
          c = at(j + 2)
        const y = (p.getY(a) + p.getY(b) + p.getY(c)) / 3
        const up = n ? (n.getY(a) + n.getY(b) + n.getY(c)) / 3 : 1
        const lee = shelter ? (shelter.getX(a) + shelter.getX(b) + shelter.getX(c)) / 3 : 0
        const slope = smooth(0.51, 0.96, up)
        const cover = smooth(0.27, 0.87, frame.cover) * slope
        const ice = smooth(
          -56,
          70,
          y - frame.snowLine + (up - 0.9) * 197 + frame.snowDrift * (lee - 0.29) * 183,
        )
        base
          .copy(pigments[0])
          .lerp(mineral, frame.strata?.strength ?? 0)
          .lerp(herb, cover)
          .multiplyScalar(1 - 0.23 * frame.wetness)
          .lerp(snow, ice)
        colours[j / 3] = reflectance(base)
      }
    }
    for (let i = 0; i < instances; i++) {
      if (obj instanceof T.InstancedMesh) {
        obj.getMatrixAt(i, matrix)
        matrix.premultiply(obj.matrixWorld)
      } else matrix.copy(obj.matrixWorld)
      matrix.elements[12] -= camera.position.x
      matrix.elements[13] -= camera.position.y
      matrix.elements[14] -= camera.position.z
      basis.getNormalMatrix(matrix)
      for (let j = 0; j < count; j += 3) {
        faces[face++] = vertex + at(j)
        faces[face++] = vertex + at(j + 1)
        faces[face++] = vertex + at(j + 2)
        // Bit 24 distinguishes the smooth survey from sharp rock edges.
        const pigment = colours?.[j / 3] ?? (ground ? sandBed : stones)
        faces[face++] = pigment | (ground ? 0x01000000 : 0)
      }
      for (let j = 0; j < p.count; j++) {
        const k = 4 * vertex++
        vector.fromBufferAttribute(p, j).applyMatrix4(matrix).toArray(vertices, k)
        if (n) vector.fromBufferAttribute(n, j).applyNormalMatrix(basis)
        else vector.set(0, 1, 0)
        vertices[k + 3] = packNormal(vector.x, vector.y, vector.z)
      }
    }
  }
  return { vertices, faces }
}

export async function sceneTree(
  scene: T.Scene,
  camera: T.PerspectiveCamera,
  frame: Frame,
  signal: AbortSignal,
) {
  signal.throwIfAborted()
  const { vertices, faces } = triangles(scene, camera, frame)
  return new Promise<Tree>((resolve, reject) => {
    const worker = new Worker(new URL('./tree.worker.ts', import.meta.url), { type: 'module' })
    function finish() {
      signal.removeEventListener('abort', abort)
      worker.terminate()
    }
    function abort() {
      finish()
      reject(signal.reason)
    }
    worker.onmessage = (e) => {
      finish()
      if (e.data.error) reject(Error(e.data.error))
      else resolve(e.data)
    }
    worker.onerror = (e) => {
      finish()
      e.preventDefault()
      reject(Error(e.message))
    }
    worker.onmessageerror = () => {
      finish()
      reject(Error('경로 추적용 메시를 읽지 못했습니다.'))
    }
    signal.addEventListener('abort', abort)
    try {
      worker.postMessage({ vertices, faces }, [vertices.buffer, faces.buffer])
    } catch (e) {
      finish()
      reject(e)
    }
  })
}
