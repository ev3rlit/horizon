/** Test-only scene for the real radiance-band viewer in both Vite hosts. */
import type { Edit } from '../../../../examples/rendering/radiance-band/scene'
import { createWebGL2Device } from '../../src/device/webgl2'
import { createWebGPUDevice } from '../../src/device/webgpu'
import { frame, present, simpleToneMap, surfaces, standardMaterial } from '../../src/features'
import { render } from '../../src/render'
import { createRenderer, sceneData, sceneHost, inspectRender } from '../../src/host'
import { planeScreenPass } from '../../src/radiance/device-screen'
import { lab, pose } from './radiance-screen.entry'

export const sample = { x: 585, y: 315, width: 1, height: 1 }
export async function openScene(canvas: HTMLCanvasElement, api: 'webgpu' | 'webgl2', initial: Edit) {
  const { source, tiles, screen, grant } = lab()
  const pass = planeScreenPass(source, tiles, screen)
  const root = canvas.closest<HTMLElement>('.band-lab')!
  // Keep the existing host, canvas, input handlers and controls. The fixture
  // needs native 1:1 pixels and its four linear channels have the same unit.
  root.querySelector('article')!.style.width = screen.width + 'px'
  root.querySelector('figure')!.style.border = 'none'
  root.querySelector('h1')!.textContent = 'FHD · 대역별 광수송'
  root.querySelector('p')!.textContent = '점등 위치를 교체하면 광원 배열이 좌우로 바뀝니다.'
  const labels = ['직접광', '간접광', '정반사', '합계', '표시 신호']
  root.querySelectorAll('figcaption span').forEach((s, i) => (s.textContent = labels[i]))
  root
    .querySelectorAll('figcaption small')
    .forEach((s, i) => (s.textContent = i === 4 ? 'sRGB' : 'W/(m²·sr)'))
  canvas.setAttribute('aria-label', 'FHD 복사휘도 측정')
  const device =
    api === 'webgpu' ? await createWebGPUDevice({ canvas }) : await createWebGL2Device({ canvas })
  const renderer = createRenderer({ device, modules: [sceneHost(), pass.host] })
  let click: MouseEvent | undefined
  function record(event: MouseEvent) {
    if (event.target instanceof Element && event.target.closest('[data-control]')) click = event
  }
  root.addEventListener('click', record, true)
  function dispose() {
    root.removeEventListener('click', record, true)
    renderer.dispose()
    device.dispose()
    source.release()
    grant.revoke()
  }
  try {
    const preview = render.feature(
      'lab.preview',
      { category: 'debug', description: 'Full-screen band.' },
      render.pass.image('lab.signal', {
        reads: [render.read(pass.output, { as: 'signal' })],
        writes: [render.write('scene.resolved', { as: 'color', stage: 'resolve' })],
        program: render.wgsl`
          fn kernel(id:vec3u)->Out{
            let l=textureLoad(signal,vec2i(id.xy),0).w;
            return Out(vec4f(vec3f(l),1.0));
          }`,
      }),
    )
    const view = await renderer.view({
      id: 'screen',
      world: screen.world,
      size: [screen.width, screen.height],
      retain: true,
      document: render.define(
        'lab',
        sceneData({ textureSize: 64 }),
        frame(),
        surfaces(),
        standardMaterial('stone'),
        pass.document,
        preview,
        simpleToneMap(),
        present(),
      ),
      // A fixed 1/8 preview multiplier. It does not convert physical units.
      camera: {
        aperture: 2,
        shutter: 0.5,
        iso: 120,
        position: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        fov: 1,
        near: 0.1,
      },
    })
    let revision = 0
    async function draw(edit = initial) {
      const event = click
      click = undefined
      if (revision && !event?.isTrusted) throw Error('Missing browser input')
      const start = event?.timeStamp ?? performance.now()
      const state = pass.expose({
        ...pose(0),
        revision: ++revision,
        reverse: edit.right > edit.left,
        gain: (edit.left + edit.right) / 10,
        shutter: edit.blocked ? -1.85 : pose(0).shutter,
      })
      view.render({ time: (revision - 1) / 60, delta: 1 / 60 })
      const submitted = performance.now()
      const [linear, resolved, display] = await Promise.all([
        view.capture(pass.output, { region: sample }),
        view.capture('scene.resolved', { region: sample }),
        view.capture('display.color', { region: sample }),
      ])
      pass.guard(state)
      const complete = performance.now()
      const report = view.inspect()
      const gpu = [...linear.data, display.data[0]]
      const bytes = report.metrics['render.field.uploadBytes'] ?? 0
      const receipt = {
        start,
        revision,
        frame: report.frame,
        submission: report.submission,
        bytes,
        gpu,
        beforeTone: resolved.data[0],
        cpuMs: submitted - start,
        readbackMs: complete - start,
        size: report.renderSize,
        addresses: pass.addresses,
        cells: tiles.pages.length * tiles.spec.side ** 3,
      }
      canvas.dataset.receipt = JSON.stringify(receipt)
      return { gpu, version: { revision }, upload: bytes / 4, receipt }
    }
    // The viewer's initial draw has exactly pose(0). Keep its resources and
    // deliver a monotone input stream without the diagnostic pixel captures.
    function stream(tick: number) {
      if (!revision || tick + 1 < revision) throw Error('Unexpected viewer revision')
      if (revision !== tick + 1) revision = pass.expose(pose(tick)).revision
      view.render({ time: tick / 60, delta: 1 / 60 })
      const { timings, memory } = inspectRender(view)
      return {
        revision,
        cpuMs: timings.cpu,
        gpuMs: timings.gpu,
        gpuFrame: timings.gpuFrame,
        frame: timings.frame,
        estimatedBytes: memory.estimatedBytes,
        uploadBytes: timings.metrics['render.field.uploadBytes'] ?? 0,
      }
    }
    return { draw, stream, dispose }
  } catch (error) {
    dispose()
    throw error
  }
}
export type Receipt = Awaited<ReturnType<Awaited<ReturnType<typeof openScene>>['draw']>>['receipt']
