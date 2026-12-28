import {
  createRenderer,
  sceneHost,
  bindFarScene,
  withFarScene,
  type Camera,
  type FarSceneInputs,
  type RenderView,
  type Renderer,
  type RenderScene,
} from '@everlight/rendering/host'
import type { Device, DisplayTrace, DisplayCost } from '@everlight/rendering/device'
import { createDisplayGroup, type SubmissionReceipt } from '@everlight/rendering/integration'
import { EngineFault, issue } from '../../../packages/engine/src/result.js'
import { camera, publication } from './scene'
import type { Frame } from './spec'

export function player(
  device: Device,
  size: readonly [number, number],
  progress?: (v: { done: number; total: number }) => void,
  native = false,
  trace?: DisplayTrace,
  farRegion?: number,
) {
  const publish = publication()
  // Publish ordinary worlds unchanged. Pin the comparison region once, even across a
  // background/temporal switch which rebuilds the render document at a different pose.
  let binding: ReturnType<typeof bindFarScene> | undefined
  let anchor: Camera | undefined
  let owners = 0
  if (farRegion !== undefined) native = true
  const execution = native
    ? ({ resolution: 'native', mode: 'auto', trace: 'counters' } as const)
    : undefined
  let renderer: Renderer | undefined,
    views: RenderView[] = [],
    last: RenderScene | undefined
  let seq = 0,
    retries = 0,
    group = createDisplayGroup(),
    debug = '',
    initial = true
  const close = () => {
    group.dispose()
    binding?.dispose()
    binding = undefined
    owners = 0
    renderer?.dispose()
    renderer = undefined
    views = []
    last = undefined
  }
  async function show(id: string) {
    for (const view of views) await view.show(id || null)
    debug = id
  }
  async function frame(value: Frame, time: number, delta: number) {
    if (value.geometry && !device.capabilities.supports.includes('compute')) {
      value = {
        ...value,
        geometry: { ...value.geometry, policy: { ...value.geometry.policy, path: 'cpu' } },
      }
    }
    const base = publish(value)
    const two = !!value.secondary
    const cameras = [base.camera, ...(value.secondary ? [camera(value.secondary)] : [])]
    const scale = native ? ([1, 1] as const) : (value.scale ?? ([1, 1] as const))
    const dimension = (n: number) => Math.max(1, Math.ceil((n * scale[0]) / scale[1]))
    const resolved = value.geometry?.stream.resolve(
      base.world,
      cameras.map((camera) => ({
        camera,
        size: [dimension(size[0] / cameras.length), dimension(size[1])],
      })),
      value.geometry.policy,
    )
    const next = resolved ? { ...base, world: resolved.world } : base
    const rebuild = last?.document !== next.document || views.length !== cameras.length
    if (rebuild) {
      close()
      group = createDisplayGroup()
      initial = true
      let document = next.document
      let modules = next.modules
      if (farRegion !== undefined) {
        if (two) throw Error('Distant comparison expects a single camera.')
        const { comparison } = await import('../valley/comparison')
        const material = document.materials.find((m) => m.id === 'standard') ?? document.materials[0]
        if (!material) throw Error('Distant comparison requires an existing scene material.')
        const local = document.features.some((f) => f.id === 'resolve.temporal')
        const placement = anchor ?? base.camera
        anchor = placement
        const inputs: FarSceneInputs = {
          ...comparison(placement, material.id, farRegion, local),
          execution,
          observe: (_, table) => {
            owners = table.size
          },
        }
        document = withFarScene(document, inputs)
        binding = bindFarScene(device, document, inputs)
        modules = [...(modules ?? [sceneHost()]), binding.module]
      }
      renderer = createRenderer({ device, modules, execution })
      debug = ''
      for (const [i, cam] of cameras.entries()) {
        const width = two ? size[0] / 2 : size[0]
        views.push(
          await renderer.view({
            id: i ? 'B' : 'A',
            document,
            camera: cam,
            world: next.world,
            cycleOrder: 'dependency',
            cycleBudget: value.budget,
            scale,
            progress,
            size: [width, size[1]],
            ...(two ? { place: { x: i * width, y: 0, canvas: size } } : {}),
          }),
        )
      }
    } else {
      for (const [i, view] of views.entries()) {
        await view.update({
          camera: cameras[i],
          ...(i === 0 && next.world !== last?.world ? { world: next.world } : {}),
          scale,
          cycleBudget: value.budget,
        })
      }
    }
    const tick = { time, delta: initial ? 0 : delta, cut: initial || !!value.cut }
    let cost: DisplayCost | undefined
    let shared: SubmissionReceipt['sharedWork']
    if (binding) {
      const runtime = binding
      const draw = () =>
        runtime.render(views, next.world, tick.time, tick.delta, tick.cut, cameras, size)
      const measured = trace && device.measureGroup?.(draw)
      const accepted = measured?.value ?? draw()
      cost = trace?.accept(
        accepted.seq,
        accepted.submissions.map(({ view, submission }) => ({ view, submission })),
        measured?.query,
      )
    } else if (two) {
      const order = value.reverse ? [views[1], views[0]] : views
      const req = { ...tick, seq: seq++, views: order, cycleBudget: value.budget }
      // Reject before the second camera opens an encoder. Nothing has reached the device for it.
      const begin = device.begin
      let injected = false
      const before = order[0].inspect().frame
      if (value.reject)
        device.begin = function (n) {
          if (order[0].inspect().frame > before) {
            injected = true
            throw new EngineFault(
              issue('render.frameDropped', {
                kind: 'rejection',
                phase: 'effect',
                path: ['B'],
                message: 'Controlled view rejection',
              }),
            )
          }
          return begin.call(device, n)
        }
      const draw = () => {
        try {
          return group.render(req)
        } catch (error) {
          if (!injected || !(error instanceof EngineFault) || error.data.context?.retry !== true)
            throw error
          device.begin = begin
          const accepted = order[0].inspect().frame
          const recovered = group.render(req)
          if (
            order[0].inspect().frame !== accepted ||
            recovered.submissions.filter((row) => row.view !== null).length !== 2
          )
            throw Error('Duplicate camera submission')
          retries++
          return recovered
        } finally {
          if (value.reject) device.begin = begin
        }
      }
      const measured = trace && device.measureGroup?.(draw)
      const accepted = measured?.value ?? draw()
      shared = accepted.submissions.find((r) => r.view === null)?.sharedWork
      cost = trace?.accept(
        accepted.seq,
        accepted.submissions.map(({ view, submission }) => ({ view, submission })),
        measured?.query,
      )
    } else views[0].render(tick)
    initial = false
    last = next
    let report = views[0].inspect()
    if (!two && !binding && report.submission !== undefined)
      cost = trace?.accept(report.frame, [{ submission: report.submission, view: report.id }])
    if (two) {
      const reports = [report, views[1].inspect()]
      const participants = shared ? [...reports, shared] : reports
      const metrics = { ...report.metrics }
      for (const key of [
        'render.draw.calls',
        'render.geometry.triangles',
        'render.draw.uncounted',
        'render.geometry.counters.triangles',
      ]) {
        if (participants.some((r) => r.metrics[key] !== undefined))
          metrics[key] = participants.reduce((n, r) => n + (r.metrics[key] ?? 0), 0)
      }
      report = {
        ...report,
        metrics,
        timing: null,
        passes: [
          ...(shared?.passes ?? []).map((p) => ({ ...p, pass: 'shared/' + p.pass })),
          ...reports.flatMap((r) =>
            r.passes.map((p) => ({ ...p, pass: r.id + '/' + p.pass, gpu: null })),
          ),
        ],
      }
    }
    value.geometry?.stream.feedback(two ? [report, views[1].inspect()] : [report])
    return {
      report,
      cost,
      geometry: resolved?.stats,
      ...(binding ? { far: { region: farRegion, owners } } : {}),
      rebuild,
      debug,
      views: views[0].plan.views.map((v) => v.id),
      frame: report.frame,
      retries,
      plan: views[0].plan.hash,
      size: report.renderSize,
      passes: report.passes.filter((p) => p.state === 'ran' || p.state === 'part').length,
      ...(two ? { cameras: views.map((v) => v.inspect().frame) } : {}),
      faces: report.metrics['render.probes.faces'],
    }
  }
  return { frame, show, close }
}
