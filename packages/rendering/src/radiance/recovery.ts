/** Rebuild a Field view on device loss without advancing its simulation. */
import { EngineFault } from '../engine'
import { createRenderer } from '../host/renderer'
import { sceneHost } from '../host/scene'
import type { FrameInput, HostModule, Renderer, ViewOptions } from '../host/types'
import { fault } from '../ir/fault'

type Device = Renderer['device']

/** The factory must return a fresh device on the same canvas. The session owns
 * each device and the renderer. The caller owns the pinned Field source.
 * A completion is publishable only while its guard still succeeds. */
export async function openFieldView<Source>(
  open: (loss?: string) => Promise<Device>,
  options: ViewOptions,
  pass: { host: HostModule; output: string; guard: (source: Source) => void },
) {
  let owned = await open()
  let closed = false
  let replacing: Promise<Device> | undefined
  function check() {
    if (closed) throw RangeError('Field view closed')
  }
  async function replace(reason: string) {
    const previous = owned
    try {
      const next = await open(reason)
      if (closed || next === previous || next.capabilities.backend !== previous.capabilities.backend) {
        if (next !== previous) next.dispose()
        throw RangeError('Incompatible replacement device')
      }
      owned = next
      return next
    } finally {
      previous.dispose()
    }
  }
  let renderer: Renderer
  try {
    renderer = createRenderer({
      device: owned,
      modules: [sceneHost(), pass.host],
      recover: (reason) => (replacing = replace(reason)),
    })
  } catch (error) {
    owned.dispose()
    throw error
  }
  function dispose() {
    if (closed) return
    closed = true
    renderer.dispose()
    owned.dispose()
  }
  try {
    const view = await renderer.view(options)
    async function ready() {
      check()
      while (replacing) {
        const pending = replacing
        await pending
        check()
        // createRenderer installs the replacement and starts view.revive()
        // before this continuation. An empty update waits for its plan.
        await view.update({})
        check()
        if (replacing === pending) replacing = undefined
      }
    }
    async function capture(source: Source, input: FrameInput, { replay = false } = {}) {
      for (let attempt = 0; ; attempt++) {
        check()
        if (replacing) await ready()
        pass.guard(source)
        const device = renderer.device
        const generation = view.deviceGeneration
        function guard() {
          check()
          if (replacing || device !== renderer.device || generation !== view.deviceGeneration)
            throw fault('deviceLost', [], 'Field readback belongs to a previous device')
          pass.guard(source)
        }
        try {
          view.render(input)
          const pixels = await view.capture(pass.output)
          guard()
          return { pixels, generation, guard }
        } catch (error) {
          if (closed || !replay || attempt > 0) throw error
          if (!replacing && device === renderer.device) {
            if (!(error instanceof EngineFault && error.data.code === 'render.deviceLost')) throw error
            await device.lost
          }
          // Retry at most once, using the exact same input and authority.
          // An intervening edit or revocation fails the next guard.
        }
      }
    }
    return Object.freeze({
      view,
      get device() {
        return renderer.device
      },
      ready,
      capture,
      dispose,
    })
  } catch (error) {
    dispose()
    throw error
  }
}
