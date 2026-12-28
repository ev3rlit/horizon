import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { type Route, valleyPolicy } from './input'
import { replay } from './replay'
const canvas = document.querySelector('canvas')!
const info = document.querySelector('output')!
const slider = document.querySelector('input')!
const play = document.querySelector<HTMLButtonElement>('#play')!
const url = new URL(location.href)
const param = url.searchParams
const route = (['C', 'D'].find((v) => v === param.get('route')) ?? 'C') as Route
const size = valleyPolicy.sizes[param.get('h') === '2160' ? 1 : 0]
const api = param.get('api') === 'webgl2' ? 'webgl2' : 'webgpu'
for (const id of ['C', 'D']) {
  const a = document.createElement('a')
  const path = new URL(url)
  path.searchParams.set('route', id)
  path.searchParams.delete('i')
  a.href = path.href
  a.textContent = id
  if (id === route) a.setAttribute('aria-current', 'true')
  play.before(a)
}
async function start() {
  canvas.width = size[0]
  canvas.height = size[1]
  const device = await (api === 'webgpu'
    ? createWebGPUDevice({ canvas })
    : createWebGL2Device({ canvas }))
  const run = replay(device, size, route)
  let i = Math.max(0, Math.min(600, Math.trunc(Number(param.get('i')) || 0)))
  let playing = false,
    profile = param.get('profile') === '1',
    busy = false,
    last = -1,
    text = ''
  const show = () => {
    info.textContent = profile ? text : ''
  }
  async function tick() {
    if (busy) return
    busy = true
    try {
      const requested = i
      const scene = await run.step(requested)
      const inspector = scene.view.inspect()
      const selection = inspector.far!.selection
      text = [
        api + ' · ' + size.join(' × ') + ' · ' + route + ' ' + requested + '/600',
        '제출 후보 ' +
          inspector.metrics['render.far.instances'] +
          '  묶음 ' +
          inspector.metrics['render.far.batches'],
        '허용 오차 초과 ' +
          selection.draws.filter((d) => d.status === 'overLimit').length +
          ' / ' +
          selection.draws.length,
        '전송 ' + (inspector.metrics['render.far.bytes'] / 1048576).toFixed(2) + ' MiB',
      ].join('\n')
      canvas.dataset.step = String(requested)
      last = requested
      show()
      if (playing && i === requested) i = (i + 1) % 601
      slider.value = String(i)
      if (i !== last) requestAnimationFrame(tick)
    } catch (error) {
      playing = false
      info.textContent = String(error)
      console.error(error)
    } finally {
      busy = false
    }
  }
  play.onclick = () => {
    playing = !playing
    play.textContent = playing ? 'Ⅱ' : '▶'
    if (playing) void tick()
  }
  slider.oninput = () => {
    i = slider.valueAsNumber
    void tick()
  }
  document.querySelector<HTMLButtonElement>('#report')!.onclick = () => {
    profile = !profile
    show()
  }
  addEventListener(
    'pagehide',
    () => {
      playing = false
      run.dispose()
      device.dispose()
    },
    { once: true },
  )
  await tick()
}
if (['A', 'B'].includes(param.get('route') ?? '')) {
  param.delete('route')
  param.delete('i')
  location.replace('../meadow/?' + param.toString())
} else
  start().catch((e) => {
    info.textContent = String(e)
    console.error(e)
  })
