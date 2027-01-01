import { openScene, type Edit } from './scene'
import { retireCanvas } from './canvas'
import './viewer.css'

/** The same editable fixture runs in the editor's sample list and as a standalone app. */
export async function openBand(root: HTMLElement, editor = false) {
  const backend = new URLSearchParams(location.search).get('api') === 'webgl2' ? 'webgl2' : 'webgpu'
  const app = document.createElement('section')
  app.className = 'band-lab'
  document.title = '두 창 · Virtualized Radiance'
  const names = ['왼쪽 창', '오른쪽 창', '먼 시점', '벽', '거울']
  app.innerHTML = `
    <article>
      <header>
        <strong>EVERLIGHT &nbsp; / &nbsp; RADIANCE</strong>
        <span>${editor ? '에디터' : '독립 실행'} · ${backend === 'webgpu' ? 'WebGPU' : 'WebGL 2'}</span>
      </header>
      <h1>두 창의 빛</h1>
      <p>점등 위치를 바꾸면 먼 시점과 벽은 같은 값을 유지하고 거울은 왼쪽 창만 따라갑니다.</p>
      <figure>
        <canvas width="1920" height="1080" aria-label="창 두 개와 세 관측점의 선형 측정값"></canvas>
        <figcaption>${names.map((name, i) => `<div><span>${name}</span><output>—</output><small>${i === 3 ? 'W/m²' : 'W/(m²·sr)'}</small></div>`).join('')}</figcaption>
      </figure>
      <div class="band-actions">
        <button data-control="swap">점등 위치 교체</button>
        <button data-control="block" aria-pressed="false">왼쪽 가림막</button>
        <button data-control="blackout">정전</button>
        <button data-control="restore">원복</button>
      </div>
      <footer><span>500–600 nm</span><span role="status">장치 준비 중</span></footer>
    </article>`
  root.replaceChildren(app)
  const initial = { left: 10, right: 0, blocked: false }
  let state: Edit = initial,
    disposed = false
  const status = app.querySelector<HTMLElement>('[role=status]')!
  const block = app.querySelector<HTMLButtonElement>('[data-control=block]')!
  const buttons = [...app.querySelectorAll('button')]
  const busy = (value: boolean) =>
    buttons.forEach((b) => {
      b.disabled = value
    })
  busy(true)
  const canvas = app.querySelector('canvas')!
  let scene: Awaited<ReturnType<typeof openScene>>
  function dispose() {
    if (disposed) return
    disposed = true
    for (const button of buttons) button.onclick = null
    try {
      scene?.dispose()
    } finally {
      retireCanvas(canvas, backend)
    }
  }
  function close() {
    dispose()
    app.remove()
  }
  async function update(next?: Edit) {
    busy(true)
    try {
      const result = await scene.draw(next)
      if (disposed) return
      if (next) state = next
      const outputs = app.querySelectorAll('output')
      result.gpu.forEach((v, i) => {
        outputs[i].value = v.toFixed(4)
      })
      block.setAttribute('aria-pressed', String(state.blocked))
      status.textContent = `판 ${result.version.revision} · 전송 ${result.upload * 4} B`
      app.dataset.revision = String(result.version.revision)
      busy(false)
    } catch (e) {
      if (!disposed) status.textContent = String(e)
      throw e
    }
  }
  try {
    scene = await openScene(canvas, backend, initial)
    await update()
  } catch (e) {
    close()
    throw e
  }
  for (const button of buttons)
    button.onclick = () => {
      const action = button.dataset.control
      const next =
        action === 'swap'
          ? { ...state, left: state.right, right: state.left }
          : action === 'block'
            ? { ...state, blocked: !state.blocked }
            : action === 'blackout'
              ? { ...state, left: 0, right: 0 }
              : initial
      void update(next).catch(dispose)
    }
  return close
}
