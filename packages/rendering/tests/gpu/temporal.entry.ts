/** Films of the temporal resolve and what can be measured in them. */
import type { temporalResolve } from '../../src/features'
import type { Vec3 } from '../../src/host'
import {
  detail,
  develop,
  error,
  flicker,
  open,
  pack,
  picture,
  shot,
  type Backend,
  type Box,
  type Moment,
  type Picture,
  type Shot,
  type Size,
} from './temporal.kit'
import {
  driftWorld,
  hardWorld,
  levels,
  levelView,
  levelWorld,
  moved,
  plain,
  probes,
  redAt,
  temporal,
  turn,
  veil,
  view,
  walk,
} from './temporal.world'

const size: Size = [480, 270]
/** What moves in a film, by frame. */
const paths = {
  still: () => ({}),
  /** The camera walks sideways: a quarter of a pixel per frame at the fence. */
  slow: (i) => ({ camera: view([i * 0.006, 1.7, 7], [i * 0.006, 1.2, -4]) }),
  /** It turns by about 6 pixels per frame. */
  turn: (i) => {
    const angle = (i - 40) * 0.0105
    return { camera: view([0, 1.7, 7], [Math.sin(angle) * 11, 1.2, 7 - Math.cos(angle) * 11]) }
  },
  /** The red ball crosses the picture by 7 pixels per frame. */
  ball: (i) => ({ world: moved({ red: [-3.4 + i * 0.12, 0.5, 0.5] as Vec3 }, i) }),
  /** The camera jumps away and back. */
  cut: (i) => (i < 20 ? { camera: view([3, 3, 2], [3, 0, -4]) } : { camera: view(), cut: i === 20 }),
  restart: (i) => ({ cut: i === 20 }),
  /** The ratio of the render size goes up and down by frame. */
  dynamic: (i) => ({ scale: [8 + Math.round(3 * Math.sin(i * 0.7)), 12] as Size }),
} satisfies Record<string, (i: number) => Moment>

const boxes = {
  all: undefined,
  wires: [0, 60, 480, 50],
  /** Where the red ball has been. */
  trail: [90, 150, 140, 60],
} satisfies Record<string, Box | undefined>

export type Job = Readonly<{
  path: keyof typeof paths
  /** Without options the plain resolve makes the picture. */
  options?: Parameters<typeof temporalResolve>[0]
  scale?: Size
  /** Frames whose picture is judged. */
  moments?: readonly number[]
  /** Pictures up to the last moment that the flicker is the mean of. */
  steady?: number
}>
export type Numbers = Record<keyof typeof boxes | 'detail' | 'wanted' | 'flicker', number>
export type Found = Readonly<{
  numbers: Record<string, Numbers>
  images: Record<string, Shot>
  references: Record<string, Shot>
}>

/** Runs films and compares them with pictures of 36 samples per pixel. The references may come from
 * an earlier run, because no resolve has a part in them. */
async function films(
  backend: Backend,
  jobs: Readonly<Record<string, Job>>,
  known: Readonly<Record<string, Shot>> = {},
): Promise<Found> {
  const { film, close } = await open(backend)
  const references: Record<string, Shot> = { ...known }
  const images: Record<string, Shot> = {}
  const numbers: Record<string, Numbers> = {}
  const base = { world: hardWorld(), camera: view(), size }
  for (const [name, { path, options, scale, moments = [40], steady = 0 }] of Object.entries(jobs)) {
    const at: (i: number) => Moment = paths[path]
    const last = Math.max(...moments)
    const found = await film({
      ...base,
      document: options ? temporal(options) : plain(),
      at,
      scale: scale ?? [1, 1],
      frames: last + 1,
      keep: (i) => moments.includes(i) || i > last - steady,
    })
    const pictures = found.map((item) => develop(item))
    const shown = pictures.slice(-moments.length)
    const kept = [...new Set([...moments, ...Array.from({ length: steady }, (_, i) => last - i)])]
    kept.sort((a, b) => a - b)
    for (const moment of moments) {
      const key = `${path} ${moment}`
      if (!references[key]) {
        const [large] = await film({
          ...base,
          document: plain(),
          size: [size[0] * 6, size[1] * 6],
          at: () => ({ ...at(moment), scale: [1, 1] }),
          frames: 1,
        })
        references[key] = shot(develop(large, 6))
      }
      const wanted: Picture = picture(references[key])
      const own = steady ? pictures[kept.indexOf(moment)] : shown[moments.indexOf(moment)]
      const label = moments.length > 1 ? `${name} ${moment}` : name
      images[label] = shot(own)
      numbers[label] = {
        all: error(own, wanted),
        wires: error(own, wanted, boxes.wires),
        trail: error(own, wanted, boxes.trail),
        detail: detail(own),
        wanted: detail(wanted),
        flicker: steady ? flicker(pictures.slice(-steady)) : 0,
      }
    }
  }
  close()
  return { numbers, images, references }
}
/** Weights, movement and signals that no picture shows directly. */
async function parts(backend: Backend): Promise<Record<string, Shot>> {
  const { film, close, device } = await open(backend)
  if (device.capabilities.backend !== backend) throw Error(`This is ${device.capabilities.backend}.`)
  const found: Record<string, Shot> = {}
  const base = { world: hardWorld(), camera: view(), size, frames: 17 }
  const add = async (name: string, change: Partial<Parameters<typeof film>[0]>) => {
    const [shown] = await film({ ...base, document: probes(), ...change })
    found[name] = pack(shown)
  }
  // Two frames are enough for the movement of one.
  const two = { frames: 2, resource: 'test.moving' }
  await add('walk', { ...two, at: walk })
  await add('turn', { ...two, at: turn })
  await add('ball', { ...two, at: (i) => ({ world: moved({ red: redAt(i) }, i) }) })
  await add('drift', { ...two, world: driftWorld() })
  await add('signal', { resource: 'test.mean' })
  await add('known', { resource: 'test.mean.known' })
  await add('known ball', {
    ...{ resource: 'test.mean.known', at: (i) => ({ world: moved({ red: redAt(i) }, i) }) },
  })
  await add('weight', { resource: 'temporal.color', document: temporal({}, veil) })
  // ISO alone changes nothing but how colours are weighed.
  const film20 = { resource: 'scene.resolved', document: temporal(), frames: 20 }
  await add('steady light', film20)
  await add('changed light', {
    ...film20,
    at: (i) => (i === 14 ? { camera: { ...view(), iso: 400 } } : {}),
  })
  // Geometry in the middle of a slow change between its levels.
  const fading = (resolve: 'plain' | 'temporal', transition: number) => ({
    ...{ document: levels(resolve, transition), world: levelWorld(), resource: 'scene.resolved' },
    ...{ frames: 40, at: (i: number) => ({ camera: levelView(i < 2 ? 6 : 12) }) },
  })
  for (const resolve of ['plain', 'temporal'] as const) {
    found[`${resolve} level`] = shot(develop((await film({ ...base, ...fading(resolve, 0) }))[0]))
    found[`${resolve} fade`] = shot(develop((await film({ ...base, ...fading(resolve, 1.2) }))[0]))
  }
  close()
  return found
}
/** Median and 95th percentile of the time of each pass of the resolve, ms. */
async function times(backend: Backend, shown: Size, scale: Size) {
  const { device, view: make, close } = await open(backend)
  const camera = view()
  const item = await make({
    ...{ document: temporal(), world: hardWorld(), camera, size: shown, scale, frames: 0 },
  })
  const all: Record<string, number[]> = {}
  for (let i = 0; i < 120; i++) {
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
      .filter(([label]) => label.startsWith('temporal.'))
      .map(([label, list]) => [label, [at(list, 0.5), at(list, 0.95)]]),
  )
}
const run = { films, parts, times }
export type Runs = typeof run
Object.assign(globalThis, { temporal: run })
