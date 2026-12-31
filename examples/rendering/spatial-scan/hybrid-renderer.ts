import * as lighting from '@everlight/rendering/lighting'
import * as host from '@everlight/rendering/host'
import * as webgpu from '@everlight/rendering/webgpu'
import * as webgl2 from '@everlight/rendering/webgl2'
import type { FixedFrame } from '@everlight/rendering/offline'
import { render, type Document } from '@everlight/rendering'
import { clusteredLights, colorGrading } from '@everlight/rendering/features'
import * as scan from './offline'
import { aerial } from './aerial'

type Policy = 'direct' | 'hybrid'
const scale = [1, 1] as const
const extent = (report: host.ViewReport, id: string): readonly [number, number] => {
  const resource = report.resources.find((r) => r.id === id)
  if (!resource) throw Error('Missing active resource ' + id)
  return [resource.size[0], resource.size[1]]
}

/** Both paths use the same conservative light lists and display transform. */
export function surveyLighting() {
  const proof = (base: Document) =>
    render.define(
      base.id + '.proof',
      base,
      clusteredLights({ lights: 128, columns: 20, rows: 18, slices: 32 }),
      colorGrading({ exposure: -3.75, contrast: 1.24 }),
    )
  return {
    direct: proof(lighting.direct()),
    hybrid: proof(
      render.define(
        'survey.hybrid',
        lighting.progressive(),
        lighting.horizon(),
        lighting.horizonExposure({ stops: 5.75 }),
      ),
    ),
  }
}

/** The same host is mounted in Studio and the standalone example. Keep the active
 * world while the next policy is being linked. No display timing is inferred. */
export async function open(canvas: HTMLCanvasElement, api: 'webgpu' | 'webgl2') {
  const create = () =>
    api === 'webgpu' ? webgpu.createWebGPUDevice({ canvas }) : webgl2.createWebGL2Device({ canvas })
  const device = await create()
  if (device.capabilities.backend !== api) {
    device.dispose()
    throw Error('Backend mismatch')
  }
  const projection = lighting.projector()
  const renderer = host.createRenderer({
    device,
    modules: projection.modules,
    recover: async () => {
      projection.controller.dispose()
      return create()
    },
  })
  let diagnostic = new URLSearchParams(location.search).get('layers') === '1'
  const policies = surveyLighting()
  let view: host.RenderView | undefined,
    document: Document | undefined,
    world: host.RenderWorld | undefined
  let last: FixedFrame | undefined,
    closed = false,
    unsupported: string | undefined
  let lastReport: host.ViewReport | undefined
  let inspectFrame: PromiseWithResolvers<void> | undefined
  let active: Policy = 'direct',
    pending: Document | undefined,
    transfer = 0
  const measured = new WeakMap<Document, Document>()
  const proofed = new WeakMap<Document, Document>()
  function prepare(doc: Document, hybrid: boolean) {
    if (!diagnostic && !hybrid) return doc
    const targets = diagnostic ? measured : proofed
    const known = targets.get(doc)
    if (known) return known
    const output = hybrid ? render.define(doc.id + '.aerial', doc, aerial()) : doc
    const result = diagnostic
      ? render.define(doc.id + '.measure', output, lighting.layers({ hybrid }))
      : output
    targets.set(doc, result)
    return result
  }
  async function draw(frame: FixedFrame, requested: Policy) {
    if (closed) throw Error('Lighting session closed')
    const [w, h] = frame.size
    if (Math.max(w, h) < 1920 || Math.min(w, h) < 1080) throw Error('Expected native FHD or larger')
    const policy =
      requested === 'hybrid' && ((!view && !diagnostic) || unsupported) ? 'direct' : requested
    const next = projection.project(frame, policies[policy], scan.rasterBindings(frame))
    const scene = next.scene
    const target = prepare(scene.document, policy === 'hybrid')
    if (!view) {
      view = await renderer.view({ id: 'survey', ...scene, scale, document: target })
      if (closed) {
        view.dispose()
        throw Error('Lighting session closed')
      }
    } else {
      try {
        // Link the first optional program in the background. New camera/world edits
        // are applied to the visible program and carried over by the host on adoption.
        if (policy === 'hybrid' && active === 'direct' && !diagnostic) {
          if (pending !== target) {
            const token = ++transfer
            pending = target
            void view.update({ document: target }).then(
              () => {
                if (!closed && token === transfer) {
                  document = target
                  active = policy
                  pending = undefined
                }
              },
              (error) => {
                if (!closed && token === transfer) {
                  unsupported = String(error)
                  pending = undefined
                }
              },
            )
          }
          await view.update({
            camera: scene.camera,
            size: scene.size,
            ...(world === scene.world ? {} : { world: scene.world }),
          })
        } else {
          const install = document !== target || !!pending
          if (pending) {
            transfer++
            pending = undefined
          }
          await view.update({
            camera: scene.camera,
            size: scene.size,
            ...(world === scene.world ? {} : { world: scene.world }),
            ...(install ? { document: target } : {}),
          })
          document = target
          active = policy
        }
      } catch (error) {
        if (policy !== 'hybrid' || diagnostic || !document) throw error
        unsupported = String(error)
        return draw(frame, 'direct')
      }
    }
    world = scene.world
    if (!document) {
      document = target
      active = policy
    }
    const cut = !!last && frame.time < last.time
    view.render({ time: frame.time, delta: 1 / 60, cut })
    const done = active === 'hybrid' ? projection.controller.done() : renderer.device.idle()
    last = frame
    const report = view.inspect()
    lastReport = report
    if (inspectFrame && view.plan.document.features.some((f) => f.id === 'lighting.layers')) {
      inspectFrame.resolve()
      inspectFrame = undefined
    }
    const hybrid = active === 'hybrid'
    if (hybrid) projection.controller.observe(report)
    const cached = hybrid ? projection.controller.inspect() : undefined
    const grids = {
      visibility: report.renderSize,
      depth: extent(report, 'scene.depth'),
      surface: extent(report, 'gbuffer.albedo'),
      lighting: extent(report, 'scene.color'),
      composite: extent(report, 'display.color'),
      present: [canvas.width, canvas.height] as const,
    }
    for (const size of Object.values(grids))
      if (size[0] !== w || size[1] !== h) throw Error('Renderer changed native dimensions')
    const resources = report.resources.filter((r) =>
      /^(lighting\.(faces|partial|reduced|atlas)|probes\.)/.test(r.id),
    )
    const { cells, ...stats } = cached ?? { cells: [] }
    return {
      grids,
      done,
      stats: {
        ...next.stats,
        ...stats,
        policy: active,
        preparing: requested === 'hybrid' && active === 'direct' && !unsupported,
        unsupported,
        submitted: report.submission,
        support: report.metrics['lighting.cells'] ?? 0,
        admitted: report.metrics['lighting.admitted'] ?? 0,
        allocatedBytes: report.metrics['render.resource.allocated.bytes'] ?? null,
        lightingBytes: resources.reduce((sum, r) => sum + r.estimatedBytes, 0),
        gpuMs: report.timing?.gpu ?? null,
        measuredFrame: report.timing?.frame ?? null,
        jobs: report.passes
          .filter(
            (p) =>
              p.state === 'ran' && /^(lighting\.(filter|partial|reduce|publish)|probes\.)/.test(p.pass),
          )
          .map((p) => [p.pass, p.cpu, p.gpu]),
      },
    }
  }
  return {
    draw,
    async inspect(x: number, y: number) {
      if (!view || !last || !lastReport) throw Error('No accepted frame')
      const key = last.viewKey
      if (!view.plan.document.features.some((f) => f.id === 'lighting.layers')) {
        diagnostic = true
        inspectFrame ??= Promise.withResolvers<void>()
        await inspectFrame.promise
      }
      if (closed || last.viewKey !== key) throw Error('Frame changed during inspection')
      const region = { x, y, width: 1, height: 1 }
      const snapshot = active === 'hybrid' ? projection.controller.inspect() : undefined
      const [values, weight, [color, depth]] = await Promise.all([
        lighting.readLayers(view, region),
        lighting.readConfidence(view, region),
        Promise.all(
          ['display.color', 'scene.depth'].map((resource) =>
            view!.capture(resource, { region }).then(
              (v) => Array.from(v.data),
              (error) => ({ unavailable: String(error) }),
            ),
          ),
        ),
      ])
      const { cells, ...cache } = snapshot ?? { cells: [] }
      const id = weight.row[0]
      const dominant = cells.find((e) => e.value.row === id)
      if (key !== last.viewKey || closed) throw Error('Frame changed during inspection')
      return {
        policy: active,
        sourceKey: last.sourceKey,
        viewKey: key,
        color,
        depth,
        linear: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, Array.from(v)])),
        directSource: 'total − emission − indirect',
        surface: Boolean(weight.surface[0]),
        confidence: weight.confidence[0],
        weight: weight.weight[0],
        row: id,
        dominant: dominant ?? null,
        inputs: world?.environment,
        roles: view.plan.document.features.filter((f) => f.id.startsWith('lighting.')).map((f) => f.id),
        cache,
        unsupported,
      }
    },
    async layers() {
      if (!diagnostic || !view) throw Error('Enable layers=1 at open')
      return lighting.readLayers(view)
    },
    async confidence() {
      if (!diagnostic || !view) throw Error('Enable layers=1 at open')
      return lighting.readConfidence(view)
    },
    dispose() {
      if (closed) return
      closed = true
      inspectFrame?.reject(Error('Lighting session closed'))
      projection.dispose()
      renderer.dispose()
      renderer.device.dispose()
    },
  }
}
