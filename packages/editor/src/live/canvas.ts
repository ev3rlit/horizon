import type { ProjectDocument } from 'everlight-engine/modeling'
import { defaults, layout, read } from '../../../../examples/procedural-modeling/pickup/parameters'
import {
  lens,
  pivot,
  shots,
  type Exhibit,
  type Shot,
} from '../../../../examples/procedural-modeling/pickup/studio'
import { frameQueue } from '../../../../examples/procedural-modeling/pickup/queue'
import {
  connect,
  studioView,
  type Api,
  type Connection as Device,
  type Size,
} from '../../../../examples/procedural-modeling/pickup/viewport'
import { projection } from './projection'
import {
  motorcycleStudio,
  motorcycleLens,
} from '../../../../examples/procedural-modeling/motorcycle/studio'
import { follow, type Snapshot } from './client'

const lighting = new URL(
  '../../../../examples/procedural-modeling/rally/lighting/studio.rgba16f.gz',
  import.meta.url,
).href
const blank: Exhibit = {
  artifact: { revision: 0, meshes: [], instances: [], losses: [] },
  dimensions: layout(defaults),
}
type Studio = Awaited<ReturnType<typeof studioView>>
type Task = { snapshot: Snapshot; size: Size; device: number; camera: ReturnType<typeof lens> }
type Hooks = {
  read?: (s: Snapshot) => void
  present?: (doc: ProjectDocument, state: Snapshot) => void
  fault?: (e: unknown) => void
}

/** A read-only viewport. No tool, pointer, camera or keyboard listeners are mounted. */
export function viewCanvas(
  container: HTMLElement,
  api: Api,
  shot: Shot,
  hooks: Hooks = {},
  model: 'talus' | 'ember' = 'talus',
) {
  const createStudio = model === 'ember' ? motorcycleStudio : studioView
  let canvas: HTMLCanvasElement
  let latest: Snapshot | undefined
  let generation = 0,
    frame = 0,
    stopped = false
  const view = 'canvas-' + crypto.randomUUID()
  const mirror = projection()
  const report = (
    snapshot: Snapshot,
    phase: string,
    sequence: number,
    device: number,
    detail: object = {},
  ) => {
    if (stopped || generation !== device) return
    void client
      .execute({
        kind: 'display',
        view,
        phase,
        device,
        frame: sequence,
        inputVersion: snapshot.inputVersion,
        revision: snapshot.revision,
        ...detail,
      })
      .catch(problem)
  }
  function problem(e: unknown) {
    if (stopped) return
    hooks.fault?.(e)
    if (canvas) canvas.dataset.fault = String(e).slice(0, 240)
    console.error('Live Canvas', e)
  }
  const client = follow(
    'model',
    model,
    (snapshot) => {
      if (latest?.inputVersion === snapshot.inputVersion && latest?.writer === snapshot.writer) return
      latest = snapshot
      hooks.read?.(snapshot)
      request()
    },
    problem,
  )
  let active: ReturnType<typeof create> | undefined
  const resize = new ResizeObserver(() => request())
  function request() {
    if (!latest || stopped || !active || document.hidden) return
    const w = Math.max(2, container.clientWidth),
      h = Math.max(2, container.clientHeight)
    const factor = Math.min(devicePixelRatio, 1920 / w, 1200 / h)
    const size: Size = [Math.round(w * factor), Math.round(h * factor)]
    active.set({
      snapshot: latest,
      size,
      device: generation,
      camera:
        model === 'ember'
          ? motorcycleLens(shot, size[0] / size[1])
          : lens(shots[shot].eye, pivot(shot), size[0] / size[1]),
    })
  }
  function create(device: number) {
    const surface = document.createElement('canvas')
    canvas = surface
    surface.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none'
    surface.dataset.api = api
    container.replaceChildren(surface)
    let hardware: Device | undefined, studio: Studio | undefined
    let body: Exhibit = blank,
      doc: ProjectDocument | undefined
    let rendering: Snapshot | undefined
    const valid = () => !stopped && generation === device
    const trace = (phase: string, data: object) =>
      document.dispatchEvent(
        new CustomEvent('everlight:display', {
          bubbles: true,
          detail: { model, device, phase, time: performance.now(), ...data },
        }),
      )
    function fault(error: unknown) {
      if (!valid()) return
      problem(error)
      if (rendering)
        report(rendering, 'failed', ++frame, device, { message: String(error).slice(0, 240) })
    }
    const queue = frameQueue<Task>(async (task, sample, current) => {
      const { snapshot, size, camera } = task
      rendering = snapshot
      if (!valid() || document.hidden) return false
      const identity = { revision: snapshot.revision, inputVersion: snapshot.inputVersion }
      if (!sample) trace('prepare', identity)
      if (!hardware) {
        hardware = await connect(surface, api)
        if (!valid()) return false
        surface.dataset.adapter = hardware.adapter
        void hardware.device.lost.then(() => {
          if (valid()) void restart()
        })
      }
      if (!sample && snapshot.revision !== null) {
        try {
          doc = await mirror.update(snapshot, client)
        } catch (error) {
          // An interrupted read has no mutation to retry. The next subscribe supplies the latest snapshot.
          if (error instanceof Error && ['live.closed', 'live.disconnected'].includes(error.message))
            return false
          throw error
        }
        if (!doc || !valid()) return false
        body = doc.read().model
        hooks.present?.(doc, snapshot)
      }
      studio ??= await createStudio(hardware, lighting, body, camera, size, false)
      if (!valid() || document.hidden) return false
      const sequence = ++frame
      if (!sample) trace('prepared', { ...identity, frame: sequence })
      const paint = () =>
        studio!.frame(
          body,
          false,
          camera,
          size,
          sample === 0,
          () => valid() && !document.hidden,
          sample ? undefined : () => trace('submitted', { ...identity, frame: sequence }),
        )
      if (!sample && doc) {
        const displayed = await doc.present({
          view,
          device,
          displayRevision: sequence,
          quality: 'detail',
          submit: async (candidate) => ({
            value: candidate.artifact,
            confirmed: paint().then((n) => n ?? -1),
            release() {},
          }),
        })
        if (!valid() || document.hidden) return false
        read(displayed)
      } else if ((await paint()) === undefined) return false
      if (!valid()) return false
      if (!sample) {
        trace('device', { ...identity, frame: sequence })
        // Acknowledge only after the device and a visible display opportunity.
        requestAnimationFrame(() => {
          if (!valid() || document.hidden) return
          surface.dataset.revision = String(snapshot.revision)
          surface.dataset.device = String(device)
          surface.dataset.frame = String(sequence)
          surface.dataset.groups = String(snapshot.groups?.length ?? 0)
          surface.dataset.bed = String(snapshot.values?.bedLength ?? 0)
          surface.dataset.depth = String(snapshot.values?.bedDepth ?? 0)
          surface.dataset.phase = 'detail'
          delete surface.dataset.fault
          trace('visible', { ...identity, frame: sequence })
          report(snapshot, 'confirmed', sequence, device, { adapter: hardware!.adapter.slice(0, 160) })
        })
      }
      if (sample === 31) surface.dataset.phase = 'settled'
      return current() && sample < 31
    }, fault)
    return {
      set: queue.set,
      async dispose() {
        doc?.invalidate(view, device)
        await queue.stop()
        try {
          const memory = studio?.dispose()
          if (memory) trace('released', { memory })
        } finally {
          hardware?.device.dispose()
        }
      },
    }
  }
  async function restart() {
    const id = ++generation
    const prior = active
    active = undefined
    await prior?.dispose()
    if (stopped || generation !== id) return
    active = create(id)
    request()
  }
  resize.observe(container)
  document.addEventListener('visibilitychange', request)
  void restart()
  return {
    client,
    restart,
    async close() {
      if (stopped) return
      stopped = true
      resize.disconnect()
      document.removeEventListener('visibilitychange', request)
      try {
        await active?.dispose()
      } finally {
        mirror.close()
        client.close()
      }
    },
  }
}
