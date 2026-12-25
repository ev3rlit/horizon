import * as T from 'three/webgpu'
import { readCrags } from '../../../src/three/crags'
import { diagnostics, submissionDone } from '../../../src/three/diagnostics'
import { rockLayer } from '../../../src/three/contact'
import { microGeometry, microRocks, microMaterial, MicroMesh } from '../../../src/three/virtual/micro'
import { microLevels, type MicroLevel, type RockSurface } from '../../../src/three/virtual/micro-mesh'
import type { Stone } from '../../../src/three/virtual/runtime'

type Crags = ReturnType<typeof readCrags>
// Exercise the real worker and the LRU, including one stale response after
// the camera jumps, fallback while compiling and world-origin relocation.
async function travel(library: Crags) {
  const mat = new T.MeshBasicMaterial()
  const options = { rocks: 2, triangles: 185000, pixelError: 1.35, amplitude: 0.009 }
  const run = microRocks(library, options, mat, () => {})
  const eye = new T.Vector3(0, 0, 1.8),
    origin = new T.Vector3()
  const front = new T.Frustum(),
    outside = new T.Frustum()
  outside.planes[0].constant = -9
  const stones: Stone[] = Array.from({ length: 8 }, (_, i) => ({
    input: { id: 'bank/' + i, scale: [1, 1, 1], center: [0, 0, 0], yaw: 0, tilt: 0 },
    source: 'bank',
    variant: i,
    diameter: 1,
    radius: 0.8,
    matrix: new T.Matrix4(),
    center: new T.Vector3(),
  }))
  const path: Array<{ label: string } & typeof run.stats> = []
  const record = (label: string) => {
    const s = run.stats
    if (
      s.triangles > options.triangles ||
      s.cached > options.rocks + 1 ||
      s.rocks !== run.group.children.length
    )
      throw Error('Micro budget exceeded')
    path.push({ label, ...s })
    return s
  }
  try {
    run.update([stones[7]], eye, origin, 384, front)
    const cold = record('cold')
    run.update(stones.slice(0, 2), eye, origin, 384, front)
    await run.idle()
    run.update(stones.slice(0, 2), eye, origin, 384, front)
    const warm = record('warm')
    if (!run.membersChanged || !run.shadowDirty || !run.has(stones[0].input) || run.has(stones[7].input))
      throw Error('Late micro result')
    const stages = []
    for (const size of [26, 55, 100, 200, 100, 55, 26]) {
      run.update([stones[0]], eye, origin, size, front)
      const step = record('travel')
      stages.push(step.levels.indexOf(1) + 1)
    }
    let stable = 0
    run.update([stones[0]], eye, origin, 132, front)
    // Reach the shared surface before oscillating around its boundary.
    run.update([stones[0]], eye, origin, 150, front)
    for (let i = 0; i < 120; i++) {
      run.update([stones[0]], eye, origin, 150 * (i % 2 ? 0.97 : 1.03), front)
      if (!run.shadowDirty && !run.membersChanged && run.stats.levels[1] === 1) stable++
    }
    origin.set(4096, 0, 8192)
    run.update([stones[0]], eye, origin, 150, outside, front)
    const mirror = record('reflection')
    const shifted = run.group.children[0].matrix.elements.slice(12, 15)
    run.update([stones[0]], eye, origin, 150, outside)
    const culled = record('hidden')
    for (let i = 1; i < stones.length; i++) {
      run.update(stones.slice(i, i + 2), eye, origin, 512, front)
      await run.idle()
      run.update(stones.slice(i, i + 2), eye, origin, 512, front)
      record('evict')
    }
    const final = run.stats
    run.update([stones[0]], eye, origin, 512, front)
    const canceled = run.idle()
    run.dispose()
    await canceled
    return { path, cold, warm, stages, stable, shifted, mirror, culled, final, disposed: run.stats }
  } finally {
    run.dispose()
    mat.dispose()
  }
}

function coverage(level: MicroLevel, camera: T.Camera, w: number, h: number) {
  camera.updateMatrixWorld()
  const p = new T.Vector3()
  const xy = new Float64Array((level.target.length / 3) * 2)
  for (let j = 0; j < level.target.length / 3; j++) {
    p.fromArray(level.target, 3 * j).project(camera)
    xy[j * 2] = (p.x * w) / 2
    xy[j * 2 + 1] = (p.y * h) / 2
  }
  const idx = level.index
  let front = 0,
    subpixel = 0
  for (let i = 0; i < idx.length; i += 3) {
    const a = 2 * idx[i],
      b = 2 * idx[i + 1],
      c = 2 * idx[i + 2]
    const area =
      ((xy[b] - xy[a]) * (xy[c + 1] - xy[a + 1]) - (xy[c] - xy[a]) * (xy[b + 1] - xy[a + 1])) * 0.5
    if (area > 0) {
      front++
      if (area < 1) subpixel++
    }
  }
  return { triangles: idx.length / 3, front, subpixel }
}

export async function verifyMicro(canvas: HTMLCanvasElement, forceWebGL: boolean) {
  const library = readCrags(
    await (await fetch('/examples/studio/assets/alpine/crags.bin')).arrayBuffer(),
  )
  const movement = await travel(library)
  const variant = 2,
    g = library.shapes[library.variants * 3 + variant]
  const source: RockSurface = {
    position: g.attributes.position.array as Float32Array,
    normal: g.attributes.normal.array as Float32Array,
    uv: g.attributes.uv.array as Float32Array,
    index: g.index!.array as Uint16Array,
  }
  const coarse = microLevels(source, variant, 0)
  const levels = microLevels(source, variant, 0.009)
  const gpu = new T.WebGPURenderer({ canvas, forceWebGL, antialias: true, reversedDepthBuffer: true })
  await gpu.init()
  const w = 768,
    h = 512,
    extent = 0.69
  gpu.setSize(w, h, false)
  gpu.shadowMap.enabled = true
  gpu.shadowMap.type = T.PCFShadowMap
  const device = diagnostics(gpu, forceWebGL)
  const scene = new T.Scene()
  scene.background = new T.Color(0)
  const camera = new T.OrthographicCamera((-extent * w) / h, (extent * w) / h, extent, -extent, 0.05, 12)
  camera.position.set(1.23, 0.87, 2.11)
  camera.lookAt(0, 0, 0)
  const size = coverage(levels[2], camera, w, h)
  const light = new T.DirectionalLight(0xffffff, Math.PI)
  light.castShadow = true
  light.position.set(0.94, 2.4, 1.05)
  light.shadow.camera.layers.set(rockLayer)
  Object.assign(light.shadow.camera, { left: -1, right: 1, top: 1, bottom: -1, near: 0.1, far: 7 })
  light.shadow.camera.updateProjectionMatrix()
  light.shadow.mapSize.set(2048, 2048)
  const plane = new T.Mesh(
    new T.PlaneGeometry(8, 8),
    new T.MeshStandardNodeMaterial({ color: 0xffffff }),
  )
  plane.rotation.x = -Math.PI / 2
  plane.position.y = -0.54
  plane.receiveShadow = true
  const normal = microMaterial(new T.MeshNormalNodeMaterial())
  const white = microMaterial(new T.MeshBasicNodeMaterial({ color: 0xffffff }))
  const photos: Record<string, string> = {}
  const times: Array<[string, MicroLevel, number]> = [
    ['flat', coarse[2], 1],
    ['raised', levels[2], 1],
    ['previous', levels[1], 1],
    ['next', levels[2], 0],
  ]
  async function snapshot(name: string) {
    await new Promise(requestAnimationFrame)
    gpu.render(scene, camera)
    photos[name] = canvas.toDataURL().split(',')[1]
    await submissionDone(gpu)
  }
  try {
    for (const [name, level, weight] of times) {
      const geometry = microGeometry(level)
      const mesh = new MicroMesh(geometry, white)
      mesh.userData.microWeight = weight
      mesh.castShadow = true
      scene.add(mesh)
      camera.position.set(1.23, 0.87, 2.11)
      camera.lookAt(0, 0, 0)
      await snapshot(name + '-mask')
      mesh.material = normal
      await snapshot(name + '-normal')
      // Only the plane is visible to this camera. Any difference here
      // must come from the shadow map, not from the rock's own color.
      mesh.layers.set(rockLayer)
      scene.add(plane, light, light.target)
      camera.position.set(-0.2, 2.2, -0.19)
      camera.lookAt(-0.2, -0.54, -0.2)
      light.shadow.needsUpdate = true
      await snapshot(name + '-shadow')
      scene.remove(plane, light, light.target, mesh)
      mesh.dispose()
      geometry.dispose()
    }
    return { movement, device, size, photos }
  } finally {
    normal.dispose()
    white.dispose()
    plane.geometry.dispose()
    plane.material.dispose()
    light.dispose()
    for (const shape of library.shapes) shape.dispose()
    gpu.dispose()
  }
}
