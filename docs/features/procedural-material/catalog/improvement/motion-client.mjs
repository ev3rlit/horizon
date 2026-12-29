// Appended to the exact timing scene. The reference changes only the projection
// and resolves sixteen pixels onto each corresponding central source pixel.
import { cameraValues, projectPoint } from './packages/rendering/src/scene/camera'
const probePlane = 'paper.probes'
let supersampling = 1
const probeFeature = feature(
  'paper.quadrature',
  { category: 'test', description: 'Linear luminance before the tone curve.' },
  texture(probePlane, {
    format: 'rgba32float',
    size: extent.fixed(480, 270),
    lifetime: lifetime.frame(),
  }),
  pass.image('paper.read', {
    effect: true,
    reads: [read('scene.resolved', { as: 'radiance' })],
    writes: [write(probePlane, { as: 'linear' })],
    uniforms: { factor: f32(input('study.supersampling')) },
    program: `fn kernel(id: vec3u) -> Out {
      let xy=vec2i(id.xy);
      var total=vec3f(0.);
      if (u.factor > 1.) {
        for (var j=0;j<4;j++) {
          for (var i=0;i<4;i++) {
            total += textureLoad(radiance,xy*4+vec2i(i,j),0).rgb;
          }
        }
        total *= 0.0625;
      }else{
        total=textureLoad(radiance,xy+vec2i(720,405),0).rgb;
      }
      return Out(vec4f(dot(total, vec3f(.2126,.7152,.0722)),total));
    }`,
  }),
)

const anchors = []
for (const side of [-1, 1])
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 5; j++) anchors.push([side * (0.029 + i * 0.046), 0.042 * (j - 2), 0])
const measure = (values, plane) => {
  const { width, height, data, channels } = plane
  if (width !== 480 || height !== 270 || channels !== 4) throw Error('unexpected probe dimensions')
  return anchors.map((point) => {
    const { uv, w } = projectPoint(values, point)
    const x = uv[0] * size[0] - 720 - 0.5,
      y = uv[1] * size[1] - 405 - 0.5
    if (w <= 0 || x < 0 || x >= width - 1 || y < 0 || y >= height - 1) return null
    const i = Math.floor(x),
      j = Math.floor(y),
      u = x - i,
      v = y - j
    const read = (a, b) => data[((j + b) * width + i + a) * 4]
    const q =
      ((1 - v) * ((1 - u) * read(0, 0) + u * read(1, 0)) + v * ((1 - u) * read(0, 1) + u * read(1, 1))) *
      values.exposure
    if (!Number.isFinite(q)) throw Error('non-finite probe')
    return Math.round(q * 1e7)
  })
}
globalThis.motion = async ({ backend, work, short }) => {
  const canvas = document.createElement('canvas')
  document.body.replaceChildren(canvas)
  const options = { canvas, timing: false }
  const device = await (backend === 'webgpu' ? createWebGPUDevice(options) : createWebGL2Device(options))
  let renderer
  try {
    const { modules, setup, change } = panels(backend, work, device)
    renderer = createRenderer({
      device,
      modules: [...modules, { id: 'measure', inputs: { 'study.supersampling': () => supersampling } }],
    })
    const view = await renderer.view({ ...setup, id: 'motion', size, retain: true, jitter: false })
    const renderAt = (time) => view.render({ time, delta: 1 / 60 })
    supersampling = 1
    for (let i = 0; i < 16; i++) renderAt(i / 60)
    const frames = []
    for (let j = 0; j < 240; j += short ? 41 : 1) {
      await change(view, 120 + j)
      const eye = camera(Math.sin((Math.PI * j) / 239))
      const settings = {
        render: size,
        output: size,
        frame: j,
        time: (j + 240) / 60,
        delta: 1 / 60,
        jitter: false,
        previous: null,
      }
      const standard = cameraValues(eye, settings).values
      // The two patches are disjoint, opaque and coplanar. All points have
      // a margin to the seam. Off-viewport samples are explicitly null.
      supersampling = 1
      renderAt(settings.time)
      const native = measure(standard, await view.capture(probePlane))
      const high = { ...eye, fov: 2 * Math.atan(Math.tan(eye.fov / 2) / 4) }
      const fine = cameraValues(high, settings).values
      for (const point of anchors) {
        const coarse = projectPoint(standard, point).uv
        const crop = projectPoint(fine, point).uv
        if (crop.some((n, k) => Math.abs(n - 0.5 - 4 * (coarse[k] - 0.5)) > 1e-6))
          throw Error('unaligned crop')
      }
      supersampling = 4
      await view.update({ camera: high })
      renderAt(settings.time)
      const reference = measure(standard, await view.capture(probePlane))
      frames.push({ j, native, reference })
    }
    return {
      backend,
      work,
      anchors,
      frames,
      scale: 1e7,
      viewport: size,
      readback: [480, 270],
      grid: [4, 4],
    }
  } finally {
    renderer?.dispose()
    device.dispose()
  }
}
