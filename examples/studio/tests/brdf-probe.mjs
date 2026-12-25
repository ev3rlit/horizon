import * as T from 'three/webgpu'
import {
  float,
  ivec2,
  normalWorld,
  positionWorld,
  normalize,
  screenCoordinate,
  textureLoad,
  vec3,
  vec4,
} from 'three/tsl'
import { physicalSurface } from '../../../src/three/brdf.ts'
import { renderTo } from '../../../src/three/render-state.ts'

// Evaluate the same shader used on the stones over a grid of known light
// directions. Read back linear values before any display transform.
export async function probeBRDF(forceWebGL, width, height, directions, inputs) {
  const canvas = document.createElement('canvas')
  const gpu = new T.WebGPURenderer({ canvas, forceWebGL })
  await gpu.init()
  gpu.setSize(width, height, false)
  const target = new T.RenderTarget(width, height, { type: T.FloatType, depthBuffer: false })
  const maps = [directions, inputs].map((bytes) => {
    const map = new T.DataTexture(new Float32Array(bytes), width, height, T.RGBAFormat, T.FloatType)
    map.needsUpdate = true
    return map
  })
  const [l, data] = maps.map((t) => textureLoad(t, ivec2(screenCoordinate)))
  const eye = vec3(data.x.pow2().oneMinus().max(0).sqrt(), 0, data.x)
  const brdf = physicalSurface({
    normal: vec3(0, 0, 1),
    baseColor: vec3(l.w),
    roughness: data.y,
    metallic: data.z,
    dielectricF0: data.w,
  })
  const material = new T.NodeMaterial()
  material.depthTest = material.depthWrite = false
  material.fragmentNode = vec4(brdf.direct(eye, l.xyz).x, brdf.alpha2, brdf.f0.x, brdf.diffuse.x)
  const quad = new T.QuadMesh(material)
  const geometry = new T.SphereGeometry(0.88, 96, 48)
  const scene = new T.Scene()
  async function read() {
    renderTo(gpu, target, () => quad.render(gpu))
    const buffer = await gpu.readRenderTargetPixelsAsync(target, 0, 0, width, height)
    // DataTexture row zero is at the bottom in GL, while screenCoordinate
    // starts at the top. Read each row back in screen order.
    if (gpu.coordinateSystem === T.WebGPUCoordinateSystem) return buffer
    const flipped = new Float32Array(buffer.length)
    for (let i = 0; i < height; i++)
      flipped.set(buffer.subarray(4 * width * i, 4 * width * (i + 1)), 4 * width * (height - i - 1))
    return flipped
  }
  try {
    const values = await read()
    // Move an orthographic camera across one period of a stationary
    // corrugated surface. Both lobes see the same normals on every draw.
    const angle = positionWorld.x.mul(2.45)
    const normal = normalize(vec3(angle.sin().mul(0.093), angle.cos().mul(0.025), 1))
    const shade = (filter) =>
      physicalSurface(
        {
          normal,
          baseColor: vec3(0),
          metallic: float(0),
          dielectricF0: float(0.04),
          roughness: float(0.2),
        },
        filter,
      ).direct(vec3(0, 0, 1), vec3(0, 0, 1)).x
    const test = new T.NodeMaterial()
    test.depthTest = test.depthWrite = false
    test.fragmentNode = vec4(shade(false), shade(true), 0, 1)
    const moving = new T.OrthographicCamera(0, width, height, 0, 0.1, 10)
    moving.position.z = 1
    const panel = new T.Mesh(new T.PlaneGeometry(width + 10, height + 2), test)
    panel.position.set(width / 2, height / 2, 0)
    const sequence = new Float32Array(width * 4 * 16)
    scene.add(panel)
    try {
      for (let frame = 0; frame < 16; frame++) {
        moving.position.x = (frame * 2 * Math.PI) / (16 * 2.45)
        renderTo(gpu, target, () => gpu.render(scene, moving))
        const strip = await gpu.readRenderTargetPixelsAsync(target, 0, Math.floor(height / 2), width, 1)
        sequence.set(strip, frame * width * 4)
      }
    } finally {
      scene.remove(panel)
      panel.geometry.dispose()
      test.dispose()
    }

    // Two rows of equal-size spheres, dielectric and metal, under one light.
    gpu.setSize(800, 320, false)
    gpu.toneMapping = T.ACESFilmicToneMapping
    gpu.setClearColor(0x26282c, 1)
    const camera = new T.OrthographicCamera(-5, 5, 2, -2, 0.1, 20)
    camera.position.z = 9
    for (const metallic of [0, 1]) {
      for (const [i, roughness] of [0.12, 0.3, 0.5, 0.72, 1].entries()) {
        const sphere = physicalSurface({
          normal: normalWorld,
          baseColor: vec3(0.61, 0.33, 0.135),
          roughness: float(roughness),
          metallic: float(metallic),
          dielectricF0: float(0.04),
        })
        const eye = vec3(0, 0, 1)
        const direct = sphere.direct(eye, normalize(vec3(-0.52, 0.77, 1)))
        const material = new T.MeshBasicNodeMaterial()
        material.fragmentNode = vec4(
          direct.mul(3.3).add(sphere.diffuse.mul(0.08)).add(sphere.f0.mul(0.055)),
          1,
        )
        const mesh = new T.Mesh(geometry, material)
        mesh.position.set((i - 2) * 2, 1 - 2 * metallic, 0)
        scene.add(mesh)
      }
    }
    gpu.render(scene, camera)
    const encode = (data) => {
      let text = ''
      const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      for (let i = 0; i < bytes.length; i += 16384)
        text += String.fromCharCode(...bytes.subarray(i, i + 16384))
      return btoa(text)
    }
    return {
      values: encode(values),
      sequence: encode(sequence),
      chart: canvas.toDataURL().split(',')[1],
      webgpu: gpu.coordinateSystem === T.WebGPUCoordinateSystem,
    }
  } finally {
    for (const mesh of scene.children) mesh.material.dispose()
    geometry.dispose()
    material.dispose()
    target.dispose()
    for (const t of maps) t.dispose()
    await gpu.dispose()
  }
}
