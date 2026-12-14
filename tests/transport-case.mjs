import * as T from 'three/webgpu'
export async function run(w) {
  const { evaluate } = await import('/src/engine/index.ts')
  const { buildTree, treeRay } = await import('/src/three/trace/tree.ts')
  const { integrate } = await import('/src/three/trace/gpu.ts')
  const { skyRadiance } = await import('/src/three/sky-light.ts')
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter || adapter.info.isFallbackAdapter) throw Error('하드웨어 WebGPU가 필요합니다.')
  const gpu = await adapter.requestDevice()
  const camera = new T.PerspectiveCamera(60, 2, 0.12, 1000)
  camera.rotation.x = -Math.PI / 2
  camera.updateMatrixWorld()
  const signal = new AbortController().signal
  const width = 96,
    height = 48
  const settings = { width, height, samples: 128, bounces: 0, signal }
  w.environment.lighting = { direct: 1, sky: 1, bounce: 1 }
  w.environment.azimuth = 90
  w.environment.elevation = 45
  const frame = evaluate(w, 0)
  const answer = {}
  function geometry(kind) {
    const positions = [],
      faces = []
    function quad(x, y, right) {
      const i = positions.length / 4
      for (const xp of [x, right])
        for (const z of [-10000, 10000]) positions.push(xp, y, z, 4095 * 4096 + 2048)
      faces.push(i, i + 1, i + 2, 0x616161, i + 2, i + 1, i + 3, 0x616161)
    }
    quad(-10000, -2, 10000)
    // The lid is one metre ABOVE the eye. It cannot mask primary
    // visibility. A 45 degree sun projects the edge at x=3 to x=0.
    if (kind === 'closed') quad(-10000, 1, 10000)
    if (kind === 'half') quad(3, 1, 10000)
    return buildTree(Float32Array.from(positions), Uint32Array.from(faces))
  }
  const evaluateSky = skyRadiance(frame)
  const sky = new T.Vector3(),
    p = new T.Vector3(),
    rgb = new T.Vector3()
  for (let j = 0; j < 256; j++)
    for (let i = 0; i < 512; i++) {
      const y = (j + 0.5) / 256
      const a = ((i + 0.5) * Math.PI) / 256,
        r = Math.sqrt(1 - y * y)
      evaluateSky(p.set(Math.sin(a) * r, y, Math.cos(a) * r), rgb)
      sky.addScaledVector(rgb, (2 * y) / (256 * 512))
    }
  answer.analytic = sky.toArray()
  for (const kind of ['clear', 'closed', 'half']) {
    const tree = geometry(kind)
    const data = await integrate(gpu, tree, camera, frame, undefined, settings)
    const cpu = treeRay(tree)
    const values = [0, 0, 0, 0]
    let wrong = 0,
      partial = 0,
      max = 0
    let mse = 0
    for (let i = 0; i < width * height; i++) {
      const x = (2 * Math.tan(Math.PI / 6) * (2 * ((i % width) + 0.5) - width)) / height
      for (let c = 0; c < 4; c++) values[c] += data[i * 4 + c]
      const direct = data[i * 4 + 3]
      max = Math.max(max, ...data.subarray(i * 4, i * 4 + 3))
      const visibility = cpu(x, -1.9997, 0, ...frame.sun).face === -1 ? 1 : 0
      if (Math.abs(x) > 0.05 && Math.abs(direct - visibility) > 0.01) wrong++
      if (direct > 0 && direct < 1) partial++
      mse += (data[4 * i + 1] - sky.y) ** 2 / (width * height)
    }
    answer[kind] = {
      values: values.map((v) => v / (width * height)),
      max,
      wrong,
      partial,
      rmse: Math.sqrt(mse),
    }
  }
  for (const samples of [4, 32, 256]) {
    const data = await integrate(gpu, geometry('clear'), camera, frame, undefined, {
      ...settings,
      samples,
    })
    let mse = 0
    for (let i = 0; i < width * height; i++) mse += (data[i * 4 + 1] - sky.y) ** 2 / (width * height)
    answer['error' + samples] = Math.sqrt(mse)
  }
  const a = await integrate(gpu, geometry('half'), camera, frame, undefined, {
    ...settings,
    samples: 8,
    bounces: 2,
  })
  const b = await integrate(gpu, geometry('half'), camera, frame, undefined, {
    ...settings,
    samples: 8,
    bounces: 0,
  })
  for (const [name, data] of [
    ['two', a],
    ['none', b],
  ]) {
    let sum = 0
    for (let i = 0; i < width * height; i++) sum += data[i * 4 + 1] / (width * height)
    answer[name] = sum
  }
  const unshadowed = { ...frame, render: { ...frame.render, passes: { shadows: false } } }
  const noShadows = await integrate(gpu, geometry('closed'), camera, unshadowed, undefined, {
    ...settings,
    samples: 1,
  })
  answer.unshadowed = noShadows.every((v, i) => i % 4 !== 3 || v === 1)
  answer.gpu = adapter.info.vendor + ' ' + adapter.info.architecture
  gpu.destroy()
  return answer
}

// Flat survey, then a 12 m barrier spanning each axis. At 45 degrees a
// receiver 7 m from the wall is in full shade and one 18 m away sees sun.
// Read through a shader like the terrain does, including WebGL's Y-flip.
export async function relief(forceWebGL) {
  const { terrainLight } = await import('/src/three/terrain-light.ts')
  const { slopeTexture } = await import('/src/engine/landform.ts')
  const { texture, screenUV, float } = await import('three/tsl')
  const side = 64,
    n = side + 1
  const gpu = new T.WebGPURenderer({ canvas: document.createElement('canvas'), forceWebGL })
  await gpu.init()
  const survey = new T.DataTexture(null, side, side, T.RGBAFormat)
  survey.minFilter = survey.magFilter = T.LinearFilter
  const atlas = terrainLight(survey, true)
  const output = new T.RenderTarget(side, side, { depthBuffer: false })
  const mat = new T.MeshBasicNodeMaterial({ toneMapped: false, depthTest: false, depthWrite: false })
  mat.fragmentNode = texture(atlas.map, screenUV).level(float(0))
  const probe = new T.QuadMesh(mat)
  const a = Math.SQRT1_2
  function grid(axis) {
    const h = new Float32Array(n * n)
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = axis === 'x' ? i : axis === 'z' ? j : 0
        if (x >= 29 && x <= 35) h[j * n + i] = 12
      }
    const data = slopeTexture(h, n, 1)
    survey.image.data = data.texels
    survey.needsUpdate = true
    atlas.install({ ...data, scale: 1 })
  }
  async function read(sun, axis) {
    gpu.setRenderTarget(output)
    atlas.render(gpu, { sun })
    if (gpu.getRenderTarget() !== output) throw Error('지형광 계산 후 출력 대상이 변경되었습니다.')
    const before = gpu.info.render.calls
    atlas.render(gpu, { sun })
    if (gpu.info.render.calls !== before) throw Error('같은 태양 방향의 지형광을 재계산했습니다.')
    probe.render(gpu)
    gpu.setRenderTarget(null)
    const data = await gpu.readRenderTargetPixelsAsync(output, 0, 0, side, side)
    return [11, 22, 31, 41, 52].map((d) => {
      const x = axis === 'x' ? d : 20
      const y = axis === 'z' ? d : 20
      const i = 4 * (x + side * (forceWebGL ? side - 1 - y : y))
      return [...data.subarray(i, i + 4)]
    })
  }
  const result = { api: gpu.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2' }
  try {
    grid()
    result.clear = (await read([a, a, 0], 'x'))[0]
    for (const axis of ['x', 'z']) {
      grid(axis)
      for (const sign of [1, -1]) {
        result[axis + sign] = await read(axis === 'x' ? [a * sign, a, 0] : [0, a, a * sign], axis)
      }
    }
    return result
  } finally {
    output.dispose()
    mat.dispose()
    atlas.dispose()
    survey.dispose()
    gpu.dispose()
  }
}
