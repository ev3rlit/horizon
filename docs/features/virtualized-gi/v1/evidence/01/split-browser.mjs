// Diagnostic document only. Split a shared input without changing shader text.
import { render } from '@everlight/rendering'
import * as lighting from '@everlight/rendering/lighting'
import * as host from '@everlight/rendering/host'
import * as webgpu from '@everlight/rendering/webgpu'
import * as webgl2 from '@everlight/rendering/webgl2'
import * as hybrid from '../../../../../../examples/rendering/spatial-scan/hybrid-renderer.ts'
import * as observations from '../../../../../../examples/rendering/spatial-scan/hybrid-observations.ts'
import * as scan from '../../../../../../examples/rendering/spatial-scan/offline.ts'
import { aerial } from '../../../../../../examples/rendering/spatial-scan/aerial.ts'

function policy() {
  const role = lighting.reflection()
  const boxes = role.implementations[0].modules.find((m) => m.fills === 'environment.probes')
  const separate = render.extend(
    role,
    render.override({
      ...boxes,
      uniforms: {
        ...boxes.uniforms,
        probes_count: render.uniform('u32', render.input('analysis.boxes')),
      },
    }),
  )
  return render.define('analysis.split', hybrid.surveyLighting().hybrid, render.override(separate))
}
function differs(a, b, p) {
  const i = 3 * p
  return a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]
}
window.receive = async (id, api, limit) => {
  const frame = observations.playback(observations.view(id))('cold')
  const canvas = document.createElement('canvas')
  ;[canvas.width, canvas.height] = frame.size
  document.body.appendChild(canvas)
  const device = await (api === 'webgpu'
    ? webgpu.createWebGPUDevice({ canvas })
    : webgl2.createWebGL2Device({ canvas }))
  if (device.capabilities.backend !== api) throw Error('Wrong device')
  const rig = lighting.projector()
  const producer = rig.controller.module
  let diffuse = true,
    reflection = true
  const modules = rig.modules.map((m) =>
    m !== producer
      ? m
      : {
          ...m,
          input(key, c) {
            if (key === 'analysis.boxes') return reflection ? producer.input('lighting.count', c) : 0
            const value = producer.input(key, c)
            return key === 'lighting.count' && !diffuse ? 0 : value
          },
        },
  )
  const renderer = host.createRenderer({ device, modules })
  let view
  try {
    const { scene } = rig.project(frame, policy(), scan.rasterBindings(frame))
    const document = render.define(
      'analysis.measured',
      scene.document,
      aerial(),
      lighting.layers({ hybrid: true }),
    )
    view = await renderer.view({ id: 'survey', ...scene, scale: [1, 1], document })
    async function submit() {
      view.render({ time: frame.time, delta: 1 / 60, cut: false })
      const report = view.inspect()
      rig.controller.observe(report)
      await rig.controller.done()
      if (report.renderSize.some((x, i) => x !== frame.size[i])) throw Error('Size changed')
      return rig.controller.inspect().cells
    }
    // Stop at a publication boundary. One producer part per submission ensures
    // that no other ten-part capture can complete during the following four.
    const target = id === 'tower' ? (api === 'webgpu' ? 3 : 1) : 6
    let cells,
      step = 0
    for (; step < limit; step++) {
      cells = await submit()
      if (cells.length === target) break
    }
    if (step === limit) throw Error('Unreached row count ' + cells.length)
    const before = JSON.stringify(cells)
    const { surface, confidence } = await lighting.readConfidence(view)
    const both = (await lighting.readLayers(view)).indirect
    async function sample(d, r) {
      diffuse = d
      reflection = r
      if (JSON.stringify(await submit()) !== before) throw Error('Published rows changed')
      return (await lighting.readLayers(view)).indirect
    }
    const neither = await sample(false, false)
    const reflected = await sample(false, true)
    const scattered = await sample(true, false)
    const repeated = await sample(true, true)
    const groups = { zero: [0, 0, 0, 0], positive: [0, 0, 0, 0] }
    for (let p = 0; p < surface.length; p++) {
      if (differs(both, repeated, p)) throw Error('Unstable control')
      if (!surface[p]) continue
      const row = groups[confidence[p] > 0 ? 'positive' : 'zero']
      row[0] += Number(differs(both, neither, p))
      row[1] += Number(differs(reflected, neither, p))
      row[2] += Number(differs(scattered, neither, p))
      row[3] += Number(differs(both, reflected, p))
    }
    return {
      source: frame.sourceKey,
      key: frame.viewKey,
      time: frame.time,
      step,
      cells: cells.map((c) => [c.cell, c.value.row]),
      stable: true,
      columns: ['both-none', 'reflection-none', 'diffuse-none', 'both-reflection'],
      groups,
    }
  } finally {
    view?.dispose()
    rig.dispose()
    renderer.dispose()
    device.dispose()
  }
}
