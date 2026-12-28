import { loadPickup, projectTruck } from './declarative'
import { pivot, lens, shots, type Shot } from './studio'
import { connect, studioView, type Api, type Connection } from './viewport'
import {
  defaults,
  presets,
  parameters,
  controls,
  bounds,
  edit,
  type Key,
  type Values,
} from './parameters'

const canvas = document.querySelector('canvas')!
document.body.style.margin = '0'
canvas.style.display = 'block'
let device: Connection, view: Awaited<ReturnType<typeof studioView>>
const assembly = projectTruck(await loadPickup())
const size = [innerWidth, innerHeight] as const
// Fixed detail cameras, in metres. They do not follow the current values.
const details = {
  wheel: { eye: [3.5, 0.88, 2.79], target: [0.83, 0.45, 1.75] },
  pillar: { eye: [3.22, 1.7, 2.23], target: [0.78, 1.45, 0.66] },
  wiper: { eye: [1.27, 2.33, -3.6], target: [0.13, 1.32, -1.14] },
  bed: { eye: [2.23, 3.9, 4.62], target: [0, 1.04, 1.87] },
} as const
type View = Shot | keyof typeof details
function camera(shot: View) {
  const aspect = size[0] / size[1]
  if (Object.hasOwn(details, shot)) {
    const { eye, target } = details[shot as keyof typeof details]
    return lens([...eye], [...target], aspect)
  }
  const standard = shot as Shot
  return lens(shots[standard].eye, pivot(standard), aspect)
}
let body = assembly.evaluate(defaults),
  cam = camera('rear')
let lost: string | undefined
let matte = true
function guard() {
  if (lost !== undefined) throw Error('Device lost ' + lost)
}
export function selection(name: string): { shot: View; matte: boolean; values: Values } {
  const [s, finish = 'clay', preset = '0'] = name.split('-')
  if (
    Object.hasOwn(shots, s) &&
    (finish === 'min' || finish === 'max') &&
    Object.hasOwn(controls, preset)
  ) {
    const key = preset as Key
    return { shot: s as Shot, matte: true, values: edit(defaults, key, bounds(key, defaults)[finish]) }
  }
  if ((!Object.hasOwn(shots, s) && !Object.hasOwn(details, s)) || !['clay', 'paint'].includes(finish))
    throw Error('Unsupported shot ' + name)
  const values = preset === 'long' ? { ...defaults, bedLength: 2080 } : presets[Number(preset)]?.values
  return { shot: s as View, matte: finish === 'clay', values: parameters.parse(values) }
}
const review = {
  async probe(api: Api) {
    device = await connect(canvas, api)
    void device.device.lost.then((reason) => {
      lost = String(reason)
    })
    return device.adapter
  },
  async open() {
    view = await studioView(device, '/lighting/studio.rgba16f.gz', body, cam, size)
    guard()
    return view.digest
  },
  async cut(name: string) {
    guard()
    const input = selection(name)
    cam = camera(input.shot)
    matte = input.matte
    const next = assembly.evaluate(input.values)
    if (next.artifact.revision !== body.artifact.revision) body = next
    return {
      name,
      matte,
      cam,
      input: input.values,
      revision: body.artifact.revision,
      instances: body.artifact.instances.length,
      vertices: body.artifact.meshes.reduce((n, m) => n + m.positions.length / 3, 0),
    }
  },
  async render(cut: boolean) {
    guard()
    const frame = await view.frame(body, matte, cam, size, cut)
    guard()
    return frame
  },
  close() {
    guard()
    assembly.dispose()
    const report = view.dispose()
    device.device.dispose()
    return report
  },
}
Object.assign(globalThis, { review })
