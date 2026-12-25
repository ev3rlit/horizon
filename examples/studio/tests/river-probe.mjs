import * as T from 'three/webgpu'
import {
  cameraPosition,
  dot,
  float,
  normalize,
  outputStruct,
  positionWorld,
  screenUV,
  vec3,
  vec4,
} from 'three/tsl'
import {
  riverSource,
  riverOptics,
  waterFresnel,
  waterTransmittance,
} from '../../../src/three/river-optics.ts'
import { renderTo } from '../../../src/three/render-state.ts'
import { defaultWaterExtinction } from '../../../packages/engine/src/time.ts'
import { bankProbe } from './river-bank-probe.mjs'
import { probeVelocity } from './river-velocity-probe.mjs'

// The center ray hits level water at 45 degrees. The bed encodes its own
// projected coordinates, so a CPU test can locate the optical hit directly.
export async function probeWater(forceWebGL, reversedDepthBuffer) {
  const gpu = new T.WebGPURenderer({
    canvas: document.createElement('canvas'),
    forceWebGL,
    reversedDepthBuffer,
    antialias: true,
  })
  await gpu.init()
  const size = 257
  const center = (size - 1) / 2
  gpu.setSize(size, size, false)
  const camera = new T.PerspectiveCamera(60, 1, 0.1, 100)
  camera.position.set(0, 2, 0)
  camera.lookAt(0, 0, -2)
  const scene = new T.Scene()
  const surface = new T.Scene()
  const source = riverSource(gpu)
  source.target.setSize(size, size)
  const target = new T.RenderTarget(size, size, {
    count: 3,
    type: T.HalfFloatType,
    depthBuffer: false,
  })
  function plane(parent, width, height, y, z, fragment) {
    const material = new T.MeshBasicNodeMaterial()
    material.fragmentNode = fragment
    const mesh = new T.Mesh(new T.PlaneGeometry(width, height), material)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(0, y, z)
    parent.add(mesh)
    return mesh
  }
  const bottom = plane(scene, 60, 60, -1, -2, vec4(screenUV, 0.25, 1))
  // This bright slab can block either the projected sample or the original
  // ray. A contribution from it turns the blue channel from 0.25 to 8.
  const slab = plane(scene, 2, 0.13, 0.5, -1.31, vec4(0, 0, 8, 1))
  const ray = normalize(positionWorld.sub(cameraPosition))
  const normal = vec3(0, 1, 0)
  const hit = riverOptics(source, ray, normal, float(1))
  const fresnel = waterFresnel(dot(normal, ray.negate()).saturate())
  plane(
    surface,
    60,
    60,
    0,
    0,
    outputStruct(
      vec4(hit.depth, hit.path, hit.confidence, fresnel),
      vec4(hit.transmitted, waterFresnel(float(0))),
      vec4(waterTransmittance(hit.path, vec3(...defaultWaterExtinction)), waterFresnel(float(1))),
    ),
  )
  async function read(attachment, y = center) {
    const values = await gpu.readRenderTargetPixelsAsync(target, center, y, 1, 1, attachment)
    return Array.from(values, (x) => (values.BYTES_PER_ELEMENT === 2 ? T.DataUtils.fromHalfFloat(x) : x))
  }
  async function sample() {
    renderTo(gpu, source.target, () => gpu.render(scene, camera))
    renderTo(gpu, target, () => gpu.render(surface, camera))
    return { optics: await read(0), light: await read(1), through: await read(2) }
  }
  try {
    slab.visible = false
    const bed = await sample()
    const edge = await read(0, gpu.coordinateSystem === T.WebGPUCoordinateSystem ? size - 1 : 0)
    slab.visible = true
    const blocked = await sample()
    slab.position.z = -1.5
    const dry = await sample()
    slab.position.set(0, -0.19, -2.19)
    const stone = await sample()
    // Shift the slab under the refracted ray, keeping it submerged.
    slab.position.z = -2.15
    const submerged = await sample()
    // Pivot the floor about the point 1 m below the centre water ray.
    // Encoding screen UV in its color lets us check the hit independently.
    slab.visible = false
    const ramps = []
    for (const [height, range] of [
      [2, 2],
      [1.5, 4],
    ]) {
      camera.position.set(0, height, range - 2)
      camera.lookAt(0, 0, -2)
      for (const grade of [-0.65, -0.3, 0, 0.15, 0.32]) {
        bottom.rotation.x = -Math.PI / 2 - Math.atan(grade)
        ramps.push({ height, range, grade, ...(await sample()) })
      }
    }
    const bank = await bankProbe(gpu, source)
    const velocity = !reversedDepthBuffer ? await probeVelocity(gpu) : undefined
    return {
      reversed: source.reversed,
      samples: source.samples,
      bed,
      edge,
      blocked,
      dry,
      stone,
      submerged,
      ramps,
      bank,
      velocity,
    }
  } finally {
    for (const root of [scene, surface]) {
      for (const mesh of root.children) {
        mesh.material.dispose()
        mesh.geometry.dispose()
      }
    }
    target.dispose()
    source.target.dispose()
    await gpu.dispose()
  }
}
