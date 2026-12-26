import type { Device } from '../../packages/rendering/src/device/types'
import { createRenderer } from '../../packages/rendering/src/host'
import { cameraFor, inspection, size, worldFor, type Subject, type Pose } from './verify-scene'

type Handle = Parameters<Device['release']>[0]

// Count the host's actual allocations, including those made for both consumers.
function audit(device: Device) {
  const live = new Map<Handle, string>()
  let allocated = 0
  let released = 0
  function track<T extends Handle>(h: T, label: string) {
    if (live.has(h)) throw Error('Duplicate allocation: ' + label)
    live.set(h, label)
    allocated++
    return h
  }
  const hooks: Pick<Device, 'createTexture' | 'createBuffer' | 'createPipeline' | 'release'> = {
    createTexture: (desc) => track(device.createTexture(desc), desc.label),
    createBuffer: (desc) => track(device.createBuffer(desc), desc.label),
    createPipeline: async (desc) => track(await device.createPipeline(desc), desc.program.label),
    release(h) {
      if (!live.delete(h)) throw Error('Double or unowned release')
      device.release(h)
      released++
    },
  }
  const wrapped: Device = Object.create(device)
  for (const [name, value] of Object.entries(hooks)) Object.defineProperty(wrapped, name, { value })
  function mesh() {
    return [...live].filter(([, label]) => label === 'scene.vertices' || label === 'scene.indices')
  }
  return {
    wrapped,
    mesh,
    finish() {
      if (live.size) throw Error('Leaked handles: ' + [...live.values()].join(', '))
      return { allocated, released, remaining: live.size }
    },
  }
}

export async function startView(device: Device, subject: Subject) {
  const log = audit(device)
  const renderer = createRenderer({ device: log.wrapped })
  const world = await worldFor(subject)
  const options = {
    world,
    document: inspection,
    size,
    camera: cameraFor(subject, 'still'),
    jitter: false,
  }
  const first = await renderer.view({ ...options, id: 'reference' })
  first.render({ time: 0, delta: 1 / 60 })
  await device.idle()
  const initial = log.mesh()
  if (new Set(initial.map(([, label]) => label)).size !== 2 || initial.length !== 2)
    throw Error('Missing or duplicated mesh buffers')
  const requireShared = () => {
    const current = log.mesh()
    if (current.length !== initial.length || !initial.every(([h]) => current.some(([x]) => x === h)))
      throw Error('Shared mesh buffers replaced or released too early')
  }
  const view = await renderer.view({ ...options, id: 'inspection' })
  let index = 0
  return {
    async draw(pose: Pose) {
      const camera = cameraFor(subject, pose)
      await view.update({ camera })
      view.render({ time: index / 60, delta: 1 / 60 })
      await device.idle()
      requireShared()
      if (index++ === 0) {
        first.dispose()
        requireShared()
      }
      const { frame, execution } = view.inspect()
      if (!execution.submitted) throw Error('Missing frame submission')
      return {
        subject,
        pose,
        camera,
        frame,
        revision: world.revision,
        draws: world.instances.length,
        meshes: world.meshes.length,
      }
    },
    finish() {
      view.dispose()
      if (log.mesh().length) throw Error('Shared buffers retained after last view')
      renderer.dispose()
      return { subject, shared: initial.map(([, label]) => label), ...log.finish() }
    },
  }
}
