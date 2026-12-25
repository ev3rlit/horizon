import { ThreeRenderer } from '../../../src/three/renderer.ts'
import { Runtime, FlyCamera } from '../../../packages/engine/src/index.ts'
import { generate } from '../../../src/host/worker.ts'
const raf = () => new Promise((resolve) => requestAnimationFrame(resolve))

export async function landscape(gl) {
  const canvas = document.querySelector('canvas')
  const renderer = await ThreeRenderer.create(canvas, gl)
  renderer.resize(innerWidth, innerHeight)
  let workerMs, geometry
  const runtime = new Runtime(renderer, async (...args) => {
    const t0 = performance.now()
    geometry = await generate(...args)
    workerMs = performance.now() - t0
    return geometry
  })
  function sample(key) {
    if (typeof key === 'number') return runtime.frameAt(key)
    if (typeof key === 'string') {
      const pose = runtime.world.bookmarks.find((b) => b.id === key)
      return { ...runtime.frameAt(pose.frame), pose }
    }
    const { frame = 0, pose } = key
    return { ...runtime.frameAt(frame), pose }
  }
  // Express the stress paths through the same camera and mesh-floor queries
  // as free navigation. Each key can be redrawn independently and identically.
  function motion(name, count) {
    const dry = runtime.world.terrain.profile === 'desert'
    const site = runtime.world.terrain.elevation?.id
    const alpine = { jungfrau: 'field', romsdalen: 'riverside', matterhorn: 'bank' }[site]
    const start = sample(
      alpine ?? (name === 'walk' && dry ? 'clay' : name === 'idle' && !dry ? 'shelter' : 'crest'),
    ).pose
    const camera = new FlyCamera(start)
    if (name === 'walk' || name === 'low')
      camera.follow(runtime.terrain.walking, name === 'walk' ? 1.68 : 1)
    const yaw = camera.yaw,
      pitch = camera.pitch
    return Array.from({ length: count }, (_, i) => {
      const u = i / (count - 1)
      if (name === 'spin') camera.yaw = yaw + 2 * Math.PI * u
      if (name === 'walk') {
        camera.yaw = yaw + Math.sin(u * Math.PI * 1.8) * 0.57
        camera.pitch = pitch + 0.104 * Math.sin(u * 5)
        if (i) camera.move(1, 0, 0, 42 / (count - 1))
      }
      if (name === 'low') camera.pitch = -0.45
      if (name === 'visits') return runtime.world.bookmarks[i % runtime.world.bookmarks.length].id
      return { frame: Math.round(u * (name === 'spin' ? 36 : 720)), pose: camera.pose() }
    })
  }
  return {
    device: renderer.device,
    geometryStats: () => ({
      geometry: renderer.virtualGeometry,
      flow: renderer.riverFlow,
      memory: renderer.memory,
    }),
    motion,
    async load(source, reuse) {
      workerMs = 0
      const before = performance.now(),
        previous = geometry
      await runtime.load(source, reuse)
      await renderer.submitted()
      const ms = performance.now() - before
      const { terrain, rocks, plants, noise } = geometry
      const outer = terrain.surround
      const buffers = new Set(
        [
          terrain.positions,
          terrain.indices,
          terrain.branches,
          terrain.shelter,
          terrain.runoff,
          terrain.windShadow,
          outer?.positions,
          outer?.indices,
          outer?.shelter,
          outer?.runoff,
          outer?.windShadow,
          noise,
        ]
          .filter(Boolean)
          .map((a) => a.buffer),
      )
      return {
        ms,
        workerMs,
        shared: previous?.terrain === terrain,
        width: canvas.width,
        height: canvas.height,
        first: renderer.stats,
        rocks: rocks.length,
        plants: plants.length,
        trees: renderer.treeCount,
        terrainAndNoiseBytes: [...buffers].reduce((s, b) => s + b.byteLength, 0),
      }
    },
    async measure({ frames, warmup, mode, path, count }) {
      if (path) frames = motion(path, count)
      const records = []
      await renderer.submitted()
      const pace = mode === 'raf'
      for (let i = 0; i < warmup; i++) {
        if (pace) await raf()
        runtime.draw(sample(frames[i % frames.length]))
        if (!pace) await renderer.submitted()
      }
      await renderer.submitted()
      if (pace) await raf()
      const started = performance.now()
      let start = started
      for (const key of frames) {
        const frame = sample(key)
        runtime.draw(frame)
        const stats = renderer.stats
        const submitted = performance.now()
        if (pace) await raf()
        else await renderer.submitted()
        const end = performance.now()
        records.push([end - start, submitted - start, stats.triangles, stats.calls])
        start = end
      }
      await renderer.submitted()
      return {
        records,
        wall: performance.now() - started,
        last: renderer.stats,
        firstKey: frames[0],
        lastKey: frames.at(-1),
      }
    },
    async playback(seconds) {
      // Mirror the host's wall-clock playback. Never wait for a GPU fence
      // or read an image from the canvas inside this animation loop.
      runtime.seekFrame(0)
      runtime.clock.loop = false
      runtime.clock.play()
      const records = []
      await renderer.submitted()
      const first = await raf()
      let now = first
      const t0 = performance.now()
      let start = t0
      while (now - first < seconds * 1000) {
        runtime.draw()
        const { triangles, calls } = renderer.stats
        const issued = performance.now()
        const next = await raf()
        const end = performance.now()
        records.push([end - start, issued - start, triangles, calls])
        start = end
        runtime.clock.advance((next - now) / 1000)
        now = next
      }
      runtime.clock.playing = false
      await renderer.submitted()
      return { records, wall: performance.now() - t0, clock: runtime.clock.time, last: renderer.stats }
    },
    async query(frames, identify = false) {
      const queries = []
      for (const key of frames) {
        const frame = sample(key)
        await renderer.submitted()
        const started = performance.now()
        const elapsed = await renderer.timer.sample(() => runtime.draw(frame), identify)
        queries.push({
          frame: key,
          elapsed,
          wall: performance.now() - started,
          spans: renderer.timer.window?.spans,
          // Submitted passes are observable even when the timestamp itself
          // fails the timer's validity check. Only 'spans' carries timings.
          labels: renderer.timer.labels,
          computePasses: renderer.timer.computePasses,
        })
      }
      return queries
    },
    patch(key, width, height) {
      // Read a native centre crop on the same tick as the WebGPU draw.
      // These samples never share a timed playback loop.
      const target = document.createElement('canvas')
      target.width = width
      target.height = height
      const context = target.getContext('2d', { willReadFrequently: true })
      runtime.draw(sample(key))
      context.drawImage(
        canvas,
        -Math.floor((canvas.width - width) / 2),
        -Math.floor((canvas.height - height) / 2),
      )
      return context.getImageData(0, 0, width, height).data
    },
    snapshot(key, jpeg = false) {
      const frame = sample(key)
      runtime.draw(frame)
      const [x, y, z] = frame.pose.eye
      return {
        pose: frame.pose,
        seconds: frame.t,
        clearance: y - runtime.terrain.floor(x, z),
        stats: renderer.stats,
        image: canvas.toDataURL(jpeg ? 'image/jpeg' : 'image/png', 0.974).split(',')[1],
      }
    },
    close() {
      return runtime.dispose()
    },
  }
}
