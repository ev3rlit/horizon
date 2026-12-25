import * as T from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { sceneMaterials } from '../../../src/three/material-streaming'
import { materialDetail } from '../../../src/three/material-sources'
import { diagnostics, submissionDone } from '../../../src/three/diagnostics'

window.gallery = async (limit, count, plain) => {
  const canvas = document.querySelector('canvas')
  const gpu = new T.WebGPURenderer({ canvas, antialias: true })
  await gpu.init()
  gpu.info.autoReset = false
  gpu.setSize(1280, 720, false)
  gpu.toneMapping = T.ACESFilmicToneMapping
  const camera = new T.PerspectiveCamera(48, 16 / 9, 0.03, 120)
  camera.coordinateSystem = gpu.coordinateSystem
  camera.updateProjectionMatrix()
  const scene = new T.Scene()
  scene.background = new T.Color(0x303a43)
  scene.add(new T.HemisphereLight(0xfff6ea, 0xa9c4e3, 1.7))
  const key = new T.DirectionalLight(0xfff0dd, 2.6)
  key.position.set(-4, 7, 5)
  scene.add(key)
  const fill = new T.DirectionalLight(0xabcfff, 1.5)
  fill.position.set(2, 2, -3)
  scene.add(fill)
  const ids = (await (await fetch('/artifacts/pbr/index.json')).json()).slice(0, count)
  const loader = new GLTFLoader()
  const allMaps = new Set(),
    objects = []
  async function load(id) {
    const path = '/artifacts/pbr/' + id + '/'
    const doc = await (await fetch(path + 'model.gltf')).json()
    if (limit && !plain)
      for (const image of doc.images) image.uri = image.uri.replace('-512.jpg', '-128.jpg')
    const { scene: group } = await loader.parseAsync(doc, path)
    group.traverse((o) => {
      if (!o.isMesh) return
      const m = o.material
      if (!m.map || !m.normalMap || !m.roughnessMap || !m.metalnessMap) throw Error('Missing maps ' + id)
      for (const [slot, map] of [
        ['color', m.map],
        ['normal', m.normalMap],
        ['arm', m.roughnessMap],
      ]) {
        allMaps.add(map)
        if (limit && !plain)
          materialDetail(map, { url: path + slot + '-512.jpg', width: 512, height: 512 })
      }
    })
    return group
  }
  for (let i = 0; i < count; i += 12)
    objects.push(...(await Promise.all(ids.slice(i, i + 12).map((m) => load(m.id)))))
  const box = new T.Box3(),
    v = new T.Vector3()
  const board = new T.BoxGeometry(25.8, 0.065, 1.47)
  const timber = new T.MeshStandardMaterial({ color: 0x877969, roughness: 0.79 })
  for (let i = 0; i < 12; i++) {
    const shelf = new T.Mesh(board, timber)
    shelf.position.set(0, i * 0.68 - 0.035, -i * 1.62)
    scene.add(shelf)
  }
  objects.forEach((obj, i) => {
    const boxCenter = box.setFromObject(obj).getCenter(new T.Vector3())
    const scale = 1.17 / Math.max(...box.getSize(v).toArray())
    const row = Math.floor(i / 18)
    obj.scale.multiplyScalar(scale)
    obj.position.set(
      ((i % 18) - 8.5) * 1.42 - boxCenter.x * scale,
      row * 0.68 - box.min.y * scale,
      -row * 1.62 - boxCenter.z * scale,
    )
    scene.add(obj)
  })
  if (allMaps.size !== count * 3) throw Error('Unexpected map count ' + allMaps.size)
  // Initialize the common render target independently from material payload.
  gpu.render(new T.Scene(), camera)
  await submissionDone(gpu)
  const startBytes = gpu.info.memory.texturesSize
  const pool = sceneMaterials(
    scene,
    limit === 0 ? false : limit === 384 ? undefined : { budgetMiB: limit },
  )
  const positions = {
    all: [0, 14, 19, 0, 3, -8],
    close: [-6.4, 1.0, 1.8, -6.4, 0.45, 0],
    middle: [0, 3.1, 5, 0, 1.7, -3.5],
    right: [8, 2.5, 3.4, 7, 0.95, -2],
    aisle: [-11, 2, 2.2, -4, 1, -1.8],
    back: [3, 9, -11, 2, 7, -16],
  }
  function place([x, y, z, a, b, c]) {
    camera.position.set(x, y, z)
    camera.lookAt(a, b, c)
  }
  let peak = 0
  async function draw() {
    gpu.info.reset()
    const t = performance.now()
    pool?.update(camera, 720, t)
    gpu.render(scene, camera)
    const { drawCalls: calls, triangles: faces } = gpu.info.render
    await submissionDone(gpu)
    const end = performance.now()
    const mem = (gpu.info.memory.texturesSize - startBytes) / 2 ** 20
    peak = Math.max(peak, mem)
    const s = pool?.stats
    if (s && (s.failed || s.peak > s.limit || mem > limit + 0.1)) throw Error(JSON.stringify({ s, mem }))
    return {
      t,
      ms: end - t,
      mem,
      high: s?.high ?? count,
      pending: s?.pending ?? 0,
      denied: s?.denied ?? 0,
      waiting: s?.waiting ?? 0,
      blending: s?.blending ?? 0,
      reserved: (s?.reserved ?? 0) / 2 ** 20,
      calls,
      faces,
    }
  }
  async function settle(mark, save) {
    place(positions[mark])
    const first = await draw()
    let frame = first
    for (let i = 0; frame.pending && i < 500; i++) {
      await new Promise(requestAnimationFrame)
      frame = await draw()
    }
    if (frame.pending) throw Error('Unsettled ' + mark)
    const delay = frame.t + frame.ms - first.t - first.ms
    await draw()
    return { mark, delay, ...frame, image: save ? canvas.toDataURL().split(',')[1] : undefined }
  }
  window.settle = settle
  window.motion = async (n) => {
    const pose = (u) => [-10 + 20 * u, 2.2, 3.5, -9 + 18 * u, 1.3, -2]
    positions.start = pose(0)
    await settle('start', false)
    const rows = []
    const start = performance.now()
    for (let j = 0; j < n; j++) {
      const wait = start + (j * 1000) / 60 - performance.now()
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait))
      place(pose(j / (n - 1)))
      const row = await draw()
      const states = pool?.states ?? []
      rows.push({
        ...row,
        demand: states.flatMap((s, i) => (s.demand ? [i] : [])),
        target: states.flatMap((s, i) => (s.target === 'original' ? [i] : [])),
        complete: states.flatMap((s, i) => (s.highWeight === 1 ? [i] : [])),
        ready: states.flatMap((s, i) => (s.ready && s.target === 'original' ? [i] : [])),
      })
    }
    const stats = pool?.stats
    pool?.dispose()
    for (const map of allMaps) {
      map.dispose()
      map.image.close?.()
    }
    await submissionDone(gpu)
    const after = (gpu.info.memory.texturesSize - startBytes) / 2 ** 20
    return { rows, peak, stats, after }
  }
  place(positions.all)
  await gpu.compileAsync(scene, camera)
  await settle('all', false)
  return { device: diagnostics(gpu, false), maps: allMaps.size, count, stats: pool?.stats }
}
