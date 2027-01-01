import * as host from '../host'
import { createDisplayGroup } from '../integration/group'
import type { Document } from '../ir/types'
import * as lighting from '../lighting'
import type { FixedFrame } from '../offline/frame'

/** Own the renderer and its device. The projector and display group share one residency
 * controller. Selection, accepted submission, completion and next-frame publication
 * remain distinct, including across changes of policy. */
export function session(
  device: host.Renderer['device'],
  { retain = false }: Pick<host.ViewOptions, 'retain'> = {},
) {
  const projection = lighting.projector()
  const group = createDisplayGroup()
  const { controller } = projection
  const renderer = host.createRenderer({
    device,
    modules: projection.modules,
    residency: controller.residency(device),
    recoverResidency: controller.residency,
  })
  let view: host.RenderView | undefined,
    world: host.RenderWorld | undefined,
    document: Document | undefined,
    lastTime: number | undefined,
    seq = 0,
    closed = false,
    drawing = false
  function checkOpen() {
    if (closed) throw Error('Radiance session closed')
  }
  async function draw(frame: FixedFrame, policy: Document, bindings?: lighting.Bindings) {
    checkOpen()
    if (drawing) throw Error('Concurrent draw in one radiance session')
    drawing = true
    try {
      const { scene, stats } = projection.project(frame, policy, bindings)
      if (!view) {
        view = await renderer.view({ id: 'radiance', ...scene, scale: [1, 1], retain })
      } else {
        await view.update({
          camera: scene.camera,
          size: scene.size,
          ...(document === scene.document ? {} : { document: scene.document }),
          ...(world === scene.world ? {} : { world: scene.world }),
        })
      }
      checkOpen()
      const hybrid = scene.document.features.some((f) => f.id === lighting.volume.id)
      const virtual = scene.document.features.some((f) => f.id === lighting.receivers.id)
      const cut = document !== scene.document || lastTime === undefined || frame.time < lastTime
      world = scene.world
      document = scene.document
      controller.begin(renderer.device, ++seq)
      const input = { time: frame.time, delta: cut ? 0 : frame.time - lastTime!, cut }
      const selection = virtual ? controller.select(renderer.device, world, seq, [view]) : undefined
      const accepted = selection ? group.render({ views: [view], selection, seq, ...input }) : undefined
      if (!accepted) view.render(input)
      lastTime = frame.time
      const done = hybrid ? controller.done() : renderer.device.idle()
      const report = view.inspect()
      const receipt = accepted?.submissions.find((s) => s.view === report.id)
      if (
        accepted &&
        (!receipt ||
          receipt.submission !== report.submission ||
          receipt.sequence !== seq ||
          receipt.planHash !== view.plan.hash ||
          receipt.deviceGeneration !== view.deviceGeneration ||
          receipt.frame !== report.frame)
      )
        throw Error('Radiance selection and displayed submission disagree')
      if (report.renderSize.some((value, index) => value !== frame.size[index]))
        throw Error('Radiance requires the requested native grid')
      if (hybrid) controller.observe(report)
      const cache = hybrid ? controller.inspect() : undefined
      return { report, done, selected: !!accepted, stats, cache }
    } finally {
      drawing = false
    }
  }
  function dispose() {
    if (closed) return
    closed = true
    group.dispose()
    projection.dispose()
    renderer.dispose()
    renderer.device.dispose()
  }
  return {
    projection,
    renderer,
    get view() {
      return view
    },
    draw,
    dispose,
  }
}
