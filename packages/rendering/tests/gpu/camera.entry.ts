/** Photographs with the effects of the camera. */
import { depthOfField, filmGrain, lensEffects, motionBlur, toneMapping } from '../../src/features'
import { lookAt, type Camera } from '../../src/host'
import { develop, open, pack, shot } from './temporal.kit'
import type { Backend, Moment, Shot, Size } from './temporal.kit'
import { photograph, portrait, rowWorld } from './camera.world'
import { picture, postScene } from './post.kit'

const effects = { depthOfField, motionBlur, lensEffects, filmGrain }
type Effects = { [K in keyof typeof effects]?: Parameters<(typeof effects)[K]>[0] }
const paths = {
  still: () => ({}),
  /** The ball crosses the picture by 3 m/s. */
  ball: (i) => ({ world: rowWorld([-0.35 + i * 0.05, 0.5, 0]) }),
  pan: (i) => ({ camera: { ...portrait, rotation: lookAt([0, 0, 0], [(i - 20) * 0.02, -0.05, -1]) } }),
  /** The same turn, and then a cut. */
  cut: (i) => ({
    camera: { ...portrait, rotation: lookAt([0, 0, 0], [i * 0.02, -0.05, -1]) },
    cut: i === 20,
  }),
} satisfies Record<string, (i: number) => Moment>

export type Job = Readonly<{
  effects: Effects
  path?: keyof typeof paths
  camera?: Partial<Camera>
  frames?: number
  resource?: string
  size?: Size
  scale?: Size
  /** Pictures up to the last one that are returned. */
  keep?: number
  /** Radiance of the lamps in the row, cd/m^2. */
  lamps?: number
  /** Keeps the numbers of the resource instead of what a display shows. */
  linear?: boolean
  /** Replaces the row of things by the colour that this WGSL returns for `uv` and `pixel`. */
  formula?: string
}>

/** The last pictures of each film. */
async function photos(backend: Backend, jobs: Readonly<Record<string, Job>>) {
  const { film, close, device } = await open(backend)
  if (device.capabilities.backend !== backend) throw Error(`This is ${device.capabilities.backend}.`)
  const images: Record<string, Shot[]> = {}
  for (const [name, job] of Object.entries(jobs)) {
    const { frames = 21, keep = 1, size = [480, 270] } = job
    const parts = Object.entries(job.effects).map(([id, options]) =>
      effects[id as keyof typeof effects](options as never),
    )
    const base = { camera: { ...portrait, ...job.camera }, world: rowWorld(undefined, job.lamps) }
    const scene = job.formula
      ? postScene('formula', size, [picture(job.formula), ...parts, toneMapping()])
      : null
    const at: (i: number) => Moment = scene ? () => ({}) : paths[job.path ?? 'still']
    const camera = scene ? scene.camera : base.camera
    const found = await film({
      document: scene ? scene.document : photograph(...parts),
      world: scene ? scene.world : base.world,
      ...{ camera, size, frames },
      ...(job.scale && { scale: job.scale }),
      at: (i) => {
        const moment = at(i)
        return moment.camera ? { ...moment, camera: { ...moment.camera, ...job.camera } } : moment
      },
      keep: (i) => i >= frames - keep,
      ...(job.resource && { resource: job.resource }),
    })
    images[name] = found.map((item) => (job.linear ? pack(item) : shot(develop(item, 1, camera))))
  }
  close()
  return images
}
/** Median and 95th percentile of the time of each pass, ms. */
async function times(backend: Backend, size: Size) {
  const { device, view, close } = await open(backend)
  const parts = Object.values(effects).map((make) => make())
  const item = await view({
    ...{ document: photograph(...parts), world: rowWorld(), camera: portrait, size, frames: 0 },
  })
  const all: Record<string, number[]> = {}
  for (let i = 0; i < 100; i++) {
    await item.update(paths.pan(i % 40))
    item.render({ time: i / 60, delta: 1 / 60 })
    await device.idle()
    if (i < 30) continue
    for (const { label, milliseconds } of device.timing()?.passes ?? [])
      if (milliseconds !== null) (all[label] ??= []).push(milliseconds)
  }
  close()
  const at = (list: number[], share: number) =>
    list.sort((a, b) => a - b)[Math.floor(share * (list.length - 1))]
  return Object.fromEntries(
    Object.entries(all)
      .filter(([label]) => /^(depthOf|motionB|lens|film)/.test(label))
      .map(([label, list]) => [label, [at(list, 0.5), at(list, 0.95)]]),
  )
}
const run = { photos, times }
export type Runs = typeof run
Object.assign(globalThis, { camera: run })
