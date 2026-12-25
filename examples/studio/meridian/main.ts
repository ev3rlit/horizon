import { receiverSamples, receiverFootprints, atlasSide } from './bounce'
import { foldAngle, folds } from './support'
import { tourPose, tourSeconds } from './tour'
import { createDeformationMap, deformationWGSL } from '../../../packages/terrain-deformation/src/webgpu'
import { walkingSurface, submitGround } from './ground'
import { windField, windMesh } from './windrows'
import { visibilitySpans, submitView, submitCasters } from './visibility'
import { reflectionAtlas, reflectionBytes, probeOrigins, orientProbe } from './reflections'
import { updateWindows, shadowCount, shadowSize } from './shadow'
import { weather } from './weather'
import { groundScans } from './sand'
import { bend, truckYaw } from './tyre'
import { profiler } from './profile'
import { stencil, stencilBytes } from './stencil'
import code from './light.wgsl?raw'
import {
  geometry,
  views,
  floorAt,
  allowed,
  stations,
  gates,
  receiverTilt,
  pivotHeight,
  westHub,
  westAzimuth,
} from './world'
import { Soundscape, listeningPoint } from './audio'
const canvas = document.querySelector('canvas')!,
  hint = document.querySelector('aside')!
const params = new URLSearchParams(location.search)
const show = (message: string) => {
  hint.innerText = message
  hint.style.opacity = '1'
}
function fail(e: unknown) {
  show(String(e))
  console.error(e)
}
async function run() {
  const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!adapter) throw Error('WebGPU를 지원하는 브라우저에서 localhost 또는 HTTPS로 열어 주세요.')
  const device = await adapter.requestDevice({
    requiredFeatures:
      params.has('qa') && adapter.features.has('timestamp-query') ? ['timestamp-query'] : [],
  })
  const meter = device.features.has('timestamp-query') ? profiler(device, shadowCount + 4) : undefined
  if (meter) Object.assign(window, { meridianSamples: meter.samples })
  device.onuncapturederror = (e) => fail(e.error.message)
  device.lost.then((info) => fail('GPU 연결 종료 · 페이지를 새로고침해 주세요. ' + info.message))
  const ctx = canvas.getContext('webgpu') as GPUCanvasContext,
    format = navigator.gpu.getPreferredCanvasFormat()
  ctx.configure({ device, format, alphaMode: 'opaque' })
  const surface = params.get('surface')
  const material = surface === 'snow' || surface === 'mud' ? surface : 'sand'
  let sound: Soundscape | undefined
  const ground = walkingSurface(material, (metal, tone) => sound?.step(metal, tone))
  const deformation = await createDeformationMap(device, ground.field, 1024)
  const mode = { sand: 0, snow: 1, mud: 2 }[material]
  const module = device.createShaderModule({
    code: code + deformationWGSL(0, 29) + '\nconst groundMode = ' + mode + 'u;',
  })
  for (const msg of (await module.getCompilationInfo()).messages)
    if (msg.type === 'error') throw Error(msg.lineNum + ' ' + msg.message)
  const previous = 24 + 80 * 4
  const film = previous + 16
  const light = film + 8
  const origins = light + 8 + shadowCount * 4
  const gait = origins + 4 * probeOrigins.length
  const data = new Float32Array(gait + 12)
  data.set(
    [Math.cos(westAzimuth), Math.sin(westAzimuth), Math.cos(truckYaw), Math.sin(truckYaw)],
    gait + 4,
  )
  data.set(bend, gait + 8)
  probeOrigins.forEach((p, j) => data.set(p, origins + 4 * j))
  data[film + 4] = pivotHeight
  if (stations.length > 80) throw new Error('Receiver table overflow')
  stations.forEach(([x, z, k], j) => data.set([x, z, k, receiverTilt(x, z, k)], 24 + 4 * j))
  const uniform = device.createBuffer({
    size: data.byteLength,
    usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  })
  const { vertices, indices, batches, walkerBatch, tiles } = geometry()
  const spans = visibilitySpans(vertices, indices, batches, walkerBatch)
  const sources = [...stations, ...gates]
  const triangles = indices.length / 3
  function buffer(values: Float32Array<ArrayBuffer> | Uint32Array<ArrayBuffer>, usage: number) {
    const b = device.createBuffer({ size: values.byteLength, usage: usage | GPUBufferUsage.COPY_DST })
    device.queue.writeBuffer(b, 0, values)
    return b
  }
  const vb = buffer(vertices, GPUBufferUsage.VERTEX),
    ib = buffer(indices, GPUBufferUsage.INDEX)
  const wind = windField()
  const windVertices = buffer(windMesh.vertices, GPUBufferUsage.VERTEX)
  const windIndices = buffer(windMesh.indices, GPUBufferUsage.INDEX)
  const windPatches = buffer(wind.records, GPUBufferUsage.STORAGE)
  const windBinding = { binding: 27, resource: { buffer: windPatches } }
  const lowSurface = buffer(windMesh.coarse, GPUBufferUsage.STORAGE)
  const lowBinding = { binding: 28, resource: { buffer: lowSurface } }
  const field = device.createTexture({
    size: [512, 512],
    format: 'r8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })
  let seed = 697
  device.queue.writeTexture(
    { texture: field },
    Uint8Array.from({ length: 512 * 512 }, () => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      return seed >>> 24
    }),
    { bytesPerRow: 512 },
    [512, 512],
  )
  const maps = device.createTexture({
    size: [shadowSize, shadowSize, shadowCount],
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  })
  const layers = Array.from({ length: shadowCount }, (_, baseArrayLayer) =>
    maps.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1 }),
  )
  const buffers: GPUVertexBufferLayout[] = [
    {
      arrayStride: 28,
      attributes: [
        { shaderLocation: 0, format: 'float32x3', offset: 0 },
        { shaderLocation: 1, format: 'float32x3', offset: 12 },
        { shaderLocation: 2, format: 'float32', offset: 24 },
      ],
    },
  ]
  const depthStencil: GPUDepthStencilState = {
    format: 'depth32float',
    depthWriteEnabled: true,
    depthCompare: 'greater',
  }
  const radiance: GPUTextureFormat = 'rgba16float'
  function screen(entryPoint: string, target: GPUTextureFormat) {
    return device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'screen' },
      fragment: {
        module,
        entryPoint,
        targets:
          entryPoint === 'lens' ? [{ format: target }, { format: radiance }] : [{ format: target }],
      },
    })
  }
  const scenePipeline = (sky: boolean, count: number) =>
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: sky ? { module, entryPoint: 'screen' } : { module, entryPoint: 'world', buffers },
      multisample: { count },
      fragment: { module, entryPoint: sky ? 'sky' : 'surface', targets: [{ format: radiance }] },
      depthStencil: sky
        ? { ...depthStencil, depthWriteEnabled: false, depthCompare: 'greater-equal' }
        : depthStencil,
    })
  const pipelines = Promise.all([
    device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: { module, entryPoint: 'shadow', buffers },
      depthStencil: { ...depthStencil, depthCompare: 'less' },
    }),
    scenePipeline(false, 4),
    scenePipeline(true, 4),
    scenePipeline(false, 1),
    scenePipeline(true, 1),
    screen('gather', radiance),
    screen('lens', format),
  ])
  // Opening the system audio device for the first time can block the main
  // thread for >100 ms. Overlap that work with GPU compilation. No graph is
  // connected and no sound is generated until the visitor interacts.
  let context: AudioContext | undefined
  if (!params.has('reel') && !params.has('sweep')) {
    try {
      context = new AudioContext()
      void context.suspend().catch(() => {})
    } catch {
      // Some hosts allow construction only in the interaction handler.
    }
  }
  const [shadow, world, sky, probeWorld, probeSky, gather, lens] = await pipelines
  const atlas = reflectionAtlas(device)
  const diffuse = device.createBuffer({
    size: probeOrigins.length * 6 * 16,
    usage: GPUBufferUsage.STORAGE,
  })
  const integrate = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'integrate' },
  })
  const skyMask = device.createTexture({
    size: [atlasSide, atlasSide],
    format: 'rg8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  })
  device.queue.writeTexture(
    { texture: skyMask },
    receiverFootprints(stations),
    { bytesPerRow: 2 * atlasSide },
    [atlasSide, atlasSide],
  )
  const [scan, crust] = await groundScans(
    device,
    GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  )
  const entries: GPUBindGroupEntry[] = [
    { binding: 0, resource: { buffer: uniform } },
    { binding: 1, resource: field.createView() },
    {
      binding: 2,
      resource: device.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        addressModeU: 'repeat',
        addressModeV: 'repeat',
      }),
    },
    { binding: 3, resource: maps.createView() },
    {
      binding: 4,
      resource: device.createSampler({
        compare: 'less-equal',
        minFilter: 'linear',
        magFilter: 'linear',
      }),
    },
    {
      binding: 5,
      resource: stencil(device, GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST).createView(),
    },
    { binding: 6, resource: scan.createView() },
    {
      binding: 7,
      resource: device.createSampler({
        minFilter: 'linear',
        magFilter: 'linear',
        mipmapFilter: 'linear',
        maxAnisotropy: 8,
        addressModeU: 'repeat',
        addressModeV: 'repeat',
      }),
    },
    {
      binding: 8,
      resource: weather(device, GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST).createView(),
    },
  ]
  entries.push({ binding: 14, resource: atlas.texture }, { binding: 15, resource: { buffer: diffuse } })
  const samples = receiverSamples(vertices, indices, batches[0].first, batches[0].count)
  data[film + 2] = samples.base
  const reflectedSalt = device.createBuffer({ size: 8 * samples.size, usage: GPUBufferUsage.STORAGE })
  const samplePoints = buffer(samples.points, GPUBufferUsage.STORAGE)
  const hemisphere = buffer(samples.directions, GPUBufferUsage.STORAGE)
  const transferIndex = buffer(samples.remap, GPUBufferUsage.STORAGE)
  const emitters = buffer(samples.patches, GPUBufferUsage.STORAGE)
  const fieldSize = 64
  const groundField = device
    .createTexture({
      size: [fieldSize, fieldSize],
      format: radiance,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    })
    .createView()
  const transferBytes =
    reflectedSalt.size + samplePoints.size + hemisphere.size + transferIndex.size + emitters.size
  const groundTransfer = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'groundTransfer' },
  })
  const transferGroup = device.createBindGroup({
    layout: groundTransfer.getBindGroupLayout(0),
    entries: [
      entries[0],
      entries[3],
      { binding: 17, resource: { buffer: samplePoints } },
      { binding: 18, resource: { buffer: hemisphere } },
      { binding: 19, resource: { buffer: reflectedSalt } },
    ],
  })
  const shellTransfer = await device.createComputePipelineAsync({
    layout: 'auto',
    compute: { module, entryPoint: 'shellTransfer' },
  })
  const returnGroup = device.createBindGroup({
    layout: shellTransfer.getBindGroupLayout(0),
    entries: [
      entries[0],
      entries[3],
      { binding: 20, resource: { buffer: reflectedSalt } },
      { binding: 22, resource: { buffer: emitters } },
      { binding: 23, resource: groundField },
    ],
  })
  entries.push(
    { binding: 20, resource: { buffer: reflectedSalt } },
    { binding: 21, resource: { buffer: transferIndex } },
    { binding: 24, resource: groundField },
    { binding: 25, resource: crust.createView() },
    { binding: 26, resource: skyMask.createView() },
    windBinding,
    lowBinding,
    ...deformation.entries(29),
  )
  const integrateGroup = device.createBindGroup({
    layout: integrate.getBindGroupLayout(0),
    entries: [entries[2], entries[9], { binding: 16, resource: { buffer: diffuse } }],
  })
  const group = (pipe: GPURenderPipeline, n: number) =>
    device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries: entries.slice(0, n) })
  const sg = device.createBindGroup({
      layout: shadow.getBindGroupLayout(0),
      entries: [...entries.slice(0, 3), windBinding, lowBinding, ...deformation.entries(29)],
    }),
    wg = group(world, entries.length),
    kg = group(sky, 3)
  // Six independent buffers allow all sides of one probe to be recorded
  // together at startup. During exploration refresh only one side at a time.
  const faces = Array.from({ length: 6 }, () => {
    const params = device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
    })
    const local = [
      { binding: 0, resource: { buffer: params } },
      ...entries.slice(1, 9),
      { binding: 14, resource: atlas.fallback },
      ...entries.slice(10),
    ]
    return {
      data: new Float32Array(data.length),
      params,
      world: device.createBindGroup({ layout: probeWorld.getBindGroupLayout(0), entries: local }),
      sky: device.createBindGroup({
        layout: probeSky.getBindGroupLayout(0),
        entries: local.slice(0, 3),
      }),
    }
  })
  let completedFaces = 0
  const faceCount = 6 * probeOrigins.length
  let [x, h, z, yaw, pitch] = views[Number(params.get('view')) - 1] ?? views[0]
  const audit = params.has('qa')
  const allSpans = audit && params.has('allSpans')
  const sweep = audit && params.has('sweep')
  const reel = audit && params.has('reel')
  const fps = Math.max(0.2, Math.min(120, Number(params.get('fps')) || 24))
  let tourStart: number | undefined = params.has('tour') || reel ? 0 : undefined

  const timeline = audit ? Math.min(7200, Math.max(0, Number(params.get('seconds')) || 0)) : 0
  let requestedFrame = 16
  const originalCamera = audit && params.has('originalCamera')
  if (originalCamera) {
    x = 0
    h = 0
    z = 0
    yaw = 0
    pitch = 0.28
  }
  // Inspection points are available to the automated camera only.
  if (audit && params.has('detail')) {
    const points: Record<string, number[]> = {
      suit: [6.31, 0, 39.88, 0.686, -0.215],
      visor: [7.425, 0, 41.484, 0.836, -0.159],
      pack: [9.78, 0, 43.66, -2.34, -0.302],
      patch: [7.01, 0, 41.27, 0.799, -0.562],
      glove: [7.5, 0, 41.734, 0.991, -0.788],
      sole: [6.978, 0, 41.626, 1.129, -0.889],
      seal: [7.919, 0, 41.439, 0.35, -0.15],
      nose: [-4.99, 0, 36.511, 0.907, 0.005],
      lee: [8, 0, 37.2, 0.857, 0.004],
      track: [-13.03, 0, 16.66, 0.614, -0.162],
      rim: [-7, 34, 60, 0.729, 0.365],
      tyres: [1.05, 0, 37.97, 0.395, -0.073],
      glass: [10.45, 0, 39.53, 0.747, 0.027],
      rear: [17.53, 0, 49.98, -2.74, 0.079],
      drift: [32.17, 0, 65.93, 0.921, 0.049],
      deck: [101, 22, 86.7, -0.326, -0.302],
      seam: [34, 0, 73, 0.84, 0.39],
      bearing: [-389.5, 0, 516, -0.55, 0.876],
      west: [-402, 0, 767, 0.84, 0.749],
      tower: [8, 0, 52, 0.942, 0.53],
      skyline: [128, 0, -228, -0.516, 0.206],
      plain: [-177, 0, 121, -1.494, 0.225],
      crust: [-4.62, 0, 9.66, 0.017, -0.65],
      berm: [-6.8, 0, 35.5, 0.74, -0.665],
      arch: [-195, 0, -973, -2.701, 0.256],
      pier: [-161, 0, -1153, 2.268, 0.463],
      aft: [105.91, 22, 86.44, -2.46, 0.26],
      grate: [101.81, 22, 92, 0, -1.302],
      side: [126, 0, 51, -0.93, 0.33],
      underside: [101, 0, 89, 0.16, 1.036],
      steps: [101, 14.666666666666666, 71.55, -0.03, -0.136],
      shadow: [-39, 0, 47, 2.335, -0.59],
      dunes: [-90.35, 0, -43.07, -0.169, -0.269],
      shelf: [-95, 0, -120, -0.296, -0.039],
      scour: [-200.35, 0, 20.68, 0, -0.369],
      rise: [122, 56, 234, -0.313, -0.451],
      spit: [29.37, 0, 393.07, 0.077, -0.224],
      bank: [378.42, 0, 260.05, -0.553, -0.21],
      rail: [104.83, 22, 99.945, 0.235, -0.491],
    }
    const point = points[params.get('detail')!]
    if (Array.isArray(point)) [x, h, z, yaw, pitch] = point
  }
  const cpu: number[] = []
  const audioLevel = new Float32Array(512)
  let analyser: AnalyserNode | undefined
  if (audit) Object.assign(window, { meridianCpu: cpu })
  const keys = new Set<string>()
  let touch: number | undefined,
    tx = 0,
    ty = 0,
    forward = 0,
    strafe = 0
  let drag = false,
    help = false,
    fly = false
  const hide = () => (hint.style.opacity = '0')
  const controls = navigator.maxTouchPoints
    ? '왼쪽 드래그 이동　 오른쪽 드래그 시점'
    : 'WASD 이동　 Shift 가속　 드래그 시점　 클릭 소리　 C 자동 관람　 H 도움말'
  show(controls)
  setTimeout(() => {
    if (!help) hide()
  }, 6500)
  if (params.has('clean')) {
    hint.style.transition = 'none'
    hide()
  }
  function activate() {
    if (!sound) {
      try {
        sound = new Soundscape(context)
      } catch {
        // Audio device failure must not disable travel or camera control.
        hide()
        return
      }
    }
    if (audit && !analyser) {
      analyser = sound.ctx.createAnalyser()
      analyser.fftSize = 512
      sound.master.connect(analyser)
    }
    if (sound.ctx instanceof AudioContext) void sound.ctx.resume()
    if (!help) hide()
  }
  canvas.onpointerdown = (e) => {
    activate()
    tourStart = undefined
    canvas.setPointerCapture(e.pointerId)
    if (e.pointerType === 'touch' && e.clientX < innerWidth * 0.41) {
      touch = e.pointerId
      tx = e.clientX
      ty = e.clientY
    } else drag = true
  }
  canvas.onlostpointercapture = (e) => {
    if (e.pointerId === touch) {
      touch = undefined
      forward = strafe = 0
    } else drag = false
  }
  canvas.onpointermove = (e) => {
    if (e.pointerId === touch) {
      forward = Math.max(-1, Math.min(1, (ty - e.clientY) / 48))
      strafe = Math.max(-1, Math.min(1, (e.clientX - tx) / 48))
      return
    }
    if (drag || document.pointerLockElement) {
      if (e.movementX || e.movementY) tourStart = undefined
      yaw += e.movementX * 0.003
      pitch -= e.movementY * 0.003
    }
  }
  canvas.ondblclick = () => {
    void canvas.requestPointerLock?.()?.catch(() => {})
  }
  onkeydown = (e) => {
    if ((sweep || reel) && e.code === 'Period') {
      requestedFrame++
      return
    }
    keys.add(e.code)
    if (e.repeat) return
    activate()
    if (e.code === 'KeyC') {
      // Start timing at the first rendered pose after audio activation.
      tourStart = tourStart === undefined ? -1 : undefined
      if (tourStart !== undefined) {
        keys.clear()
        forward = strafe = 0
      }
      return
    }
    if (/^(Digit|Arrow|Key[WASDFQE]|Escape)/.test(e.code)) tourStart = undefined
    if (e.code === 'KeyH') {
      help = !help
      if (help)
        show(
          controls +
            '\n더블클릭 시점 고정　 Esc 해제　 방향키 회전\n1–9 관측 지점　 F 비행　 Q / E 하강 · 상승　 M 소리\n7 계단 입구　 2 전망대　 5 가스 행성　 9 남측 고리',
        )
      else hide()
    }
    if (e.code === 'KeyM' && sound) sound.master.gain.value = sound.master.gain.value ? 0 : 0.48
    if (e.code === 'KeyF') {
      const landing = floorAt(x, z, h)
      if (fly && !allowed(x, z, landing)) {
        show('착지할 수 없는 위치입니다. 평지로 이동해 주세요.')
        return
      }
      fly = !fly
      if (!fly) h = landing
    }
    if (e.code.startsWith('Digit') && views[+e.key - 1]) {
      ;[x, h, z, yaw, pitch] = views[+e.key - 1]
      fly = false
      walk = 0
      cadence = 0
      pace = 0
      smoothHeight = h
      if (innerWidth < innerHeight && e.key === '1') yaw = 0.212
    }
  }
  onkeyup = (e) => keys.delete(e.code)
  onblur = () => {
    keys.clear()
    drag = false
    forward = strafe = 0
  }
  const key = (k: string) => Number(keys.has(k))
  const clampFilter = device.createSampler({ magFilter: 'linear', minFilter: 'linear' })
  let hdr: GPUTexture, glare: GPUTexture, hdrView: GPUTextureView, glareView: GPUTextureView
  let gatherGroup: GPUBindGroup, lensGroups: GPUBindGroup[]
  let history: GPUTexture[] = []
  let historyViews: GPUTextureView[] = []
  let sampleIndex = 0
  const temporal = !(audit && params.has('noTemporal'))
  // A centred sequence of subpixel offsets (Halton bases 2 and 3).
  const sequence = [
    [0.5, 1 / 3],
    [0.25, 2 / 3],
    [0.75, 1 / 9],
    [0.125, 4 / 9],
    [0.625, 7 / 9],
    [0.375, 2 / 9],
    [0.875, 5 / 9],
    [0.0625, 8 / 9],
  ]

  let color: GPUTexture,
    colorView: GPUTextureView,
    depth: GPUTexture,
    depthView: GPUTextureView,
    last = performance.now(),
    walk = 0,
    cadence = 0,
    pace = 0,
    foot = 0,
    frames = 0
  let smoothHeight = h
  if (innerWidth < innerHeight && !params.has('view')) yaw = 0.212
  const start = last
  function frame(now: number) {
    if ((sweep || reel) && frames >= requestedFrame) {
      requestAnimationFrame(frame)
      return
    }
    if (sweep) yaw = views[0][3] + (frames - 15) * 0.000255
    const before = audit ? performance.now() : 0
    const dt = Math.max(0, Math.min(0.08, (now - last) / 1000)),
      t = sweep
        ? 1.2
        : timeline + (reel ? Math.max(0, frames - 15) / fps : Math.max(0, now - start) * 0.001)
    ground.advanceTo(t)
    if (tourStart === -1) tourStart = t
    if (tourStart !== undefined) {
      const elapsed = t - tourStart
      ;[x, h, z, yaw, pitch] = tourPose(elapsed)
      fly = false
      smoothHeight = h
      walk = 0
      if (elapsed >= tourSeconds) tourStart = undefined
    }
    last = now
    const scale = Math.min(devicePixelRatio, Math.sqrt(3200000 / (innerWidth * innerHeight)))
    const w = Math.max(1, Math.round(innerWidth * scale)),
      height = Math.max(1, Math.round(innerHeight * scale))
    if (!depth || canvas.width !== w || canvas.height !== height) {
      canvas.width = w
      canvas.height = height
      depth?.destroy()
      color?.destroy()
      hdr?.destroy()
      glare?.destroy()
      const make = (width: number, height: number) =>
        device.createTexture({
          size: [width, height],
          format: radiance,
          usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
        })
      history.forEach((tex) => tex.destroy())
      history = [make(w, height), make(w, height)]
      historyViews = history.map((tex) => tex.createView())
      sampleIndex = 0
      hdr = make(w, height)
      glare = make(Math.ceil(w / 4), Math.ceil(height / 4))
      hdrView = hdr.createView()
      glareView = glare.createView()
      const source = [
        { binding: 9, resource: hdrView },
        { binding: 11, resource: clampFilter },
      ]
      gatherGroup = device.createBindGroup({ layout: gather.getBindGroupLayout(0), entries: source })

      color = device.createTexture({
        size: [w, height],
        format: radiance,
        sampleCount: 4,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
      })
      colorView = color.createView()
      depth = device.createTexture({
        size: [w, height],
        sampleCount: 4,
        format: 'depth32float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      })
      depthView = depth.createView()
      lensGroups = historyViews.map((resource) =>
        device.createBindGroup({
          layout: lens.getBindGroupLayout(0),
          entries: [
            entries[0],
            { binding: 13, resource },
            { binding: 12, resource: depthView },
            entries[1],
            entries[2],
            ...source,
            { binding: 10, resource: glareView },
          ],
        }),
      )
    }
    yaw += dt * (key('ArrowRight') - key('ArrowLeft'))
    pitch = Math.max(-1.56, Math.min(1.56, pitch + dt * (key('ArrowUp') - key('ArrowDown'))))
    const sn = Math.sin(yaw),
      cs = Math.cos(yaw),
      u = Math.sin(pitch),
      v = Math.cos(pitch)
    const f = forward + key('KeyW') - key('KeyS'),
      r = strafe + key('KeyD') - key('KeyA')
    const running = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const stride =
      (dt * (fly ? 19 : 2.75) * (running ? (fly ? 7 : 3) : 1)) / Math.max(1, Math.hypot(r, f))
    const dx = (sn * f + cs * r) * stride,
      dz = (cs * f - sn * r) * stride
    let travelled = 0
    if (fly) {
      x += dx
      z += dz
      h = Math.max(0, h + stride * (key('KeyE') - key('KeyQ')))
    } else {
      const steps = Math.ceil(Math.hypot(dx, dz) / 0.12)
      for (let j = 0; j < steps; j++) {
        const nx = x + dx / steps,
          nz = z + dz / steps,
          nh = floorAt(nx, nz, h)
        if (Math.abs(ground.height(nx, nz, nh) - ground.height(x, z, h)) > 0.3 || !allowed(nx, nz, nh))
          break
        const stepLength = Math.hypot(nx - x, nz - z)
        walk += stepLength
        travelled += stepLength
        x = nx
        z = nz
        h = nh
        if (walk > 0.84) {
          walk -= 0.84
          const pressed = ground.step(x, z, h, yaw, foot, running)
          if (pressed) foot++
        }
      }
    }
    cadence = (cadence + (travelled * Math.PI) / 0.84) % (Math.PI * 2)
    pace += ((travelled > 0 ? 1 : 0) - pace) * (1 - Math.exp(-dt * 16))
    const swing = (pace * Math.cos(cadence) * 0.34) / Math.max(1, Math.hypot(f, r))
    const settle = Math.exp(-dt * 16)
    const lateral = travelled ? r * swing : data[gait] * settle
    const ahead = travelled ? f * swing : data[gait + 1] * settle
    const support = fly || tourStart !== undefined ? h : ground.height(x, z, h)
    data.set([lateral, ahead, pace * Math.sin(cadence) * 0.162, support], gait)
    if (sound) {
      const { near, pan } = listeningPoint(x, z, sn, cs, sources)
      sound.update(t, near, pan)
    }
    smoothHeight =
      fly || Math.abs(smoothHeight - support) > 1
        ? support
        : smoothHeight + (support - smoothHeight) * (1 - Math.exp(-dt * 19))
    const focal = (originalCamera ? 0.508 : 0.398) * Math.max(1, Math.min(1.65, height / w)),
      az = ground.azimuth(),
      el = ground.elevation()
    data.copyWithin(previous, 0, 16)

    const [jx, jy] = sequence[sampleIndex % sequence.length]
    data[film] = temporal ? ((jx - 0.4453125) * 0.25) / w : 0
    data[film + 1] = temporal ? ((jy - 0.5) * 0.16) / height : 0
    data.set([
      x,
      smoothHeight + 1.68 + (fly ? 0 : 0.026 * pace * Math.sin((walk / 0.84) * 2 * Math.PI)),
      z,
      t,
      cs,
      0,
      -sn,
      (focal * w) / height,
      -sn * u,
      v,
      -cs * u,
      focal,
      sn * v,
      u,
      cs * v,
      0,
      -Math.cos(az) * Math.cos(el),
      Math.sin(el),
      -Math.sin(az) * Math.cos(el),
      1 + 0.16 * Math.sin(t * 0.025),
      foldAngle,
      westHub,
      (Math.PI * 2) / folds,
      height / 2,
    ])
    const motion = Math.hypot(
      data[0] - data[previous],
      data[1] - data[previous + 1],
      data[2] - data[previous + 2],
    )
    const forwardCos =
      data[12] * data[previous + 12] + data[13] * data[previous + 13] + data[14] * data[previous + 14]
    data[film + 5] =
      temporal && sampleIndex && motion < 4 && forwardCos > 0.965
        ? Math.min(0.665, sampleIndex / (sampleIndex + 1))
        : 0
    data[film + 7] = Math.floor(Math.min(completedFaces, faceCount) / 6)
    updateWindows(data, light)
    device.queue.writeBuffer(uniform, 0, data)
    const cmd = device.createCommandEncoder()
    const terrainWork = deformation.encode(cmd, x, z)
    let submitted = 0,
      terrainSubmitted = 0
    let windTriangles = 0
    wind.begin(x, z)
    function drawWind(pass: GPURenderPassEncoder, layer: number) {
      pass.setVertexBuffer(0, windVertices)
      pass.setIndexBuffer(windIndices, 'uint32')
      return wind.emit(data, light, layer, allSpans, (first, count, instances, offset) => {
        pass.drawIndexed(count, instances, first, 0, offset)
      })
    }
    const shadowSubmitted: number[] = []
    function draw(
      pass: GPURenderPassEncoder,
      pipe: GPURenderPipeline,
      g: GPUBindGroup,
      casting = false,
      instance = 0,
      camera = data,
      probe = -1,
    ) {
      pass.setPipeline(pipe)
      pass.setBindGroup(0, g)
      pass.setVertexBuffer(0, vb)
      pass.setIndexBuffer(ib, 'uint32')
      const range = (first: number, count: number) => pass.drawIndexed(count, 1, first, 0, instance)
      if (casting) {
        let count = submitCasters(spans, data, light, instance, range, allSpans)
        if (!fly && tourStart === undefined) {
          range(walkerBatch.first, walkerBatch.count)
          count += walkerBatch.count / 3
        }
        shadowSubmitted.push(count + drawWind(pass, instance))
        return
      }
      const count = submitView(spans, camera, film, probe === 0, range, allSpans)
      if (probe === -1) submitted = count
      // Let opaque foreground geometry reject expensive sand fragments.
      if (probe >= 0) pass.drawIndexed(6)
      else {
        terrainSubmitted = submitGround(tiles, camera, range)
        windTriangles = drawWind(pass, -1)
        submitted += terrainSubmitted + windTriangles
      }
    }
    for (let j = 0; j < shadowCount; j++) {
      const p = cmd.beginRenderPass({
        timestampWrites: meter?.stamps(j),
        colorAttachments: [],
        depthStencilAttachment: {
          view: layers[j],
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
          depthClearValue: 1,
        },
      })
      draw(p, shadow, sg, true, j)
      p.end()
    }
    const transfer = cmd.beginComputePass({
      label: 'Reflected irradiance on receiver 07',
      timestampWrites: meter?.stamps(shadowCount),
    })
    transfer.setPipeline(groundTransfer)
    transfer.setBindGroup(0, transferGroup)
    transfer.dispatchWorkgroups(Math.ceil(samples.size / 64))
    transfer.setPipeline(shellTransfer)
    transfer.setBindGroup(0, returnGroup)
    transfer.dispatchWorkgroups(fieldSize / 8, fieldSize / 8)
    transfer.end()
    if (Math.hypot(x - 8, z - 42) < 205) {
      const count = completedFaces < faceCount ? 6 : sampleIndex % 7 === 0 ? 1 : 0
      for (let i = 0; i < count; i++) {
        const index = completedFaces++ % faceCount
        const side = index % 6,
          probe = Math.floor(index / 6)
        const face = faces[side]
        face.data.set(data)
        orientProbe(face.data, probe, side, film)
        device.queue.writeBuffer(face.params, 0, face.data)
        const pass = atlas.begin(cmd, index)
        draw(pass, probeWorld, face.world, false, 0, face.data, probe)
        pass.setPipeline(probeSky)
        pass.setBindGroup(0, face.sky)
        pass.draw(3)
        pass.end()
      }
    }
    if (
      completedFaces >= faceCount &&
      (completedFaces === faceCount || sampleIndex % 7 === 0) &&
      Math.hypot(x - 8, z - 42) < 205
    ) {
      const pass = cmd.beginComputePass({ label: 'Diffuse radiance' })
      pass.setPipeline(integrate)
      pass.setBindGroup(0, integrateGroup)
      pass.dispatchWorkgroups(1)
      pass.end()
    }
    const pass = cmd.beginRenderPass({
      timestampWrites: meter?.stamps(shadowCount + 1),
      colorAttachments: [
        {
          view: colorView,
          resolveTarget: hdrView,
          loadOp: 'clear',
          storeOp: 'discard',
        },
      ],
      depthStencilAttachment: {
        view: depthView,
        depthLoadOp: 'clear',
        depthClearValue: 0,
        depthStoreOp: 'store',
      },
    })
    draw(pass, world, wg)
    pass.setPipeline(sky)
    pass.setBindGroup(0, kg)
    pass.draw(3)
    pass.end()
    function compose(
      pipeline: GPURenderPipeline,
      group: GPUBindGroup,
      view: GPUTextureView,
      stage: number,
      extra?: GPUTextureView,
    ) {
      const targets: GPURenderPassColorAttachment[] = [{ view, loadOp: 'clear', storeOp: 'store' }]
      if (extra) targets.push({ view: extra, loadOp: 'clear', storeOp: 'store' })
      const sub = cmd.beginRenderPass({
        timestampWrites: meter?.stamps(stage),
        colorAttachments: targets,
      })
      sub.setPipeline(pipeline)
      sub.setBindGroup(0, group)
      sub.draw(3)
      sub.end()
    }
    compose(gather, gatherGroup, glareView, shadowCount + 2)
    const slot = sampleIndex % 2
    compose(
      lens,
      lensGroups[slot],
      ctx.getCurrentTexture().createView(),
      shadowCount + 3,
      historyViews[1 - slot],
    )
    sampleIndex++
    meter?.collect(cmd)
    device.queue.writeBuffer(windPatches, 0, wind.data)
    device.queue.submit([cmd.finish()])
    meter?.read()
    if (audit) {
      cpu.push(performance.now() - before)
      if (cpu.length > 240) cpu.shift()
      analyser?.getFloatTimeDomainData(audioLevel)
      canvas.dataset.state = JSON.stringify({
        frames: ++frames,
        x,
        h,
        z,
        yaw,
        pitch,
        foot,
        simulation: ground.simulation.inspect(),
        deformation: { material, support, ...terrainWork, ...ground.field.stats },
        fly,
        audio: sound?.ctx.state,
        rms: Math.sqrt(audioLevel.reduce((a, sample) => a + sample * sample, 0) / audioLevel.length),
        completedFaces,
        tour: tourStart !== undefined,
        time: t,
        transferSamples: samples.size,
        returnPatches: samples.patches.length / 8,
        bufferBytes:
          deformation.bufferBytes +
          transferBytes +
          vb.size +
          ib.size +
          diffuse.size +
          uniform.size * (1 + faces.length) +
          windVertices.size +
          windIndices.size +
          windPatches.size +
          lowSurface.size,
        textureBytes:
          deformation.textureBytes +
          reflectionBytes +
          fieldSize * fieldSize * 8 +
          11184810 +
          2 * 5592404 +
          2 * atlasSide * atlasSide +
          shadowSize * shadowSize * shadowCount * 4 +
          512 * 512 +
          stencilBytes +
          w * height * 72 +
          glare.width * glare.height * 8,
        triangles,
        submitted,
        terrainSubmitted,
        windTriangles,
        windPrototypes: windMesh.indices.length / 3,
        shadowSubmitted,
        adapter: adapter!.info.architecture,
      })
    }
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}
run().catch(fail)
// The bundled DOM library defines the flag types but omits their runtime namespaces.
declare const GPUBufferUsage: Record<'VERTEX' | 'INDEX' | 'COPY_DST' | 'UNIFORM' | 'STORAGE', number>
declare const GPUTextureUsage: Record<
  'TEXTURE_BINDING' | 'COPY_DST' | 'RENDER_ATTACHMENT' | 'STORAGE_BINDING',
  number
>
