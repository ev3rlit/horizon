import { pickTriangle } from '../rally/picking'
import type { Camera } from '../../../packages/rendering/src/host'
import type { ProjectEdits } from './project-edits'
import type {
  ProjectDocument,
  ProjectFrame,
  ProjectLocation,
  ProjectSelection,
} from '../../../packages/engine/src/modeling/project-document'
import { read } from './parameters'
import { connect, studioView, type Connection, type Api, type Size } from './viewport'
import { type Binding, type Pickup } from './assembly'
import { type Key } from './parameters'
import type { Shot } from './studio'
import { Orbit, navigation } from './orbit'
import { continuesPreview, frameQueue } from './queue'
import type { Request } from './edits'

const environment = new URL('../rally/lighting/studio.rgba16f.gz', import.meta.url).href
export type Picked = Binding & {
  instance: string
  paths: Partial<Record<Key, string>>
  location?: ProjectLocation
  element?: ProjectSelection['element']
  revision: number
}
type Hooks = {
  ready: (adapter: string) => void
  fault: (message: string) => void
  select: (p?: Picked) => void
  camera: (shot?: Shot) => void
  displayed: () => void
}
type Task = { input: Request; camera: Camera; size: Size; matte: boolean }
type Studio = Awaited<ReturnType<typeof studioView>>

function dimensions(canvas: HTMLCanvasElement): Size {
  const w = Math.max(2, canvas.clientWidth),
    h = Math.max(2, canvas.clientHeight)
  const factor = Math.min(devicePixelRatio, 1920 / w, 1200 / h)
  return [Math.round(w * factor), Math.round(h * factor)]
}

export async function deadline<T>(ms: number, phase: string, job: () => Promise<T>) {
  let timer: number | undefined
  try {
    return await Promise.race([
      job(),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(Error(phase + ' 응답 시간 초과')), ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function live(canvas: HTMLCanvasElement, api: Api, edits: ProjectEdits, hooks: Hooks) {
  const measure = new URL(location.href).searchParams.get('measure') === '1'
  const initial = edits.current
  const orbit = new Orbit()
  let input: Request = { values: initial, preview: false, at: performance.now() }
  let display = 0
  let last = input
  let size = dimensions(canvas),
    camera = orbit.camera(size)
  let closed = false,
    ready = false,
    matte = true
  let device: Connection | undefined, view: Studio | undefined
  let body: Pickup
  let focus:
    { doc: ProjectDocument; instance: string; hit?: ProjectSelection; pending?: boolean } | undefined
  let shown: { camera: Camera; body: Pickup; aspect: number; frame: ProjectFrame } | undefined
  const note = (name: string, detail: unknown) => {
    if (measure) canvas.dispatchEvent(new CustomEvent('pickup:' + name, { detail }))
  }
  function fail(error: unknown) {
    if (closed) return
    const message = error instanceof Error ? error.message : String(error)
    canvas.dataset.phase = 'error'
    hooks.fault(message)
    void stop()
  }
  const queue = frameQueue<Task>(async (task, sample, current) => {
    const studio = view!
    const started = performance.now()
    const doc = edits.model.document
    if (last !== task.input) {
      try {
        if (task.input.preview) edits.model.evaluate(task.input.values, true)
        body = (edits.state.preview ?? edits.state.model) as unknown as Pickup
        last = task.input
      } catch {
        edits.reject('미리보기를 만들지 못했습니다. 마지막 편집을 복원했습니다.')
        return false
      }
    }
    const built = performance.now()
    const render = () =>
      deadline(15000, '프레임', () =>
        studio.frame(body, task.matte, task.camera, task.size, sample === 0, current),
      )
    let token: ProjectFrame | undefined
    if (sample === 0) {
      const result = await doc.present({
        view: 'pickup',
        device: 1,
        displayRevision: ++display,
        submit: async (candidate) => {
          // A render resolves after the device acknowledged the actual frame.
          // The studio owns the GPU buffers and disposes them with the view.
          const confirmed = render().then((frame) => frame ?? -1)
          return { value: candidate.artifact, confirmed, release() {} }
        },
      })
      if (closed) return false
      // studio.frame checks current() before submitting. A newer drag value
      // can arrive during device.idle(), while this is still the confirmed
      // document frame. Keep its picking table and UI in sync with the GPU.
      if (
        !current() &&
        (!result.ok ||
          edits.model.document !== doc ||
          !continuesPreview(task, { input, camera, size, matte }))
      )
        return false
      token = read(result)
    } else if ((await render()) === undefined || closed || !current()) return false
    const done = performance.now()
    const revision = studio.revision()
    const rendered = body
    if (token) {
      const frame = token.frame
      shown = { frame: token, camera: task.camera, body: rendered, aspect: task.size[0] / task.size[1] }
      const detail = !rendered.preview
      if (detail && focus?.pending && focus.hit && focus.doc === doc) {
        // Only a confirmed detailed frame may carry a face across an edit.
        // A topology change or a preview pick keeps at most the part.
        const next = doc.reselect(token, focus.hit)
        if (!next.ok) select()
        else if (next.value.kind === 'face') select(next.value.selection.instance, next.value.selection)
        else select(next.value.instance)
      }
      if (!detail) hooks.displayed()
      canvas.dataset.phase = detail ? 'detail' : 'preview'
      canvas.dataset.bed = String(rendered.dimensions.bedLength)
      canvas.dataset.revision = String(revision)
      if (!ready) {
        ready = true
        hooks.ready(device!.adapter)
      }
      if (measure) {
        const memory = studio.memory()
        // A post-submit display boundary, not the CPU return from evaluation.
        requestAnimationFrame(() => {
          if (closed) return
          note('display', {
            input: task.input,
            revision,
            frame,
            started,
            built,
            done,
            seen: performance.now(),
            camera: task.camera,
            matte: task.matte,
            size: task.size,
            rebuilt: rendered.rebuilt,
            meshes: rendered.artifact.meshes.length,
            handles: memory.handles,
            bytes: Object.values(memory.live).reduce((a, b) => a + b, 0),
          })
        })
      }
    }
    if (!current() || rendered.preview) return false
    if (sample < 31) return true
    canvas.dataset.phase = 'settled'
    return false
  }, fail)

  function request() {
    if (closed || !view) return
    canvas.dataset.phase = 'pending'
    queue.set({ input, size, camera, matte })
  }
  function aim(s?: Shot) {
    if (s) orbit.preset(s)
    hooks.camera(s)
    camera = orbit.camera(size)
    request()
  }
  function select(instance?: string, hit?: ProjectSelection) {
    const parts = (edits.state.preview ?? edits.state.model).parts
    if (instance && !parts.has(instance)) {
      const id = instance
      instance = [...parts].find(([, part]) => part.id === id)?.[0]
    }
    focus = instance ? { instance, doc: edits.model.document, hit } : undefined
    publishSelection(hit)
  }
  function publishSelection(hit?: ProjectSelection) {
    const { model, preview, source, revision } = edits.state
    const binding = focus && ((preview ?? model).parts.get(focus.instance) as Binding | undefined)
    if (!focus || focus.doc !== edits.model.document || !binding) {
      focus = undefined
      hooks.select()
      return
    }
    const { instance, doc } = focus
    const located = hit ? undefined : doc.locate(instance)
    hooks.select({
      ...binding,
      instance,
      revision,
      location: hit?.location ?? (located?.ok ? located.value : undefined),
      element: hit?.element,
      paths: Object.fromEntries(
        binding.inputs.map((k) => {
          const span = read(source.span(source.entry, ['values', k]))
          return [k, source.entry + ' · ' + span.start.line + ':' + span.start.column + ' · values.' + k]
        }),
      ),
    })
  }
  function pick(x: number, y: number, through: boolean) {
    if (!shown) return
    const hit = pickTriangle(shown.body.artifact, shown.camera, shown.aspect, x, y, through)
    if (!hit) return select()
    const picked = edits.model.document.pick(shown.frame, {
      revision: shown.frame.displayRevision,
      instance: hit.instance,
      triangle: hit.triangle,
    })
    if (picked.ok) select(hit.instance, picked.value)
    else select()
  }
  const off = navigation(
    canvas,
    orbit,
    () => aim(),
    pick,
    () => aim('rear'),
  )
  const resize = new ResizeObserver(() => {
    const next = dimensions(canvas)
    if (next[0] === size[0] && next[1] === size[1]) return
    size = next
    camera = orbit.camera(size)
    request()
  })
  resize.observe(canvas)
  async function open() {
    canvas.dataset.phase = 'probe'
    device = await deadline(25000, '장치', () => connect(canvas, api))
    if (closed) {
      device.device.dispose()
      return
    }
    void device.device.lost.then((reason) => {
      if (closed) return
      edits.model.document.invalidate('pickup', 1)
      fail(Error('장치 연결 종료 · ' + reason))
    })
    canvas.dataset.phase = 'open'
    body = edits.state.model as unknown as Pickup
    const studio = await deadline(55000, '스튜디오', () =>
      studioView(device!, environment, body, camera, size, matte, measure),
    )
    if (closed) {
      studio.dispose()
      return
    }
    view = studio
    request()
  }
  const opening = open().catch(fail)
  let stopping: Promise<void> | undefined
  function stop() {
    if (stopping) return stopping
    closed = true
    resize.disconnect()
    off()
    stopping = Promise.all([queue.stop(), opening]).then(() => {
      const released = view?.dispose()
      edits.model.dispose()
      device?.device.dispose()
      shown = undefined
      note('close', released)
    })
    return stopping
  }
  // Read only the actual displayed geometry when explicitly asked for verification.
  async function fingerprint() {
    if (!shown || !measure) throw Error('형상을 확인할 수 없습니다.')
    const a = shown.body.artifact
    const buffers: BlobPart[] = []
    for (const m of a.meshes)
      buffers.push(
        m.id,
        new Uint8Array(
          m.positions.buffer as ArrayBuffer,
          m.positions.byteOffset,
          m.positions.byteLength,
        ),
        new Uint8Array(m.normals.buffer as ArrayBuffer, m.normals.byteOffset, m.normals.byteLength),
        new Uint8Array(m.indices.buffer as ArrayBuffer, m.indices.byteOffset, m.indices.byteLength),
      )
    for (const i of a.instances) buffers.push(i.id, JSON.stringify(i.matrix))
    const data = await new Blob(buffers).arrayBuffer()
    const digest = await crypto.subtle.digest('SHA-256', data)
    return [...new Uint8Array(digest)].map((n) => n.toString(16).padStart(2, '0')).join('')
  }
  if (measure) {
    canvas.addEventListener('pickup:inspect', () => {
      void fingerprint()
        .then((hash) => note('inspected', { hash, memory: view!.memory(), digest: view!.digest }))
        .catch(fail)
    })
    canvas.addEventListener(
      'pickup:dispose',
      () => {
        void stop()
      },
      { once: true },
    )
  }
  return {
    set(next: Request) {
      // Re-read the current source immediately. An old triangle is private until
      // reselect confirms its ownership; the inspector only shows the part.
      if (focus && (!next.preview || !input.preview || focus.hit?.preview)) {
        focus.pending = true
        publishSelection()
      }
      input = next
      request()
    },
    select,
    aim,
    stop,
    finish(clay: boolean) {
      if (matte !== clay) {
        matte = clay
        request()
      }
    },
    zoom(delta: number) {
      orbit.zoom(delta)
      aim()
    },
  }
}
