import { walkingClock } from '../../../../examples/procedural-modeling/castella/walk'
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
import { previewProjection, projection } from './projection'
import {
  motorcycleStudio,
  motorcyclePivot,
  isDetailShot,
  type DetailShot,
  motorcycleLens,
} from '../../../../examples/procedural-modeling/motorcycle/studio'
import { follow, sameDisplay, type Snapshot } from './client'
import { localOrbit } from './orbit'
import {
  castellaLens,
  castellaStudio,
  castellaPivot,
} from '../../../../examples/procedural-modeling/castella/studio'
import type { LiveModel } from './models'

const lighting = new URL(
  '../../../../examples/procedural-modeling/rally/lighting/studio.rgba16f.gz',
  import.meta.url,
).href
const blank: Exhibit = {
  artifact: { revision: 0, meshes: [], instances: [], losses: [] },
  dimensions: layout(defaults),
}
type Studio = Awaited<ReturnType<typeof studioView>>
type Task = {
  free: boolean
  snapshot: Snapshot
  size: Size
  device: number
  camera: ReturnType<typeof lens>
}
type Hooks = {
  grow?: boolean
  hold?: number
  read?: (s: Snapshot) => void
  present?: (doc: ProjectDocument, state: Snapshot) => void
  fault?: (e: unknown) => void
}

type LiveShot = Shot | DetailShot | 'face'
const exhibits = {
  talus: {
    studio: studioView,
    center: (shot: LiveShot) => pivot(shot === 'face' || isDetailShot(shot) ? 'side' : shot),
    camera(shot: LiveShot, aspect: number) {
      const view = shot === 'face' || isDetailShot(shot) ? 'side' : shot
      return lens(shots[view].eye, pivot(view), aspect)
    },
  },
  ember: {
    studio: motorcycleStudio,
    center: (shot: LiveShot) => motorcyclePivot(shot === 'face' ? 'side' : shot),
    camera: (shot: LiveShot, aspect: number) => motorcycleLens(shot === 'face' ? 'side' : shot, aspect),
  },
  castella: { studio: castellaStudio, center: castellaPivot, camera: castellaLens },
}

export function liveShot(model: LiveModel, shot: string | null) {
  if (model === 'ember' && isDetailShot(shot)) return shot
  if (model === 'castella' && shot === 'face') return shot
  return shot === 'front' || shot === 'box' ? shot : 'side'
}

/** Viewing gestures are local to each viewport and never edit the model. */
export function viewCanvas(
  container: HTMLElement,
  api: Api,
  shot: LiveShot,
  hooks: Hooks = {},
  model: LiveModel = 'talus',
  play = true,
  walk = false,
) {
  const { studio: createStudio, camera, center } = exhibits[model]
  const growth =
    hooks.grow && model === 'castella'
      ? import('../../../../examples/procedural-modeling/castella/film.ts')
      : undefined
  let motionStart: number | undefined
  const stride = play && walk && model === 'castella' ? walkingClock() : undefined
  let hold = growth ? hooks.hold : undefined
  const elapsed = () => {
    if (hold !== undefined) return hold
    const now = Number(document.timeline.currentTime ?? performance.now())
    return (now - (motionStart ??= now)) / 1000
  }
  function toggleWalk(event: KeyboardEvent) {
    if (
      (!stride && !growth) ||
      event.code !== 'Space' ||
      event.repeat ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey ||
      event.shiftKey
    )
      return
    if (event.target !== document.body && event.target !== container) return
    event.preventDefault()
    if (stride) stride.toggle(elapsed())
    else if (hold === undefined) hold = elapsed()
    else {
      motionStart = Number(document.timeline.currentTime ?? performance.now()) - 1000 * hold
      hold = undefined
    }
  }
  if (stride || growth) document.addEventListener('keydown', toggleWalk)
  const orbit = localOrbit(container, camera(shot, 1), center(shot), request)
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
    if (stopped || generation !== device || latest !== snapshot) return
    void client
      .execute({
        kind: 'display',
        view,
        phase,
        device,
        frame: sequence,
        inputVersion: snapshot.inputVersion,
        revision: snapshot.revision,
        previewId: snapshot.progress?.previewId,
        ...detail,
      })
      .catch(problem)
  }
  function problem(e: unknown) {
    if (stopped) return
    if (e instanceof Error && ['live.disconnected', 'live.denied', 'live.target'].includes(e.message)) {
      // An old ticket cannot authorize continued presentation of an unpublished candidate.
      if (canvas && (latest?.progress?.previewId || canvas.dataset.previewId))
        canvas.style.visibility = 'hidden'
      latest = undefined
    }
    hooks.fault?.(e)
    if (canvas) canvas.dataset.fault = String(e).slice(0, 240)
    console.error('Live Canvas', e)
  }
  const client = follow(
    'model',
    model,
    (snapshot) => {
      if (sameDisplay(latest, snapshot)) return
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
    const aspect = size[0] / size[1],
      home = camera(shot, aspect)
    const pose = orbit.camera(home, aspect)
    active.set({
      free: pose !== home,
      snapshot: latest,
      size,
      device: generation,
      camera: pose,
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
      doc: ProjectDocument | undefined,
      groups = 0
    let lensFrame: { time: number; aspect: number; neck: number; camera: Task['camera'] } | undefined
    let digest: string | undefined
    let displayedSnapshot: Snapshot | undefined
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
      const { snapshot, size } = task
      rendering = snapshot
      const local = snapshot === displayedSnapshot
      // Finish the first presentation of a revision even during a continuous
      // drag. Only a newer model or a lost view can supersede that submission.
      const sameModel = () => valid() && latest === snapshot && !document.hidden
      const visible = () => sameModel() && ((!local && !sample) || current())
      if (!visible()) return false
      const previewId = snapshot.progress?.previewId
      const identity = { revision: snapshot.revision, inputVersion: snapshot.inputVersion, previewId }
      if (!sample && !local) trace('prepare', identity)
      if (!hardware) {
        hardware = await connect(surface, api)
        if (!valid()) return false
        surface.dataset.adapter = hardware.adapter
        void hardware.device.lost.then(() => {
          if (valid()) void restart()
        })
      }
      if (!sample && !local) {
        try {
          if (!visible()) return false
          // The editor controls always refer to the committed document, even on first connect.
          if (snapshot.revision !== null && (!previewId || hooks.present)) {
            const confirmed = await mirror.update(snapshot, client)
            if (!confirmed || !visible()) return false
            doc = confirmed
            hooks.present?.(doc, snapshot)
          }
          if (previewId) {
            const candidate = await previewProjection(snapshot, client, visible)
            if (!candidate || !visible()) return false
            digest = candidate.source.digest
            body = candidate.model
            groups = candidate.groups
          } else {
            digest = snapshot.digest
            body = snapshot.revision === null ? blank : doc!.read().model
            groups = snapshot.groups?.length ?? 0
          }
        } catch (error) {
          if (!visible()) return false
          // An interrupted read has no mutation to retry. The next subscribe supplies the latest snapshot.
          if (
            error instanceof Error &&
            ['live.closed', 'live.disconnected', 'live.stale'].includes(error.message)
          )
            return false
          if (previewId) {
            fault(error)
            return false
          }
          throw error
        }
      }
      const film = growth && (await growth)
      if (!visible()) return false
      studio ??= await (film?.growthStudio ?? createStudio)(
        hardware,
        lighting,
        body,
        task.camera,
        size,
        false,
      )
      if (!visible()) return false
      // A viewer's clock survives camera gestures and document revisions.
      // Use elapsed time, independent of frame rate and GPU completion.
      const seconds = play ? elapsed() : undefined
      let camera = task.camera
      if (film && !task.free) {
        const time = seconds ?? 0,
          aspect = size[0] / size[1],
          neck = body.dimensions.neckLength
        // A held exposure must keep the camera identity so jitter can settle and the GPU can idle.
        if (
          !lensFrame ||
          time !== lensFrame.time ||
          aspect !== lensFrame.aspect ||
          neck !== lensFrame.neck
        )
          lensFrame = {
            time,
            aspect,
            neck,
            camera: (shot === 'face' ? film.portraitLens : film.growthLens)(time, aspect, neck),
          }
        camera = lensFrame.camera
      }
      const travel = seconds === undefined ? undefined : stride?.read(seconds)
      if (stride && seconds !== undefined) {
        const action = stride.standing(seconds) ? 'stand' : 'walk'
        if (surface.dataset.action !== action) surface.dataset.action = action
      }
      const pose = () => {
        surface.dataset.camera = task.free ? 'free' : 'home'
        surface.dataset.pose = JSON.stringify([...camera.position, ...camera.rotation])
        if (model === 'castella') {
          surface.dataset.surfaceRevision = String(studio?.revision())
          surface.dataset.digest = digest ?? ''
        }
        if (film && seconds !== undefined) {
          surface.dataset.seconds = String(seconds)
          surface.dataset.samples = String(studio?.samples())
          const point = studio?.point('throat_coat', 0)
          if (point) surface.dataset.throat = JSON.stringify(point)
          else delete surface.dataset.throat
        }
      }
      // Camera-only frames reuse the confirmed geometry, including a structural preview.
      // A newer gesture can queue behind this frame. A new document still supersedes it.
      if (!sample && local) {
        if (
          (await studio.frame(
            body,
            false,
            camera,
            size,
            true,
            sameModel,
            undefined,
            seconds,
            travel,
          )) === undefined
        )
          return false
        if (!visible()) return false
        pose()
        surface.dataset.phase = 'moving'
        return true
      }
      const sequence = sample ? frame : ++frame
      if (!sample) trace('prepared', { ...identity, frame: sequence })
      const paint = () =>
        studio!.frame(
          body,
          false,
          camera,
          size,
          sample === 0,
          visible,
          sample ? undefined : () => trace('submitted', { ...identity, frame: sequence }),
          seconds,
          travel,
        )
      if (!sample && doc && !previewId) {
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
        if (!visible()) return false
        read(displayed)
      } else if ((await paint()) === undefined) return false
      if (!visible()) return false
      if (!sample) {
        trace('device', { ...identity, frame: sequence })
        // Acknowledge only after the device and a visible display opportunity.
        requestAnimationFrame(() => {
          if (!visible()) return
          displayedSnapshot = snapshot
          pose()
          surface.style.visibility = ''
          surface.dataset.revision = String(snapshot.revision)
          surface.dataset.device = String(device)
          surface.dataset.frame = String(sequence)
          surface.dataset.groups = String(groups)
          surface.dataset.placements = String(body.artifact.instances.length)
          if (previewId) surface.dataset.previewId = previewId
          else delete surface.dataset.previewId
          surface.dataset.bed = String(snapshot.values?.bedLength ?? 0)
          surface.dataset.depth = String(snapshot.values?.bedDepth ?? 0)
          surface.dataset.phase = previewId ? 'preview' : 'detail'
          delete surface.dataset.fault
          trace('visible', { ...identity, frame: sequence })
          report(snapshot, 'confirmed', sequence, device, { adapter: hardware!.adapter.slice(0, 160) })
        })
      }
      if (sample && model === 'castella') pose()
      if (sample === 31) surface.dataset.phase = 'settled'
      return current() && (sample < 31 || (play && studio.animated()))
    }, fault)
    return {
      set: queue.set,
      inspect(source: string, mesh: string, triangle: number, corner: number) {
        if (
          !valid() ||
          !studio ||
          !displayedSnapshot ||
          displayedSnapshot !== latest ||
          digest !== source ||
          surface.dataset.digest !== source ||
          Number(surface.dataset.surfaceRevision) !== studio.revision()
        )
          return
        return studio.corner(mesh, triangle, corner)
      },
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
    inspect: (source: string, mesh: string, triangle: number, corner: number) =>
      active?.inspect(source, mesh, triangle, corner),
    async close() {
      if (stopped) return
      stopped = true
      document.removeEventListener('keydown', toggleWalk)
      orbit.dispose()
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
