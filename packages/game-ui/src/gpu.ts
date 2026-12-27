/** @module Device-backed HUD and world-panel drawing with view-local input ownership. */
import type { UIFrame, UIItem } from './frame.js'
import { mountElements, type UIOptions } from './dom.js'
import { glSurface } from './gpu-gl.js'
import { nativeSurface } from './gpu-native.js'
import { packets, type SurfaceOptions } from './gpu-packet.js'
import {
  displayInput,
  hitPanel,
  sameFrame,
  type Ray,
  type DisplayRecord,
  type WorldLayer,
} from './spatial.js'
import { validateFrame } from './web-elements.js'

export * from './spatial.js'
export { worldInput } from './world-input.js'
export type { UIFrame, UIItem, SurfaceOptions }
export type Backend = 'webgpu' | 'webgl2'
export type SurfaceReceipt = Omit<DisplayRecord, 'submission' | 'outputExtent'>

/** Open a private canvas on the requested backend. Device completion and display are separate events. */
export async function createGPU(
  canvas: HTMLCanvasElement,
  backend: Backend,
  options: SurfaceOptions = {},
) {
  const batch = packets(options)
  const input = displayInput()
  let closed = false,
    lost = false,
    submission = 0
  let running: Promise<unknown> | undefined
  let current: { frame: UIFrame; world: WorldLayer } | undefined
  let revision = 0
  function invalidate() {
    revision++
    input.invalidate()
    current = undefined
  }
  function loss(reason: string) {
    if (lost || closed) return
    lost = true
    invalidate()
    options.onLoss?.(reason)
  }
  const config = { ...options, onLoss: loss }
  if (backend !== 'webgpu' && backend !== 'webgl2') throw Error('ui.unsupported.gpu')
  const device = await (backend === 'webgpu' ? nativeSurface(canvas, config) : glSurface(canvas, config))
  const fonts = canvas.ownerDocument.fonts
  fonts?.addEventListener('loadingdone', batch.clear)
  const counters = { frames: 0, draws: 0, glyphs: 0, uploadBytes: 0 }
  async function draw(frame: UIFrame, world?: WorldLayer) {
    if (closed || lost) throw Error('ui.gpu.lost')
    if (running) throw Error('ui.gpu.busy')
    const start = performance.now()
    validateFrame(frame)
    const snapshot = structuredClone(frame)
    const layer = world && structuredClone(world)
    // A non-finite texture sample has implementation-specific shader semantics. Use an
    // explicit out-of-range value so missing depth is rejected on both devices.
    if (layer?.depth) {
      const values = layer.depth.values
      for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) values[i] = 2
    }
    const packet = batch.build(snapshot, layer)
    const prepareMs = performance.now() - start
    const seq = ++submission
    const epoch = revision
    const width = canvas.width,
      height = canvas.height
    const work = device.submit(packet)
    running = work
    try {
      const costs = await work
      if (closed || lost || epoch !== revision) throw Error('ui.gpu.stale')
      counters.frames++
      counters.draws += costs.draws
      counters.uploadBytes += costs.uploadBytes
      counters.glyphs = batch.glyphs
      return {
        submission: seq,
        backend,
        adapter: device.adapter,
        prepareMs,
        ...costs,
        glyphs: batch.glyphs,
        /** Call after the host confirms this exact frame was shown. */
        present(record: SurfaceReceipt) {
          if (
            closed ||
            lost ||
            epoch !== revision ||
            seq !== submission ||
            canvas.width !== width ||
            canvas.height !== height ||
            (layer && !sameFrame(record, layer.view))
          )
            return false
          if (!input.confirm({ ...record, submission: seq, outputExtent: [width, height] })) return false
          current = layer ? { frame: snapshot, world: layer } : undefined
          return true
        },
      }
    } catch (error) {
      invalidate()
      throw error
    } finally {
      running = undefined
    }
  }
  return {
    backend,
    adapter: device.adapter,
    counters,
    draw,
    invalidate,
    get displayed() {
      return input.current
    },
    /** Capture the actual panel hit and revalidate the target after asynchronous depth confirmation. */
    pick(pointer: number, record: DisplayRecord, ray: Ray) {
      if (!current || record !== input.current) return
      const target = hitPanel(current.frame, current.world, ray)
      if (!target) return
      const consume = input.begin(pointer, record)
      if (!consume) return
      const hit = structuredClone(target)
      return {
        ...hit,
        confirm: (visible: boolean, authorize: (item: UIItem) => boolean) =>
          consume(() => visible && authorize(structuredClone(target.item))),
      }
    },
    cancel: input.cancel,
    async dispose() {
      if (closed) return
      closed = true
      invalidate()
      fonts?.removeEventListener('loadingdone', batch.clear)
      try {
        await running
      } finally {
        device.close()
        batch.clear()
      }
    },
  }
}

/** Attach the DOM accessibility and editing host to an independently drawn GPU HUD. */
export async function mountGPU(
  canvas: HTMLCanvasElement,
  backend: Backend,
  options: SurfaceOptions & UIOptions = {},
) {
  const parent = canvas.parentElement
  if (!parent) throw Error('ui.detached')
  const original = {
    width: canvas.style.width,
    height: canvas.style.height,
    hidden: canvas.getAttribute('aria-hidden'),
  }
  const wrapper = canvas.ownerDocument.createElement('div')
  wrapper.style.position = 'relative'
  let disposed = false

  let recovering = false
  let ready = true
  const host = mountElements(
    wrapper,
    { ...options, authorize: (item) => ready && (options.authorize?.(item) ?? true) },
    true,
  )
  function suspend() {
    ready = false
    host.invalidate()
    host.element.inert = true
    host.element.hidden = true
  }
  function open() {
    return createGPU(canvas, backend, {
      ...options,
      onLoss(reason) {
        suspend()
        options.onLoss?.(reason)
      },
    })
  }
  let surface = await open().catch((error) => {
    host.dispose()
    throw error
  })
  parent.insertBefore(wrapper, canvas)
  wrapper.prepend(canvas)
  canvas.setAttribute('aria-hidden', 'true')
  host.element.style.inset = '0'
  let revision = 0,
    generation = 1
  let last: UIFrame | undefined
  let updating = false
  async function paint(frame: UIFrame) {
    if (disposed) throw Error('ui.closed')
    if (updating) throw Error('ui.gpu.busy')
    const snapshot = structuredClone(frame)
    validateFrame(snapshot)
    const owner = surface
    updating = true
    try {
      // Invalidate held actions before the asynchronous device upload. Changes in
      // paint alone must neither cancel an activation nor reset an IME draft.
      const changed = new Map(snapshot.items.map((item) => [item.key, item]))
      if (
        last?.items.findLast((i) => i.role === 'dialog')?.key !==
        snapshot.items.findLast((i) => i.role === 'dialog')?.key
      )
        host.invalidate()
      for (const previous of last?.items ?? []) {
        const next = changed.get(previous.key)
        if (
          previous.action &&
          (!next ||
            next.generation !== previous.generation ||
            next.action !== previous.action ||
            next.disabled !== previous.disabled ||
            next.role !== previous.role ||
            next.modal !== previous.modal ||
            (previous.role === 'button' && next.value !== previous.value))
        )
          host.invalidate(previous.key)
      }
      const result = await owner.draw({
        ...snapshot,
        items: snapshot.items.filter((item) => item.kind !== 'control' && !item.action),
      })
      const view = canvas.ownerDocument.defaultView
      if (view) await new Promise<void>((resolve) => view.requestAnimationFrame(() => resolve()))
      if (disposed || owner !== surface) throw Error('ui.gpu.stale')
      const epoch = ++revision
      if (
        !result.present({
          run: 'hud',
          generation,
          view: 'canvas',
          frame: epoch,
          inputStamp: epoch,
          sourceRevision: epoch,
          layoutRevision: epoch,
          scale: canvas.width / snapshot.width,
        })
      )
        throw Error('ui.gpu.stale')
      wrapper.style.width = canvas.style.width = snapshot.width + 'px'
      wrapper.style.height = canvas.style.height = snapshot.height + 'px'
      host.update(snapshot)
      host.element.hidden = false
      host.element.inert = false
      last = snapshot
      ready = true
      return result
    } finally {
      updating = false
    }
  }
  return {
    ...host,
    get surface() {
      return surface
    },
    update(frame: UIFrame) {
      if (recovering) throw Error('ui.gpu.busy')
      return paint(frame)
    },
    /** Recreate device resources using a newly authorized frame. Pending commands are never replayed. */
    async recover(frame: UIFrame) {
      if (disposed) throw Error('ui.closed')
      if (recovering || updating) throw Error('ui.gpu.busy')
      validateFrame(frame)
      recovering = true
      suspend()
      try {
        await surface.dispose().catch(() => undefined)
        const next = await open()
        if (disposed) {
          await next.dispose()
          throw Error('ui.closed')
        }
        surface = next
        generation++
        return await paint(frame)
      } finally {
        recovering = false
      }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      host.dispose()
      canvas.style.width = original.width
      canvas.style.height = original.height
      if (original.hidden === null) canvas.removeAttribute('aria-hidden')
      else canvas.setAttribute('aria-hidden', original.hidden)
      if (canvas.parentElement === wrapper) wrapper.replaceWith(canvas)
      else wrapper.remove()
      await surface.dispose()
    },
  }
}
