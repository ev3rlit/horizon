import { createRenderer, type RenderView } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { createFoley } from './foley'
import { walkingInput } from './input'
import { fromRelief, type Ground } from './terrain'
import { dashboard } from './dashboard'
import {
  driving,
  interact,
  travel,
  startJourney,
  separation,
  type Journey,
  type DriveInput,
} from './vehicle'
import { production, plan, world } from './scene'
import { duration } from './sequence'
import track from './audio/here-for-a-moment.wav?inline'

const main = document.querySelector('main')!
const canvas = document.querySelector('canvas')!
const status = document.querySelector('#status')!
const button = (id: string) => document.querySelector<HTMLButtonElement>('#' + id)!
const welcome = document.querySelector<HTMLElement>('#welcome')!
const camp = document.querySelector<HTMLElement>('#camp')!
const hint = document.querySelector<HTMLElement>('#hint')!
const rideBar = document.getElementById('rideBar')!
const rest = button('rest')
const foley = createFoley()
const film = production()
const controls = document.querySelector('nav')!
const toggle = document.querySelector<HTMLButtonElement>('#toggle')!
const sound = document.querySelector<HTMLButtonElement>('#sound')!
const full = document.querySelector<HTMLButtonElement>('#full')!
const seek = document.querySelector('input')!
const clock = document.querySelector('output')!
const audio = new Audio(track)
const params = new URLSearchParams(location.search)
const embedded = document.documentElement.classList.contains('embedded')
if (embedded) for (const element of main.querySelectorAll('[title]')) element.removeAttribute('title')
const width = Math.min(
  embedded ? 3840 : 2560,
  Math.max(464, Math.round(Number(params.get('width')) || 1392)),
)
const api = params.get('api') === 'webgl2' ? 'webgl2' : 'webgpu'
const backend = api === 'webgpu' ? 'WebGPU' : 'WebGL 2'
const preview = 96
const limit = (time: number) => Math.max(0, Math.min(duration, time))
const stamp = (time: number) =>
  Math.floor(time / 60) + ':' + String(Math.floor(time % 60)).padStart(2, '0')
let failed = false

function outputSize(): [number, number] {
  if (!embedded || !innerWidth || !innerHeight) return [width, Math.round(width / 2.32)]
  // Keep the long edge within the gallery's resolution budget after rotations.
  const scale = width / Math.max(innerWidth, innerHeight)
  return [Math.max(1, Math.round(innerWidth * scale)), Math.max(1, Math.round(innerHeight * scale))]
}

function fail(error: unknown, message = backend + '에서 장면을 그리지 못했습니다.') {
  console.error(error)
  failed = true
  audio.pause()
  rideBar.hidden = true
  foley.dispose()
  controls.hidden = welcome.hidden = camp.hidden = hint.hidden = rest.hidden = true
  main.classList.remove('quiet')
  status.textContent = message
  status.removeAttribute('hidden')
  document.querySelector('#retry')!.removeAttribute('hidden')
  const other = document.querySelector<HTMLAnchorElement>('#alternative')!
  const url = new URL(location.href)
  url.searchParams.set('api', api === 'webgpu' ? 'webgl2' : 'webgpu')
  other.href = url.href
  other.querySelector('span')!.textContent = api === 'webgpu' ? 'WebGL 2로 열기' : 'WebGPU로 열기'
  other.hidden = !!audio.error
}

function nameButton(button: HTMLButtonElement, label: string) {
  button.setAttribute('aria-label', label)
  if (!embedded) button.title = label + ' (' + button.getAttribute('aria-keyshortcuts') + ')'
}

function player(view: RenderView, first: number, ground: Ground) {
  let last = first
  let frames = 0
  let pending = false
  let resized = false
  let timer = 0
  let helpTimer = 0
  let walker: Journey | undefined
  let stopped = false
  let previous: number | undefined
  const input = walkingInput(main, () => (stopped ? undefined : walker), foley.unlock)

  // Only the gallery subscribes. The report stays in this window, without copying GPU data.
  const profiling = () => embedded && document.documentElement.dataset.profile === 'on'
  let segment = 0
  let submitted = 0
  function resetProfile() {
    if (!profiling()) return
    segment++
    window.dispatchEvent(new Event('everlight-reset'))
  }

  function soundFrame() {
    foley.update({
      time: walker?.time ?? audio.currentTime,
      walking: !!walker,
      vehicle: walker
        ? {
            distance: separation(walker),
            speed: Math.abs(walker.bike.speed),
            power: walker.bike.power,
            seat: walker.bike.seat,
            bank: walker.bike.bank,
            wet: walker.bike.wet,
            boost: walker.bike.boost,
          }
        : undefined,
      speed: walker?.speed ?? 0,
      phase: walker?.phase ?? 0,
      wet: walker?.wet ?? false,
      muted: audio.muted,
      paused: walker ? stopped : audio.paused,
    })
  }
  function record(time: number, actor?: Journey) {
    canvas.dataset.frames = String(++frames)
    canvas.dataset.time = String(time)
    if (actor) {
      const b = actor.bike
      canvas.dataset.vehicle = b.mode
      canvas.dataset.speed = String(b.speed)
      canvas.dataset.bikePosition = JSON.stringify([b.x, b.y, b.z])
      if (!stopped) dashboard(actor, help)
      canvas.dataset.position = JSON.stringify([actor.x, actor.y, actor.z])
      canvas.dataset.heading = String(actor.heading)
      canvas.dataset.steps = String(actor.step)
      canvas.dataset.wet = String(actor.wet)
    } else {
      seek.value = String(time)
      seek.style.setProperty('--progress', (100 * time) / duration + '%')
      seek.setAttribute('aria-valuetext', stamp(time))
      clock.value = stamp(time) + ' / ' + stamp(duration)
    }
  }
  const filmTime = () => (welcome.hidden ? limit(audio.currentTime) : preview)
  // Only a single camera submission may be in flight. When the last sample has
  // been presented, continue on the next animation frame with the same view.
  function requestFrame() {
    if (pending || failed) return
    pending = true
    requestAnimationFrame(async (now) => {
      try {
        const started = profiling() && !document.hidden ? performance.now() : undefined
        const actor = walker
        let applied: DriveInput | undefined
        if (actor && !stopped) {
          const riding = driving(actor.bike)
          applied = input.intent()
          travel(actor, applied, previous === undefined ? 0 : (now - previous) * 0.001, ground)
          previous = now
          if (driving(actor.bike) !== riding) resetProfile()
        }
        const time = actor?.time ?? filmTime()
        const resize = resized
        resized = false
        const current = segment
        if (resize) await view.update({ size: outputSize() })
        if (resize || time !== last || (actor && previous === now && time === duration)) {
          const shot = await film.drawAt(view, resize ? -1 : last, time, actor)
          if (started !== undefined && current === segment && profiling() && !document.hidden) {
            const cpu = performance.now() - started
            const report = view.inspect()
            // Device recovery may leave the last successful submission on screen.
            if (report.execution.submitted > submitted) {
              submitted = report.execution.submitted
              window.dispatchEvent(
                new CustomEvent('everlight-frame', {
                  detail: {
                    now,
                    cpu,
                    wait: 0,
                    report,
                    source: {
                      ...shot,
                      input: applied ?? null,
                      canvas: [canvas.width, canvas.height],
                      render: report.renderSize,
                      output: report.outputSize,
                      submission: report.submission,
                    },
                  },
                }),
              )
            }
          }
          record(time, actor)
          last = time
        }
        if (!actor && !walker && audio.ended && time === duration) explore()
        soundFrame()
      } catch (error) {
        fail(error)
      } finally {
        pending = false
      }
      if (resized || (walker ? !stopped : !audio.paused || filmTime() !== last)) requestFrame()
    })
  }
  function wake() {
    main.classList.remove('quiet')
    rest.classList.remove('idle')
    clearTimeout(timer)
    if (walker) timer = window.setTimeout(() => rest.classList.add('idle'), 2800)
    else if (!audio.paused) timer = window.setTimeout(() => main.classList.add('quiet'), 2400)
  }
  function help() {
    clearTimeout(helpTimer)
    hint.classList.remove('faded')
    helpTimer = window.setTimeout(() => hint.classList.add('faded'), 6200)
  }
  function pauseWalk(pause: boolean) {
    resetProfile()
    stopped = pause
    input.clear()
    previous = undefined
    rideBar.hidden = rest.hidden = hint.hidden = pause
    document.querySelector('#resume-label')!.textContent =
      walker && driving(walker.bike) ? '계속 달리기' : '계속 걷기'
    if (walker && !pause) dashboard(walker, help)
    camp.hidden = !pause
    if (!pause) {
      wake()
      help()
      requestFrame()
    }
    soundFrame()
  }
  function explore() {
    walker = startJourney(ground)
    audio.pause()
    controls.hidden = welcome.hidden = true
    main.classList.add('exploring')
    canvas.dataset.mode = 'walk'
    pauseWalk(false)
  }
  function beginWalk() {
    foley.unlock()
    explore()
  }
  function refresh() {
    if (failed || walker) return
    resetProfile()
    canvas.dataset.mode = 'intro'
    welcome.hidden = true
    controls.hidden = false
    controls.classList.toggle('playing', !audio.paused)
    nameButton(toggle, audio.paused ? '재생' : '일시정지')
    wake()
    requestFrame()
    soundFrame()
  }
  function play() {
    if (failed || walker) return
    foley.unlock()
    if (!audio.paused) return audio.pause()
    if (audio.currentTime >= duration) return explore()
    audio.play().catch((error) => {
      if (error.name !== 'AbortError') fail(error, '음원을 재생할 수 없습니다.')
    })
  }
  function jump(time: number) {
    const next = limit(time)
    if (next === duration) return beginWalk()
    audio.currentTime = next
    refresh()
  }
  function fullscreen() {
    if (embedded || !document.fullscreenEnabled) return
    const action = document.fullscreenElement ? document.exitFullscreen() : main.requestFullscreen()
    action.catch((error) => console.warn(error))
  }
  function resume() {
    foley.unlock()
    pauseWalk(false)
  }
  function mute() {
    audio.muted = !audio.muted
    nameButton(sound, audio.muted ? '소리 켜기' : '음소거')
    sound.classList.toggle('silent', audio.muted)
    button('volume').textContent = audio.muted ? '소리 켜기' : '소리 끄기'
    soundFrame()
  }
  function mountOrLeave() {
    if (!walker || stopped) return
    foley.unlock()
    interact(walker, ground)
  }
  function changeCamera() {
    if (!walker || stopped || !driving(walker.bike)) return
    walker.bike.nearView = !walker.bike.nearView
  }
  button('action').onclick = mountOrLeave
  button('camera').onclick = changeCamera
  button('go').onclick = toggle.onclick = canvas.onclick = play
  button('skip').onclick = button('walk').onclick = button('home').onclick = beginWalk
  button('resume').onclick = resume
  rest.onclick = () => pauseWalk(true)
  button('replay').onclick = () => {
    walker = undefined
    stopped = false
    rideBar.hidden = camp.hidden = hint.hidden = rest.hidden = true
    main.classList.remove('exploring')
    jump(0)
    play()
  }
  audio.onplay = audio.onpause = audio.onended = refresh
  audio.onseeked = requestFrame
  seek.oninput = () => jump(seek.valueAsNumber)
  button('restart').onclick = () => jump(0)
  full.hidden = button('expand').hidden = embedded || !document.fullscreenEnabled
  full.onclick = button('expand').onclick = fullscreen
  document.onfullscreenchange = () => {
    const label = document.fullscreenElement ? '전체 화면 종료' : '전체 화면'
    nameButton(full, label)
    button('expand').textContent = label
    wake()
  }
  sound.onclick = button('volume').onclick = mute
  document.onvisibilitychange = () => {
    if (!document.hidden) return
    if (walker) pauseWalk(true)
    else {
      resetProfile()
      audio.pause()
    }
  }
  window.addEventListener('pagehide', () => foley.dispose())
  document.onpointermove = main.onpointerdown = wake
  main.addEventListener('focusin', wake)
  document.onkeydown = (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || failed) return
    const code = event.code
    wake()
    if (
      code === 'Enter' &&
      event.target instanceof HTMLButtonElement &&
      event.target.matches(':focus-visible')
    )
      return
    if (code === 'Enter') event.preventDefault()
    if (walker && !stopped && input.key(code)) {
      event.preventDefault()
      return
    }
    if (!walker && (code === 'ArrowRight' || code === 'ArrowLeft')) {
      event.preventDefault()
      jump(audio.currentTime + (code === 'ArrowRight' ? 5 : -5))
      return
    }
    if (code === 'Space') event.preventDefault()
    if (event.repeat) return
    if (code === 'KeyF') fullscreen()
    if (code === 'KeyM') mute()
    if (walker) {
      if (code === 'KeyE') mountOrLeave()
      if (code === 'KeyV') changeCamera()
      if (code === 'KeyH') help()
      if (code === 'KeyP' || code === 'Escape' || code === 'Space') stopped ? resume() : pauseWalk(true)
      if (code === 'KeyR') beginWalk()
    } else {
      if (code === 'Enter') beginWalk()
      if (code === 'Space') play()
      if (code === 'KeyR') jump(0)
    }
  }
  record(first)
  document.querySelector('#backend')!.textContent = backend
  status.setAttribute('hidden', '')
  if (first === duration) explore()
  else if (params.has('time')) jump(first)
  else {
    welcome.hidden = false
    canvas.dataset.mode = 'preview'
  }
  canvas.dataset.api = api
  if (embedded) {
    const fit = () => {
      const [w, h] = outputSize()
      if (canvas.width === w && canvas.height === h) return
      resetProfile()
      resized = true
      requestFrame()
    }
    window.addEventListener('resize', fit)
    fit()
  }
}

async function start() {
  if (api === 'webgpu' && !navigator.gpu) {
    fail(
      new Error('WebGPU unavailable'),
      'WebGPU를 사용할 수 없습니다. WebGPU를 지원하는 브라우저에서 HTTPS나 로컬 주소로 열어 주세요.',
    )
    return
  }
  const make = () => (api === 'webgpu' ? createWebGPUDevice({ canvas }) : createWebGL2Device({ canvas }))
  const renderer = createRenderer({
    device: await make(),
    recover: make,
    modules: [film.module],
    ...(embedded && { execution: { resolution: 'native', mode: 'auto', trace: 'counters' } }),
  })
  try {
    const first = params.has('play')
      ? duration
      : params.has('time')
        ? limit(Number(params.get('time')) || 0)
        : preview
    const view = await renderer.view({
      id: 'intro',
      document: plan,
      world,
      camera: film.lens(preview),
      size: outputSize(),
    })
    view.render({ time: preview, delta: 0 })
    const ground = fromRelief(await view.capture('relief'))
    film.survey(ground)
    if (first !== preview) await film.drawAt(view, preview, first)
    await renderer.device.idle()
    if (!failed) player(view, first, ground)
  } catch (error) {
    renderer.dispose()
    renderer.device.dispose()
    throw error
  }
}
audio.onerror = () => fail(audio.error, '음원을 읽을 수 없습니다.')
start().catch((error) => fail(error))
