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
const camera = (shot: Shot) => lens(shots[shot].eye, pivot(shot), size[0] / size[1])
let body = assembly.evaluate(defaults),
  cam = camera('rear')
let lost: string | undefined
let matte = true
function guard() {
  if (lost !== undefined) throw Error('Device lost ' + lost)
}
export function selection(name: string): { shot: Shot; matte: boolean; values: Values } {
  const [s, finish = 'clay', preset = '0'] = name.split('-')
  if (
    Object.hasOwn(shots, s) &&
    (finish === 'min' || finish === 'max') &&
    Object.hasOwn(controls, preset)
  ) {
    const key = preset as Key
    return { shot: s as Shot, matte: true, values: edit(defaults, key, bounds(key, defaults)[finish]) }
  }
  if (!Object.hasOwn(shots, s) || !['clay', 'paint'].includes(finish))
    throw Error('Unsupported shot ' + name)
  const values = preset === 'long' ? { ...defaults, bedLength: 2080 } : presets[Number(preset)]?.values
  return { shot: s as Shot, matte: finish === 'clay', values: parameters.parse(values) }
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
