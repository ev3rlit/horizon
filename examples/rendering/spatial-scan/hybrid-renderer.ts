import * as lighting from '@everlight/rendering/lighting'
import * as host from '@everlight/rendering/host'
import { createDisplayGroup } from '@everlight/rendering/integration'
import * as webgpu from '@everlight/rendering/webgpu'
import * as webgl2 from '@everlight/rendering/webgl2'
import type { FixedFrame } from '@everlight/rendering/offline'
import { render, type Document } from '@everlight/rendering'
import { clusteredLights, colorGrading } from '@everlight/rendering/features'
import * as scan from './offline'
import { aerial } from './aerial'

export type Policy = 'direct' | 'hybrid' | 'virtual'
const scale = [1, 1] as const
const extent = (report: host.ViewReport, id: string): readonly [number, number] => {
  const resource = report.resources.find((r) => r.id === id)
  if (!resource) throw Error('Missing active resource ' + id)
  return [resource.size[0], resource.size[1]]
}

/** All paths use the same conservative light lists and display transform. */
export function surveyLighting() {
  const proof = (base: Document) =>
    render.define(
      base.id + '.proof',
      base,
      clusteredLights({ lights: 128, columns: 20, rows: 18, slices: 32 }),
      colorGrading({ exposure: -3.75, contrast: 1.24 }),
    )
  const survey = (id: string, base: Document) =>
    proof(render.define(id, base, lighting.horizon(), lighting.horizonExposure({ stops: 5.75 })))
  return {
    direct: proof(lighting.direct()),
    hybrid: survey('survey.hybrid', lighting.progressive()),
    virtual: survey('survey.virtual', lighting.virtualized()),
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
  return surveySession(canvas, device, new URLSearchParams(location.search), create)
}

/** The same transition and receipt logic also runs on the recording backend. */
export function surveySession(
  canvas: Pick<HTMLCanvasElement, 'width' | 'height'>,
  device: host.Renderer['device'],
  query: URLSearchParams,
  recover?: () => Promise<host.Renderer['device']>,
) {
  const projection = lighting.projector()
  const group = createDisplayGroup()
  const renderer = host.createRenderer({
    device,
    modules: projection.modules,
    residency: projection.controller.residency(device),
    recoverResidency: projection.controller.residency,
    recover:
      recover &&
      (async () => {
        projection.controller.dispose()
        return recover()
      }),
  })
  const record = query.get('measure') === '1'
  let diagnostic = query.get('layers') === '1'
  const policies = surveyLighting()
  let view: host.RenderView | undefined,
    document: Document | undefined,
    world: host.RenderWorld | undefined
  let last: FixedFrame | undefined,
    closed = false,
    sequence = 0
  const failures = new Map<Policy, string>()
  let lastReport: host.ViewReport | undefined
  let inspectFrame: PromiseWithResolvers<void> | undefined
  let active: Policy = 'direct',
    awaitingPage = false,
    pending: Document | undefined,
    transfer = 0
  const measured = new WeakMap<Document, Document>()
  const proofed = new WeakMap<Document, Document>()
  function prepare(doc: Document, policy: Policy) {
    const hybrid = policy !== 'direct'
    if (!diagnostic && !hybrid) return doc
    const targets = diagnostic ? measured : proofed
    const known = targets.get(doc)
    if (known) return known
    const output = hybrid ? render.define(doc.id + '.aerial', doc, aerial()) : doc
    const result = diagnostic
      ? render.define(
          doc.id + '.measure',
          output,
          lighting.layers(policy === 'virtual' ? { hybrid: true, virtual: true } : { hybrid }),
        )
      : output
    targets.set(doc, result)
    return result
  }
  async function draw(frame: FixedFrame, requested: Policy) {
    // The throughput driver can resolve queue completions in the same task. Give
    // the sliced linker a turn while A remains visible. The recorder includes
    // this interval in its clock, just as it includes every cold A submission.
    if ((pending || awaitingPage) && record) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    if (closed) throw Error('Lighting session closed')
    const [w, h] = frame.size
    if (Math.max(w, h) < 1920 || Math.min(w, h) < 1080) throw Error('Expected native FHD or larger')
    const policy = (!view && !diagnostic) || failures.has(requested) ? 'direct' : requested
    const next = projection.project(frame, policies[policy], scan.rasterBindings(frame))
    const scene = next.scene
    const target = prepare(scene.document, policy)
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
        if (policy !== 'direct' && active === 'direct' && !diagnostic) {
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
                  failures.set(policy, String(error))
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
        if (policy === 'direct' || diagnostic || !document) throw error
        failures.set(policy, String(error))
        return draw(frame, requested)
      }
    }
    world = scene.world
    if (!document) {
      document = target
      active = policy
    }
    const cut = !!last && frame.time < last.time
    projection.controller.begin(renderer.device, ++sequence)
    const input = { time: frame.time, delta: 1 / 60, cut }
    const selection =
      active === 'virtual'
        ? projection.controller.select(renderer.device, scene.world, sequence, [view])
        : undefined
    awaitingPage = active === 'virtual' && !selection
    const accepted = selection
      ? group.render({ views: [view], selection, seq: sequence, ...input })
      : undefined
    if (!accepted) view.render(input)
    const done = active !== 'direct' ? projection.controller.done() : renderer.device.idle()
    last = frame
    const report = view.inspect()
    lastReport = report
    if (inspectFrame && view.plan.document.features.some((f) => f.id === 'lighting.layers')) {
      inspectFrame.resolve()
      inspectFrame = undefined
    }
    const hybrid = active !== 'direct'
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
    const unsupported = failures.get(requested)
    const { plan } = view
    const receipt = accepted?.submissions.find((s) => s.view === report.id)
    if (
      accepted &&
      (!receipt ||
        receipt.submission !== report.submission ||
        receipt.sequence !== sequence ||
        receipt.planHash !== plan.hash ||
        receipt.deviceGeneration !== view.deviceGeneration ||
        receipt.frame !== report.frame)
    )
      throw Error('Lighting selection and submitted view disagree')
    const pipeline = plan.selected.some((s) => s.feature === 'lighting.receivers')
      ? 'virtual'
      : plan.selected.some((s) => s.feature === 'lighting.volume')
        ? 'hybrid'
        : 'direct'
    const ran = report.passes.filter((p) => p.state === 'ran')
    const executed = (id: string) =>
      receipt?.passes.some((index) => plan.passes[index]?.pass.id === id)
        ? (ran.find((p) => p.pass === id)?.pass ?? null)
        : null
    return {
      grids,
      done,
      receipt:
        report.submission === undefined
          ? undefined
          : { epoch: view.deviceGeneration, submission: report.submission },
      stats: {
        ...next.stats,
        ...stats,
        policy: active,
        preparing: requested !== 'direct' && active === 'direct' && !unsupported,
        unsupported,
        pipeline,
        pendingSelection: awaitingPage,
        links: transfer,
        plan: plan.hash,
        epoch: view.deviceGeneration,
        frame: report.frame,
        ...(pipeline === 'virtual' && {
          proof: {
            provider: plan.modules.find((m) => m.id === 'lighting.surfaceDiffuse')?.id ?? null,
            receiverPass: executed('lighting.observeSurface'),
            resolvePass: executed('lighting.ambient'),
            passSubmit: receipt?.submission,
            sequence: receipt?.sequence,
            version: selection?.decision.version,
            program: selection?.decision.program,
            page: selection?.decision.current?.pages.find((page) => page.output === 'slots')?.id,
          },
        }),
        ...(record && {
          timing: report.timing,
          work: report.work,
          steps: ran.filter((p) => /^(lighting\.|probes\.)/.test(p.pass)).map((p) => p.pass),
        }),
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
    get report() {
      return lastReport
    },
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
      const snapshot = active !== 'direct' ? projection.controller.inspect() : undefined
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
        directSource: active === 'virtual' ? 'independent direct' : 'total − emission − indirect',
        surface: Boolean(weight.surface[0]),
        confidence: weight.confidence[0],
        weight: weight.weight[0],
        row: id,
        dominant: dominant ?? null,
        inputs: world?.environment,
        roles: view.plan.document.features.filter((f) => f.id.startsWith('lighting.')).map((f) => f.id),
        cache,
        unsupported: failures.get(active),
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
      group.dispose()
      projection.dispose()
      renderer.dispose()
      renderer.device.dispose()
    },
  }
}
