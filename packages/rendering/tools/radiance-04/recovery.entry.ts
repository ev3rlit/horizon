/** Browser-side handle accounting for controlled losses. */
import '../../tests/gpu/radiance-recovery.entry'
import type { Scope } from '../../tests/gpu/radiance-recovery.entry'
async function trackRecovery(api: string) {
  if (api !== 'webgpu' && api !== 'webgl2') throw Error('Unknown device')
  type Count = { created: number; released: number; invalidated: number; peak: number; live: number }
  const slots: Record<string, Count> = {}
  const checkpoints: { event: string; values: Record<string, Count> }[] = []
  const changes: (() => void)[] = []
  const objects = new Map<object, { owner: object; kind: string }>()
  function checkpoint(event: string) {
    checkpoints.push({ event, values: structuredClone(slots) })
  }
  function remove(object: object, reason: 'released' | 'invalidated') {
    const ref = objects.get(object)
    if (!ref) return
    const row = slots[ref.kind]
    row.live--
    row[reason]++
    objects.delete(object)
  }
  function invalidate(owner: object) {
    checkpoint('beforeLoss')
    for (const [obj, ref] of objects) if (ref.owner === owner) remove(obj, 'invalidated')
    checkpoint('afterLoss')
  }
  function wrap(
    proto: object,
    key: string,
    after: (owner: object, object: object, params: object[]) => void,
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, key)
    if (!descriptor || typeof descriptor.value !== 'function') throw Error('Unobservable API ' + key)
    Object.defineProperty(proto, key, {
      ...descriptor,
      value: function (this: object, ...args: object[]) {
        const result = Reflect.apply(descriptor.value, this, args)
        after(this, result as object, args)
        return result
      },
    })
    changes.push(() => Object.defineProperty(proto, key, descriptor))
  }
  function track(proto: object, kind: string, target?: object) {
    const row = (slots[kind] = { created: 0, released: 0, invalidated: 0, peak: 0, live: 0 })
    wrap(proto, 'create' + kind, (owner, item) => {
      if (!item) return
      objects.set(item, { owner, kind })
      row.created++
      row.peak = Math.max(row.peak, ++row.live)
    })
    if (target) wrap(target, 'destroy', (item) => remove(item, 'released'))
    else wrap(proto, 'delete' + kind, (_, __, args) => remove(args[0], 'released'))
  }
  const lost = (e: Event) => {
    const owner = Array.from(objects.values()).find(
      (x) => (x.owner as WebGL2RenderingContext).canvas === e.target,
    )?.owner
    if (owner) invalidate(owner)
  }
  try {
    if (api === 'webgpu') {
      track(GPUDevice.prototype, 'Buffer', GPUBuffer.prototype)
      track(GPUDevice.prototype, 'Texture', GPUTexture.prototype)
      wrap(GPUDevice.prototype, 'destroy', invalidate)
    } else {
      const gl = WebGL2RenderingContext.prototype
      for (const kind of ['Texture', 'Buffer', 'Framebuffer', 'Renderbuffer']) track(gl, kind)
      document.addEventListener('webglcontextlost', lost, true)
    }
    const scope = globalThis as unknown as Scope
    const screen = await scope.recoverScreen(api)
    checkpoint('disposed')
    return { screen, checkpoints }
  } finally {
    document.removeEventListener('webglcontextlost', lost, true)
    changes.reverse().forEach((undo) => undo())
    objects.clear()
  }
}
export type RecoveryHost = { trackRecovery: typeof trackRecovery }
;(globalThis as unknown as RecoveryHost).trackRecovery = trackRecovery
