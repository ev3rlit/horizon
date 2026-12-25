import * as T from 'three/webgpu'
import { float, texture, vec4 } from 'three/tsl'
import { CameraHistory, SurfaceMaterial, surfaceTarget } from '../../../src/three/surface-buffer.ts'
import { depthReduction } from '../../../src/three/depth-pyramid.ts'
import { present, renderTo } from '../../../src/three/render-state.ts'
import { debugPipeline, supportedView } from '../../../src/three/debug-pipeline.ts'

export async function surfaceProbe(forceWebGL, reversedDepthBuffer) {
  const canvas = document.createElement('canvas')
  const gpu = new T.WebGPURenderer({ canvas, forceWebGL, reversedDepthBuffer })
  await gpu.init()
  gpu.setSize(33, 33, false)
  gpu.toneMapping = T.ACESFilmicToneMapping
  const camera = new T.PerspectiveCamera(90, 1, 0.2, 20)
  const origin = new T.Vector3()
  const scene = new T.Scene()
  const material = new SurfaceMaterial('stone', float(0.375), 2)
  material.fragmentNode = vec4(4, 0.5, 0.125, 1)
  const mesh = new T.Mesh(new T.PlaneGeometry(6, 6), material)
  mesh.position.z = -4
  scene.add(mesh)
  const history = new CameraHistory()
  const target = surfaceTarget(history)
  target.setSize(33, 33)
  const step = depthReduction(target.depthTexture, gpu.reversedDepthBuffer, 1)
  const resolve = new T.RenderPipeline(gpu, texture(target.texture))
  let draws = 0
  mesh.onBeforeRender = () => draws++
  function draw(t) {
    history.begin(t, origin, 33, 33)
    renderTo(gpu, target, () => gpu.render(scene, camera))
    history.commit(t, camera, origin, 33, 33)
  }
  async function pixel(attachment) {
    const data = await gpu.readRenderTargetPixelsAsync(target, 16, 16, 1, 1, attachment)
    return Array.from(data, (x) => (data.BYTES_PER_ELEMENT === 2 ? T.DataUtils.fromHalfFloat(x) : x))
  }
  try {
    gpu.render(scene, camera)
    const direct = canvas.toDataURL()
    draws = 0
    draw(0)
    const hdr = await pixel(0)
    const surface = await pixel(1)
    const initial = await pixel(2)
    step.draw(gpu)
    const depth = (await gpu.readRenderTargetPixelsAsync(step.target, 8, 8, 1, 1))[0]
    const clear = (await gpu.readRenderTargetPixelsAsync(step.target, 16, 16, 1, 1))[0]
    present(gpu, resolve)
    const sameOutput = canvas.toDataURL() === direct
    const geometryDraws = draws
    // Exercise the fallback on a real device while reporting just one
    // normalized attachment. A depth view must still distinguish sky and rock.
    const limited = { maxAttachments: 1, maxAttachmentBytes: 4, floatTarget: false }
    const inspect = debugPipeline(
      gpu,
      camera,
      origin,
      {
        name: 'visibility',
        writes: ['visible'],
        run() {},
      },
      () => gpu.render(scene, camera),
      limited,
    )
    const { view, level } = supportedView('normal', 3, limited)
    let fallback
    try {
      const { passes } = inspect.draw({ t: 0 }, view, level)
      const copy = new OffscreenCanvas(33, 33).getContext('2d')
      copy.drawImage(canvas, 0, 0)
      fallback = {
        passes,
        plane: copy.getImageData(16, 16, 1, 1).data[0],
        sky: copy.getImageData(0, 0, 1, 1).data[0],
      }
    } finally {
      inspect.dispose()
    }
    camera.position.set(0.25, -0.125, 0)
    draw(1 / 24)
    const moved = await pixel(2)
    origin.set(8192, 0, 0)
    camera.position.sub(origin)
    mesh.position.sub(origin)
    draw(2 / 24)
    const rebased = await pixel(2)
    camera.position.x += 0.375
    draw(4)
    const cut = await pixel(2)
    return {
      reversed: gpu.reversedDepthBuffer,
      hdr,
      surface,
      initial,
      moved,
      rebased,
      cut,
      depth,
      clear,
      geometryDraws,
      sameOutput,
      fallback,
    }
  } finally {
    resolve.dispose()
    step.dispose()
    target.dispose()
    material.dispose()
    mesh.geometry.dispose()
    await gpu.dispose()
  }
}
