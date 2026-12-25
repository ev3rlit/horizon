// Sample a cumulative coverage table directly in the same RGBA16F format
// as the main bloom target. Coordinates start at the upper left.
import * as T from 'three/webgpu'
import { diagnostics } from '../../../src/three/diagnostics.ts'
export async function probe(forceWebGL) {
  const canvas = document.querySelector('canvas')
  const renderer = new T.WebGPURenderer({
    canvas,
    forceWebGL,
    antialias: true,
    reversedDepthBuffer: true,
  })
  await renderer.init()
  const device = diagnostics(renderer, forceWebGL)
  // One rectangle per pixel. Cell (i, j) covers 0 <= x < u and
  // 0 <= y < v in that pixel. Vary u and v in steps of 1/64.
  const n = 64
  renderer.setSize(n, n, false)
  renderer.setClearColor(0x000000, 1)
  const camera = new T.OrthographicCamera(0, n, n, 0, 0.1, 2)
  camera.position.z = 1
  const scene = new T.Scene()
  const pos = []
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const u = i + (i + 0.5) / n,
        v = n - j - (j + 0.5) / n
      const a = [i, n - j, 0],
        b = [i, v, 0],
        c = [u, v, 0],
        d = [u, n - j, 0]
      pos.push(...a, ...b, ...c, ...a, ...c, ...d)
    }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(pos, 3))
  const m = new T.MeshBasicNodeMaterial({
    color: 0xffffff,
    side: T.DoubleSide,
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
  })
  scene.add(new T.Mesh(g, m))
  const rows = []
  for (const samples of [0, 4]) {
    const target = new T.RenderTarget(n, n, { type: T.HalfFloatType, samples })
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    renderer.setRenderTarget(null)
    const data = await renderer.readRenderTargetPixelsAsync(target, 0, 0, n, n)
    const values = []
    for (let i = 0; i < data.length; i += 4)
      values.push(data.BYTES_PER_ELEMENT === 2 ? T.DataUtils.fromHalfFloat(data[i]) : data[i])
    const weight = Math.max(1, samples)
    const at = (i, j) =>
      i < 0 || j < 0
        ? 0
        : Math.round(weight * values[(device.api === 'WebGL 2' ? n - 1 - j : j) * n + i])
    // A mixed first difference recovers the occupancy histogram.
    // Some drivers snap positions before applying the edge test.
    const hits = []
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = at(i, j) - at(i - 1, j) - at(i, j - 1) + at(i - 1, j - 1)
        if (k) hits.push({ x: i / n, y: j / n, k })
      }
    rows.push({
      samples,
      total: at(n - 1, n - 1),
      hits,
      type: data.constructor.name,
      length: data.length,
    })
    target.dispose()
  }
  g.dispose()
  m.dispose()
  await renderer.dispose()
  // Report relative to the measured one-sample centre to cancel
  // the common subpixel rounding bias of the rectangle rasterizer.
  const center = rows[0].hits[0]
  return {
    device,
    n,
    rows,
    calibrated: rows[1].hits.map(({ x, y, k }) => ({ x: x - center.x + 0.5, y: y - center.y + 0.5, k })),
  }
}
