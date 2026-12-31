import { frameCount, hz, playback, view } from '../spatial-scan/hybrid-observations'
import { open, type Policy } from '../spatial-scan/hybrid-renderer'
import type { scanChoices } from '../spatial-scan/choices'
import { api, busy, pauseIcon, q } from './hud'
import { demoId } from './navigation'
import type { ProfilePanel } from './profile-panel'

/** The shared gallery owns navigation. The scan session owns its native camera and light cache. */
export async function renderScan(
  choice: (typeof scanChoices)[number],
  lighting: { policy: Policy; edit: boolean },
  signal: AbortSignal,
  profiler: ProfilePanel,
  fail: (error: unknown) => void,
) {
  const observation = view(choice.observation)
  const play = playback(observation)
  const canvas = document.createElement('canvas')
  canvas.width = observation.size[0]
  canvas.height = observation.size[1]
  canvas.ariaLabel = choice.title
  canvas.style.objectFit = 'contain'
  canvas.style.cursor = 'default'
  canvas.dataset.api = api.value
  const notice = document.createElement('output')
  notice.className = 'scan-notice'
  notice.hidden = true
  q('#screen').replaceChildren(canvas, notice)

  let paused = false
  let last = 0
  function pause() {
    paused = !paused
    last = 0
    pauseIcon(paused)
    profiler.reset()
  }
  q('#pause').addEventListener('click', pause, { signal })
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.repeat || e.altKey || e.metaKey || e.ctrlKey || e.target instanceof HTMLSelectElement) return
      if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return
      if (e.code === 'KeyP' || e.code === 'Space') {
        e.preventDefault()
        pause()
      }
      if (e.code === 'KeyR') q('#reset').click()
    },
    { signal },
  )

  const session = await open(canvas, api.value === 'webgpu' ? 'webgpu' : 'webgl2')
  if (signal.aborted) {
    session.dispose()
    return
  }
  let clock = 0
  let frames = 0
  let lastFrame: ReturnType<typeof play> | undefined
  let lastEdit = false
  let lastPolicy: Policy | undefined
  let index = -1
  let preparing = true
  let raf = 0
  let current = Promise.resolve()
  const pending: Promise<void>[] = []
  let failed = false
  function error(reason: unknown) {
    if (!signal.aborted && !failed) fail(reason)
    failed = true
  }

  async function draw(now: number) {
    const started = performance.now()
    const { policy, edit } = lighting
    if (paused && !preparing && lastPolicy === policy && lastEdit === edit) return
    if (last && !paused) clock = (clock + (Math.min(now - last, 100) * hz) / 1000) % frameCount
    last = now
    const next = Math.floor(clock)
    if (!lastFrame || index !== next || lastEdit !== edit) {
      lastFrame = play(edit ? 'edit' : 'cold', next)
      lastEdit = edit
      index = next
    }
    lastPolicy = policy
    const sent = await session.draw(lastFrame, policy)
    const submitted = performance.now()
    pending.push(sent.done.catch(error))
    if (pending.length >= 3) await pending.shift()
    if (signal.aborted || failed) return
    const { stats } = sent
    preparing = stats.preparing || stats.pendingSelection
    notice.hidden = !stats.unsupported
    if (stats.unsupported) notice.textContent = '직접광으로 표시 중 · ' + stats.unsupported
    canvas.dataset.policy = stats.policy
    canvas.dataset.rendered = lastFrame.viewKey
    canvas.dataset.edit = String(edit)
    canvas.dataset.frame = String(index)
    busy.hidden = true
    document.body.dataset.demo = demoId(choice.id)
    document.body.dataset.frames = String(++frames)
    if (profiler.active && !paused && session.report) {
      const sample = {
        now,
        started,
        cpu: submitted - started,
        wait: performance.now() - submitted,
        report: session.report,
      }
      profiler.record(sample)
    }
  }

  function tick(now: number) {
    if (signal.aborted || failed) return
    current = draw(now)
      .then(() => {
        if (!signal.aborted && !failed) raf = requestAnimationFrame(tick)
      })
      .catch(error)
  }
  raf = requestAnimationFrame(tick)
  return async () => {
    cancelAnimationFrame(raf)
    await current
    await Promise.all(pending)
    session.dispose()
  }
}
