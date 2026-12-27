// Browser side of the three additional v3 workloads. The caller owns one exclusive GPU run.
import { ui } from 'everlight-engine/ui'
import { editDocument } from 'everlight-engine/ui/authoring'
import type { Result } from 'everlight-engine/result'
import { mountDOM, type UIFrame } from '@everlight/game-ui/dom'
import { mountGPU, hitFrame, marker, type Backend, type SurfaceView } from '@everlight/game-ui/gpu'
import { layoutFrame } from '@everlight/game-ui/portable'
import { workspace, catalog, sample } from '../examples/interface-v3/fleet.js'
import cases from '../docs/features/semantic-spatial-interface/v3/contract-cases.json'

type Path = 'values' | 'widths' | 'cameraX'
function checked<T>(r: Result<T>) {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
function check(ok: unknown, label: string): asserts ok {
  if (!ok) throw Error('v3 surface: ' + label)
}
async function prepare(backend: Backend, path: Path, data: string) {
  const font = new FontFace('Reference Plex', 'url(data:font/woff2;base64,' + data + ')')
  document.fonts.add(await font.load())
  await document.fonts.ready
  document.body.replaceChildren()
  document.body.style.margin = '0'
  const fixedSource = JSON.stringify(workspace)
  let compiles = 0
  function compile() {
    compiles++
    return checked(ui.compile(workspace, catalog))
  }
  const plan = compile()
  const views = await Promise.all(
    ['left', 'right', 'hud', 'world'].map(async (placement, index) => {
      const session = checked(checked(plan.prepare({ inputs: sample }, { placement })).commit())
      const root = document.body.appendChild(document.createElement('div'))
      root.style.cssText = 'position:absolute;top:0;left:' + index * 160 + 'px'
      const canvas = root.appendChild(document.createElement('canvas'))
      canvas.width = 120
      canvas.height = 120
      const device = index < 2 ? undefined : await mountGPU(canvas, backend)
      const host = device ?? mountDOM(root)
      if (index < 2) canvas.remove()
      let layouts = 0
      function render(width: number, value: number): UIFrame {
        layouts++
        const frame = layoutFrame(session.read(), width, 120)
        return {
          ...frame,
          items: frame.items.map((item) =>
            item.kind === 'text' ? { ...item, text: value + '%', font: '20px "Reference Plex"' } : item,
          ),
        }
      }
      let frame = render(120, index === 1 ? 30 : 75)
      async function paint() {
        if (canvas.width !== frame.width) canvas.width = frame.width
        if (!device) {
          host.update(frame)
          return
        }
        const result = await device.update(frame)
        if (result) {
          const {
            prepareMs,
            cpuSubmitMs,
            deviceMs,
            deviceStatus,
            glyphs,
            uploadBytes,
            submission,
            draws,
          } = result
          return {
            prepareMs,
            cpuSubmitMs,
            deviceMs,
            deviceStatus,
            glyphs,
            uploadBytes,
            submission,
            draws,
          }
        }
      }
      await paint()
      return {
        root,
        device,
        session,
        host,
        paint,
        get frame() {
          return frame
        },
        resize(width: number) {
          frame = render(width, 75)
        },
        refresh(current: number) {
          checked(session.update({ ...sample, a: { ...sample.a, current } }))
          frame = render(120, current)
        },
        stats() {
          return {
            evaluations: session.inspect().evaluations,
            layouts,
            mounts: host.metrics.created,
            glyphs: device?.surface.counters.glyphs ?? 0,
          }
        },
      }
    }),
  )
  const [left, right, hud, world] = views
  const values = [left, hud, world]
  const clear = new Float32Array(960 * 540)
  function camera(x: number, frame: number) {
    const stable = [1, 0, 0, 0, 0, 16 / 9, 0, 0, 0, 0, 0, -1, -x, 0, 0.1, 0]
    const view: SurfaceView = {
      run: 'game',
      view: 'camera',
      generation: 1,
      frame,
      stable,
      sampled: stable,
      eye: [x, 0, 0],
      viewport: { left: 0, top: 0, width: 1920, height: 1080 },
      renderExtent: [960, 540],
    }
    const point = marker(view, [0, 0, -5], { ...view, width: 960, height: 540, values: clear })
    check(point, 'missing marker')
    world.root.style.left = point.x + 'px'
    world.root.style.top = point.y + 'px'
    return point
  }
  const adapter = world.device!.surface.adapter
  check(adapter && !/swiftshader|fallback|llvmpipe|software/i.test(adapter), 'no hardware')
  async function sampleEight() {
    if (path === 'cameraX') {
      camera(0, 0)
      await world.paint()
    }
    const doc =
      path === 'widths' ? checked(editDocument(workspace, { catalog, allowed: () => true })) : undefined
    const before = views.map((v) => v.stats())
    const compiled = compiles
    let cpuMs = 0,
      deviceMs = 0
    const rows = []
    const start = performance.now()
    for (const [index, input] of cases.measurement[path].entries()) {
      const tick = performance.now()
      let point
      if (path === 'values') for (const participant of values) participant.refresh(input)
      if (doc) {
        const state = doc.read()
        checked(
          doc.apply({
            document: workspace.id,
            scope: 'placement',
            commandId: 'width-' + index,
            baseRevision: state.revision,
            path: ['placements', 'world', 'overrides', 'width'],
            before: world.frame.width,
            after: input,
          }),
        )
        const source = doc.read().source
        check(
          JSON.stringify(source.body) === JSON.stringify(state.source.body),
          'shared definition modified',
        )
        world.resize(Number(source.placements![3].overrides!.width))
      }
      if (path === 'cameraX') point = camera(input, index + 1)
      const work = path === 'values' ? values : [world]
      const rendering = work.map((view) => view.paint())
      const prepared = performance.now() - tick
      const costs = (await Promise.all(rendering)).filter((v) => v !== undefined)
      const elapsedMs = performance.now() - tick
      check(costs.length === (path === 'values' ? 2 : 1), 'submission count')
      cpuMs += prepared
      for (const cost of costs) {
        if (!(cost.deviceMs && cost.deviceMs > 0 && cost.deviceStatus === 'measured'))
          throw Error('unusable timestamp ' + JSON.stringify(cost))
        deviceMs += cost.deviceMs
      }
      const checkedValues = work.map((v) => {
        const value = v.host.element.querySelector('meter')?.value
        const fill = v.frame.items.find((i) => i.key.endsWith('/level'))
        const displayed = v.frame.items.find((i) => i.kind === 'text')?.text
        const expected = path === 'values' ? input : 75
        check(
          value === expected &&
            displayed === value + '%' &&
            fill?.width === (v.frame.width * expected) / 100,
          'value, fill, and native meter differ',
        )
        return [value, fill.width]
      })
      const rect = world.host.element.querySelector('button')!.getBoundingClientRect()
      const hit = !!hitFrame(world.frame, { x: 108, y: 106 })
      if (path === 'widths') check(rect.width === input && hit === input > 108, 'world input bounds')
      if (point)
        check(
          Math.abs(point.x - cases.measurement.expectedX[index]) < 1e-6 &&
            Math.abs(rect.x - point.x) < 1e-6 &&
            rect.y === 624 &&
            hit,
          'camera projection or hit',
        )
      rows.push({ input, checkedValues, hit, point, costs, prepared, elapsedMs })
    }
    const elapsedMs = performance.now() - start
    const changes = views.map((v, n) => {
      const now = v.stats(),
        prev = before[n]
      return {
        evaluations: now.evaluations - prev.evaluations,
        layouts: now.layouts - prev.layouts,
        mounts: now.mounts - prev.mounts,
        glyphs: now.glyphs - prev.glyphs,
      }
    })
    const sourceChanges = Number(JSON.stringify(workspace) !== fixedSource)
    const K =
      sourceChanges +
      compiles -
      compiled +
      (path === 'values'
        ? changes[1].evaluations + changes[1].layouts
        : path === 'widths'
          ? changes.slice(0, 3).reduce((a, b) => a + b.mounts, 0)
          : changes.reduce((a, b) => a + b.evaluations + b.glyphs, 0))
    check(right.host.element.querySelector('meter')?.value === 30, 'B changed')
    check(sourceChanges === 0, 'unauthorized source write')
    return { rows, cpuMs, deviceMs, elapsedMs, changes, K, compiles: compiles - compiled, sourceChanges }
  }
  Object.assign(globalThis, {
    sampleEight,
    disposeSample: async () => {
      for (const v of views) {
        v.session.dispose()
        await v.host.dispose()
        v.root.remove()
      }
    },
  })
  return adapter
}
Object.assign(globalThis, { prepare })
