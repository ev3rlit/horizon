import { mountBasalt } from './level'
import './style.css'
import { controls } from './controls'

export async function startBasalt(root: HTMLElement, query = new URLSearchParams(location.search)) {
  root.innerHTML =
    '<canvas id="field" tabindex="0" aria-label="화산섬 탐색"></canvas><div class="spinner" aria-label="불러오는 중"></div><output role="alert" hidden></output>'
  const canvas = root.querySelector('canvas')!
  const loading = root.querySelector<HTMLElement>('.spinner')!
  delete document.body.dataset.error
  function fail(error: unknown) {
    document.body.dataset.error = String(error)
    loading.hidden = true
    const message = root.querySelector('output')!
    message.hidden = false
    message.textContent = String(error)
  }
  try {
    const level = await mountBasalt(canvas, {
      api:
        query.get('api') === 'webgl2' ? 'webgl2' : query.get('api') === 'webgpu' ? 'webgpu' : undefined,
      h: query.get('h') === '2160' ? 2160 : 1080,
      view: Number(query.get('view')),
      time: Number(query.get('time')),
      paused: query.get('paused') === '1',
      wind: query.get('wind') !== '0',
      profile: query.get('profile') === '1',
      heightScale: query.has('heightScale') ? Number(query.get('heightScale')) : undefined,
      onError: fail,
    })
    const jobs = new AbortController()
    const { signal } = jobs
    const update = controls(root, level, query, signal)
    canvas.addEventListener(
      'basalt:frame',
      () => {
        loading.hidden = true
        Object.assign(document.body.dataset, canvas.dataset)
        update()
      },
      { signal },
    )
    function dispose() {
      jobs.abort()
      level.dispose()
      root.replaceChildren()
    }
    window.addEventListener(
      'pagehide',
      (e) => {
        if (!e.persisted) dispose()
      },
      { signal },
    )
    return { ...level, dispose }
  } catch (error) {
    fail(error)
    throw error
  }
}
