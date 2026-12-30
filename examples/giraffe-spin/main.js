import { giraffe } from './giraffe.js'
import { display } from './display.js'
import { effects } from './effects.js'
import { pasture } from './feeding.js'
import { game } from './motion.js'
import { clamp } from './savanna.js'

const $ = (id) => document.getElementById(id)
const status = $('loading'),
  scene = $('scene'),
  fx = $('fx'),
  evolution = $('evolve'),
  sprint = $('sprint'),
  eat = $('eat'),
  jump = $('jump'),
  pad = $('pad')
async function start() {
  const animal = await giraffe(MODEL)
  const food = pasture()
  const play = game(animal, undefined, food),
    render = display(scene, animal, food),
    overlay = effects(fx)
  const keys = new Set()
  const view = { yaw: 0, pitch: 0.058, zoom: 1 }
  let needsFrame = true,
    paused = false,
    stickX = 0,
    stickY = 0,
    boost = false,
    drag,
    joystick,
    previous = 0
  const keycaps = [...document.querySelectorAll('kbd')]
  function release() {
    keys.clear()
    stickX = stickY = 0
    boost = false
    drag = joystick = undefined
    $('nub').style.transform = ''
    sprint.classList.remove('down')
    for (const k of keycaps) k.classList.remove('down')
  }
  function change() {
    if (paused) return
    play.evolve()
  }
  function pause() {
    release()
    paused = !paused
    document.body.classList.toggle('paused', paused)
    const text = paused ? '계속하기' : '일시 정지'
    $('pause').title = text
    $('pause').setAttribute('aria-label', text)
    needsFrame = true
    previous = 0
  }
  $('pause').onclick = pause
  evolution.onclick = change
  jump.onclick = () => {
    if (!paused) play.jump()
  }
  eat.onclick = () => {
    if (!paused) play.eat()
  }
  const eatLabel = eat.querySelector('span'),
    evolveLabel = evolution.querySelector('span')
  $('reset').onclick = () => {
    needsFrame = true
    Object.assign(view, { yaw: 0, pitch: 0.058, zoom: 1 })
  }
  const full = $('full')
  if (!document.fullscreenEnabled) full.hidden = true
  document.addEventListener('fullscreenchange', () => {
    const label = document.fullscreenElement ? '전체 화면 종료' : '전체 화면'
    full.title = label
    full.setAttribute('aria-label', label)
  })
  full.onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      full.hidden = true
    }
  }
  function key(e) {
    if (e.type === 'keydown' && (e.metaKey || e.ctrlKey || e.altKey)) return
    const code = e.code.replace(/^Key/, '').replace(/^Shift(Left|Right)/, 'Shift')
    if (!['W', 'A', 'S', 'D', 'F', 'Shift', 'P', 'Space', 'E'].includes(code)) return
    e.preventDefault()
    if (e.repeat) return
    const down = e.type === 'keydown'
    if (down && code === 'P') {
      pause()
      return
    }
    if (paused) return
    if (down && code === 'Space') play.jump()
    if (down && code === 'E') play.eat()
    if (down && ['W', 'A', 'S', 'D'].includes(code)) play.cancel()
    if (down && code === 'F') change()
    if (down) keys.add(code)
    else keys.delete(code)
    keycaps.find((k) => k.textContent === code)?.classList.toggle('down', down)
  }
  addEventListener('keydown', key)
  addEventListener('keyup', key)
  addEventListener('blur', release)
  document.addEventListener('visibilitychange', () => {
    release()
    previous = 0
  })
  scene.onpointerdown = (e) => {
    scene.setPointerCapture(e.pointerId)
    drag = e
  }
  scene.onpointermove = (e) => {
    if (drag?.pointerId !== e.pointerId) return
    needsFrame = true
    view.yaw -= (e.clientX - drag.clientX) * 0.007
    view.pitch = clamp((view.pitch + 0.1 + (e.clientY - drag.clientY) * 0.005) / 1.31) * 1.31 - 0.1
    drag = e
  }
  scene.onlostpointercapture = () => {
    drag = undefined
  }
  scene.onwheel = (e) => {
    e.preventDefault()
    needsFrame = true
    view.zoom = 0.76 + clamp((view.zoom * Math.exp(e.deltaY * 0.001) - 0.76) / 1.16) * 1.16
  }
  pad.onpointerdown = (e) => {
    pad.setPointerCapture(e.pointerId)
    play.cancel()
    joystick = e.pointerId
    pad.onpointermove(e)
  }
  pad.onpointermove = (e) => {
    if (e.pointerId !== joystick) return
    const b = pad.getBoundingClientRect(),
      dx = e.clientX - b.left - b.width / 2,
      dy = e.clientY - b.top - b.height / 2
    const d = Math.max(34, Math.hypot(dx, dy))
    stickX = dx / d
    stickY = dy / d
    $('nub').style.transform = 'translate(' + stickX * 34 + 'px,' + stickY * 34 + 'px)'
  }
  pad.onlostpointercapture = () => {
    stickX = stickY = 0
    joystick = undefined
    $('nub').style.transform = ''
  }
  sprint.onpointerdown = (e) => {
    sprint.setPointerCapture(e.pointerId)
    boost = true
    sprint.classList.add('down')
  }
  sprint.onlostpointercapture = () => {
    boost = false
    sprint.classList.remove('down')
  }
  function resize() {
    needsFrame = true
    const ratio = Math.min(devicePixelRatio, 1.8, Math.sqrt(2200000 / (innerWidth * innerHeight)))
    for (const c of [scene, fx]) {
      c.width = Math.round(innerWidth * ratio)
      c.height = Math.round(innerHeight * ratio)
    }
  }
  resize()
  addEventListener('resize', resize)
  function tick(stamp) {
    if (paused && !needsFrame) {
      requestAnimationFrame(tick)
      return
    }
    needsFrame = false
    const dt = paused || !previous ? 0 : Math.min(0.1, (stamp - previous) / 1000)
    previous = stamp
    const held = (k) => Number(keys.has(k))
    const state = play.update(dt, {
      ...view,
      aspect: scene.width / scene.height,
      horizontal: held('D') - held('A') + stickX,
      vertical: held('S') - held('W') + stickY,
      sprint: boost || keys.has('Shift'),
    })
    animal.animate(state)
    play.bite(animal.mouth)
    const next = state.growing ? '회귀' : '진화'
    if (evolveLabel.textContent !== next) evolveLabel.textContent = next
    if (eatLabel.textContent !== state.eatLabel) eatLabel.textContent = state.eatLabel
    eat.classList.toggle('active', !!state.feeding)
    jump.classList.toggle('active', !!state.jump)
    render(state)
    overlay(state.progress, state.growing, state.feet, state.jump?.rise ? 0 : state.running, state.time)
    status.hidden = true
    requestAnimationFrame(tick)
  }
  scene.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    paused = true
    needsFrame = false
    status.textContent = '그래픽 연결을 복구하는 중…'
    status.hidden = false
  })
  scene.addEventListener('webglcontextrestored', () => location.reload())
  tick(0)
}
start().catch((e) => {
  status.textContent = e.message
  console.error(e)
})
