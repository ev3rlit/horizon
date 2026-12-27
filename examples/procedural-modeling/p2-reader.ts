import { pickModelFace, type ModelArtifact } from '../../packages/engine/src/modeling/index.js'
import type { Device, Pixels } from '../../packages/rendering/src/backend'
import { createRenderer } from '../../packages/rendering/src/host'
import { corridor } from './corridor'
import { cpuSamples } from './p2-probes'
import { frameStamp, p2Scene, p2Size } from './p2-scene'

const channels = ['wear', 'scratch', 'u', 'v'] as const
const limits = [1 / 255, 1 / 255, 1e-5, 1e-5] as const

// Device.read normalizes the backend's row orientation to a top-left origin.
function texels(label: string, pixels: Pixels, size: readonly [number, number], n: number) {
  const { width, height, channels, data } = pixels
  if (
    width !== size[0] ||
    height !== size[1] ||
    channels !== n ||
    !(data instanceof Float32Array) ||
    data.length !== width * height * n
  )
    throw Error('Invalid readback for ' + label)
  return ([x, y]: [number, number]) => {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height)
      throw Error('Offscreen address in ' + label)
    const at = (y * width + x) * channels
    return Array.from(data.subarray(at, at + channels))
  }
}

export function readP2Samples(
  artifact: ModelArtifact,
  seed: number,
  pose: 0 | 1,
  linear: Pixels,
  visible: Pixels,
  reverseDepth: Pixels,
) {
  const sample = texels('workshop.linear', linear, [8, 4], 4)
  const owner = texels('workshop.visible', visible, p2Size, 4)
  const depthAt = texels('scene.depth', reverseDepth, p2Size, 1)
  const stamp = frameStamp(artifact, seed, pose)
  return cpuSamples(artifact, seed, pose).map((row) => {
    const gpu = sample(row.texel)
    const identity = owner(row.pixel)
    const [depth] = depthAt(row.pixel)
    const issues: string[] = []
    if (!gpu.every(Number.isFinite)) issues.push('nonfinite')
    if (gpu.every((x) => x === -1)) issues.push('unwritten')
    if (!Number.isFinite(depth) || depth <= 0 || Math.abs(depth - row.centreDepth) > 1e-6)
      issues.push('depth')
    const draw = artifact.instances[identity[0] - 1]
    const triangle = identity[1] - 1
    const hit = draw && pickModelFace(artifact, { revision: row.revision, instance: draw.id, triangle })
    if (
      draw?.id !== row.instance ||
      triangle !== row.triangle ||
      !hit?.ok ||
      hit.value.part !== row.part ||
      JSON.stringify(hit.value.face) !== JSON.stringify(row.face)
    )
      issues.push('occluded-or-wrong-face')
    if (identity[2] !== row.texel[0] + 1) issues.push('chart')
    if (identity[3] !== stamp) issues.push('revision')
    const error = gpu.map((value, i) => Math.abs(value - row.rgba[i]))
    error.forEach((value, i) => {
      if (!(value <= limits[i])) issues.push(channels[i])
    })
    if (gpu[1] >= 0.5 !== (row.id === 'A')) issues.push('scratch-moved')
    return { ...row, gpu, identity, depth, error, issues }
  })
}

export async function openP2Reader(device: Device, seed: 42 | 43) {
  const views = ([0, 1] as const).map((pose) => {
    const { artifact, source, sites } = corridor({ seed, pose, budget: 'high' })
    return {
      artifact,
      input: { source, sites, seed, pose, revision: artifact.revision },
      scene: p2Scene(artifact, { seed, pose, sites, subject: 'corridor' }),
    }
  })
  const renderer = createRenderer({ device })
  const view = await renderer.view({ ...views[0].scene, id: 'B03-' + seed }).catch((error) => {
    renderer.dispose()
    throw error
  })
  let next = 0
  return {
    inputs: views.map((v) => v.input),
    async draw(pose: 0 | 1) {
      if (pose !== next) throw Error('Read each pose once, before replacing its frame')
      next = -1
      const { artifact, scene } = views[pose]
      if (pose === 1) await view.update({ world: scene.world })
      view.render({ time: pose / 60, delta: 1 / 60, cut: true })
      const { frame, execution, world, passes } = view.inspect()
      if (
        frame !== pose ||
        !execution.submitted ||
        world !== scene.world.id ||
        ['geometry.draw', 'workshop.linear', 'workshop.visible'].some(
          (id) => !passes.some((p) => p.pass === id && p.state === 'ran'),
        )
      )
        throw Error('Missing or stale inspection frame')
      const linear = await view.capture('workshop.linear')
      const visible = await view.capture('workshop.visible')
      const depth = await view.capture('scene.depth')
      await device.idle()
      const rows = readP2Samples(artifact, seed, pose, linear, visible, depth)
      next = pose + 1
      return { seed, pose, frame, world, revision: scene.world.revision, camera: scene.camera, rows }
    },
    dispose() {
      next = -1
      view.dispose()
      renderer.dispose()
    },
  }
}

export type P2Frame = Awaited<ReturnType<Awaited<ReturnType<typeof openP2Reader>>['draw']>>
type Run = { api: 'webgl2' | 'webgpu'; seed: 42 | 43; frames: readonly P2Frame[] }

/** First maximum follows the fixed API, seed, pose, module, point order. */
export function p2Statistics(runs: readonly Run[]) {
  const rows = runs
    .toSorted((a, b) => a.api.localeCompare(b.api) || a.seed - b.seed)
    .flatMap(({ api, seed, frames }) => {
      if (
        frames.length !== 2 ||
        frames.some((f, i) => f.seed !== seed || f.pose !== i || f.frame !== i || f.rows.length !== 32)
      )
        throw Error('Missing or stale frame')
      return frames.flatMap((f) =>
        f.rows.map((row, j) => {
          if (row.part !== 'm' + Math.floor(j / 4) || row.id !== 'ABCD'[j % 4])
            throw Error('Out of order sample')
          if (row.seed !== seed || row.pose !== f.pose || row.revision !== f.revision)
            throw Error('Stale row')
          return { key: [api, seed, row.pose, row.part, row.id].join('/'), row }
        }),
      )
    })
  if (!rows.length || new Set(rows.map((r) => r.key)).size !== rows.length)
    throw Error('Missing or duplicate samples')
  const failed = rows
    .filter(({ row }) => row.issues.length > 0)
    .map(({ key, row }) => ({ key, issues: row.issues }))
  const components = channels.map((channel, i) => {
    let sum = 0,
      count = 0,
      max: number | null = null,
      worst: string | null = null
    for (const { key, row } of rows) {
      const d = row.error[i]
      if (!Number.isFinite(d)) continue
      count++
      sum += d
      if (max === null || d > max) {
        max = d
        worst = key
      }
    }
    return { channel, count, mean: count ? sum / count : null, max, worst, limit: limits[i] }
  })
  return { count: rows.length, failed, components }
}
