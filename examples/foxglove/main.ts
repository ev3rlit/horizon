import { hudValues } from './presentation'
import './style.css'
import { createView } from './view'
import { chart, synergy, guide } from './map'
import { createRun, restoreRun, choose, step, reroll, dashDelay, type Effect } from './game'
import { creatures, tick, skills, upgrades, waves } from './rules'
import { soundscape } from './audio'
import { icon, portrait } from './icons'

const $ = (id: string) => document.getElementById(id)!
const canvas = document.querySelector('canvas')!
const audio = soundscape()
let s = createRun()
document.body.insertAdjacentHTML(
  'beforeend',
  `
<div id="shade"></div>
<header>
 <div class="status">
 <div class="portrait">${portrait}<b id="level"></b></div>
 <div class="vitals">
  <div class="bar"><i id="hp"></i><span id="health"></span>${icon('heart')}</div>
  <div class="bar small"><i id="xp"></i></div>
 </div></div>
 <div class="clock"><strong id="timer">00:00</strong><span id="wave"></span></div>
 <div class="controls"><div class="score">${icon('skull')}<b id="kills">0</b></div>
 <button id="sound" aria-label="소리 끄기">${icon('sound')}</button>
 <button id="pause" aria-label="일시정지">${icon('pause')}</button></div>
</header>
<div id="boss" hidden>고목의 파수꾼<div class="bar small"><i id="enemyHP"></i></div></div>
<div id="map" hidden></div>
<div id="combo" hidden></div>
<div id="notice"></div>
<div id="rack"></div>
<div id="hint"><span class="keys"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 이동</span><span class="touch">화면을 드래그해서 이동</span><em></em>자동 공격</div>
<button id="dash" aria-label="돌진"><i></i>${icon('dash')}<b></b><small>SPACE</small></button>
<div id="stick" hidden><i></i></div>
<button id="resume" hidden>저장한 숲 이어하기</button>
<div id="overlay" hidden></div>
<div id="loading">여우숲을 불러오는 중…</div>
`,
)
const sound = $('sound'),
  pause = $('pause'),
  dash = $('dash'),
  overlay = $('overlay'),
  stick = $('stick')
const keys = new Set<string>()
const move: Record<string, [number, number]> = {
  KeyA: [-1, 0],
  KeyD: [1, 0],
  KeyW: [0, -1],
  KeyS: [0, 1],
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
}
let pointer = -1,
  dx = 0,
  dz = 0,
  ox = 0,
  oy = 0,
  rush = false,
  prior = '',
  rack = '',
  lost = false
function resetInput() {
  keys.clear()
  pointer = -1
  dx = dz = 0
  rush = false
  stick.hidden = true
}
function togglePause() {
  if (lost) return
  if (s.mode === 'pause') s.mode = s.frame ? 'play' : 'ready'
  else if (s.mode === 'play' || s.mode === 'ready') s.mode = 'pause'
  resetInput()
}
const slot = 'everlight.foxglove.checkpoint.v2'
const resume = $('resume')
function hasSave() {
  try {
    return !!localStorage.getItem(slot)
  } catch {
    return false
  }
}
function save() {
  if (!s.frame || (s.mode !== 'pause' && s.mode !== 'choose')) return
  const button = $('save')
  try {
    localStorage.setItem(slot, JSON.stringify(s.stats.run.snapshot()))
    button.textContent = '저장 완료 · ' + clock(s.frame)
  } catch {
    button.textContent = '저장 실패 · 저장 공간 확인'
  }
}
function replaceRun(next: ReturnType<typeof createRun>) {
  s.stats.run.dispose()
  s = next
  prior = ''
  rack = ''
  elapsed = 0
  t = s.frame * tick
  resetInput()
  audio.reset(s.frame)
  view.reset()
  $('map').replaceChildren()
  document.querySelectorAll('.damage').forEach((e) => e.remove())
  for (const id of ['notice', 'shade']) for (const a of $(id).getAnimations()) a.cancel()
}
function restart() {
  if (s.mode === 'loss' || s.mode === 'victory') replaceRun(createRun(s.seed + 1))
}
resume.onclick = () => {
  if (s.mode !== 'ready' || lost) return
  try {
    const next = restoreRun(JSON.parse(localStorage.getItem(slot) ?? 'null'))
    if (!next.frame || (next.mode !== 'pause' && next.mode !== 'choose')) {
      next.stats.run.dispose()
      throw Error('Not an active checkpoint')
    }
    if (next.mode === 'pause') next.mode = 'play'
    replaceRun(next)
  } catch {
    resume.textContent = '이어하기 실패 · 이동하면 새로 시작'
  }
}
const clock = (frame: number) =>
  [Math.floor(frame / 3600), Math.floor(frame / 60) % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':')
const active = () => s.mode === 'ready' || s.mode === 'play'
function panel() {
  if (!active()) document.querySelectorAll('.damage').forEach((e) => e.remove())
  overlay.hidden = active()
  pause.toggleAttribute('disabled', !active())
  sound.toggleAttribute('inert', !active())
  resume.hidden = s.mode !== 'ready' || !hasSave()
  resume.textContent = '저장한 숲 이어하기'
  dash.hidden = !active()
  $('hint').hidden = s.mode !== 'ready'
  overlay.replaceChildren()
  if (active()) return
  resetInput()
  const picking = s.mode === 'choose',
    paused = s.mode === 'pause'
  const title = picking
    ? '축복 선택'
    : paused
      ? '일시정지'
      : s.mode === 'victory'
        ? '숲을 지켜냈어요'
        : '여정이 끝났어요'
  overlay.innerHTML = `<section role="dialog" tabindex="-1" aria-modal="true" aria-label="${title}">
 <div class="eyebrow">${picking ? 'LEVEL ' + (s.stats.read('level') + 1) : 'FOXGLOVE'}</div>
 <h1>${title}</h1>
 ${
   picking
     ? `<div class="choices">${s.choices
         .map((k, i) => {
           const a = upgrades[k]
           return `<button style="--accent:${a.color}"><kbd>${i + 1}</kbd>${icon(k)}<b>${a.title}</b><strong>Lv. ${s.stats.read(k) + 1}</strong><span>${a.text}</span><small>${synergy(s, k)}</small></button>`
         })
         .join(
           '',
         )}</div><button id="reroll" ${s.rerolls ? '' : 'disabled'}>다시 뽑기 · ${s.rerolls}</button>`
     : `
 <p>${paused ? '보석을 모아 성장하고 5번째 웨이브의 파수꾼을 쓰러뜨리세요.' : '시간 ' + clock(s.frame) + '　·　처치 ' + s.stats.read('kills') + '　·　Lv. ' + s.stats.read('level')}</p>
 ${paused ? '<p class="guide">이동 WASD / 방향키 / 드래그　·　돌진 Space<br>청록색 제단은 레벨 상승, 보석 흡수, 다시 뽑기 1회를 줍니다.<br>10연속 처치 시 공격 속도 +40% · 정예 처치 시 보석 흡수<br>붉은 보석은 체력을 회복합니다.</p><p class="guide">' + guide() + '</p>' : ''}
 <button id="again">${paused ? '계속하기' : '다시 도전'}</button>`
 }
 ${(paused || picking) && s.frame ? '<button id="save" aria-live="polite">여기까지 저장</button>' : ''}
 </section>`
  // Announce the dialog before the player picks a blessing. No action
  // is preselected, so pressing Space to dash cannot accept a card.
  overlay.querySelector<HTMLElement>('[role="dialog"]')!.focus({ preventScroll: true })
  if ($('save')) $('save').onclick = save
  if (picking) {
    overlay.querySelectorAll<HTMLButtonElement>('.choices button').forEach(
      (b, i) =>
        (b.onclick = () => {
          if (prior !== 'choose') return
          choose(s, s.choices[i])
          prior = ''
        }),
    )
    $('reroll').onclick = () => {
      if (prior !== 'choose') return
      reroll(s)
      prior = ''
    }
  } else $('again').onclick = paused ? togglePause : restart
}
function label(element: Element, text: string) {
  if (element.textContent !== text) element.textContent = text
}
function shown(element: HTMLElement, visible: boolean) {
  if (element.hidden === visible) element.hidden = !visible
}
const remaining = dash.querySelector('b')!
function hud() {
  if (s.mode !== prior) {
    panel()
    prior = s.mode
  }
  const { read } = s.stats
  const values = hudValues(s)
  label($('level'), 'Lv.' + values['Fox.level'])
  label($('health'), values['Fox.hp'] + ' / ' + values['Fox.capacity'])
  $('hp').style.width = 100 * values['Fox.healthRatio'] + '%'
  $('xp').style.width = 100 * Math.min(1, values['Fox.progress']) + '%'
  label($('timer'), clock(values['Fox.frame']))
  label($('wave'), 'WAVE ' + (values['Fox.wave'] + 1) + ' / ' + waves.length)
  label($('kills'), String(values['Fox.kills']))
  const boss = s.enemies.find((e) => e.kind === 'elder')
  shown($('boss'), !!boss)
  if (boss) $('enemyHP').style.width = (100 * boss.hp) / creatures.elder.hp + '%'
  shown($('map'), s.frame !== 0)
  if (s.frame > 0 && (s.frame % 6 === 0 || s.mode !== 'play' || !$('map').childElementCount))
    chart($('map'), s)
  const streak = values['Fox.streak']
  shown($('combo'), streak >= 3)
  label($('combo'), streak + ' 연속 처치' + (streak >= 10 ? '  ⚡ +40%' : ''))
  const cd = values['Fox.cooldown']
  dash.style.setProperty('--cool', (cd / dashDelay(s)) * 360 + 'deg')
  label(remaining, cd ? cd.toFixed(1) : '')
  dash.classList.toggle('cooling', !!cd)
  const signature = skills.map((k) => read(k)).join()
  if (rack !== signature) {
    rack = signature
    $('rack').innerHTML = skills
      .filter((k) => read(k) > 0)
      .map(
        (k) =>
          `<div style="--accent:${upgrades[k].color}" title="${upgrades[k].title} · ${upgrades[k].text}">${icon(k)}<b>${read(k)}</b></div>`,
      )
      .join('')
  }
}
function feedback(events: Effect[]) {
  for (const e of events) {
    if (e.kind === 'wave' || e.kind === 'shrine') {
      const n = $('notice')
      n.textContent =
        e.kind === 'shrine'
          ? '제단 활성화 · 다시 뽑기 +1'
          : e.value === waves.length
            ? '고목의 파수꾼'
            : 'WAVE ' + e.value
      n.animate(
        [{ opacity: 0 }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }],
        1700,
      )
    }
    if (e.kind === 'hurt')
      $('shade').animate(
        [{ boxShadow: 'inset 0 0 80px #e12321' }, { boxShadow: 'inset 0 0 0 transparent' }],
        390,
      )
    if (!['hurt', 'spark', 'heal'].includes(e.kind)) continue
    const label = document.createElement('b'),
      p = view.screen(e)
    label.className = 'damage ' + e.kind
    label.textContent = e.kind === 'heal' ? '+25' : (e.kind === 'hurt' ? '−' : '') + e.value
    label.style.left = p.x + 'px'
    label.style.top = p.y + 'px'
    document.body.append(label)
    label.onanimationend = () => label.remove()
  }
}
overlay.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || e.altKey || e.metaKey || e.ctrlKey) return
  const choices = Array.from(overlay.querySelectorAll<HTMLButtonElement>('button:enabled'))
  if (!choices.length) return
  e.preventDefault()
  const index = choices.findIndex((el) => el === document.activeElement)
  const next = e.shiftKey ? (index <= 0 ? choices.length - 1 : index - 1) : (index + 1) % choices.length
  choices[next].focus()
})
window.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return
  const key = e.code
  if (
    (key === 'Enter' || key === 'Space') &&
    e.target instanceof HTMLButtonElement &&
    e.target.matches(':focus-visible')
  )
    return
  if (move[key] || key === 'Space') e.preventDefault()
  if (e.repeat) return
  audio.unlock()
  if (key === 'Escape' || key === 'KeyP') togglePause()
  else if (s.mode === 'choose') {
    const choice = s.choices[Number(e.key) - 1]
    if (choice && prior === 'choose') {
      choose(s, choice)
      prior = ''
    }
  } else if (active()) {
    if (move[key]) keys.add(key)
    if (key === 'Space') rush = true
    if (key === 'Enter') s.mode = 'play'
  } else if (key === 'Enter' && document.activeElement?.tagName !== 'BUTTON') $('again')?.click()
})
window.addEventListener('keyup', (e) => keys.delete(e.code))
window.addEventListener('pointerdown', () => audio.unlock())
window.addEventListener('blur', () => {
  resetInput()
  if (s.mode === 'play') togglePause()
})
canvas.onpointerdown = (e) => {
  if (!active() || pointer !== -1) return
  pointer = e.pointerId
  canvas.setPointerCapture(pointer)
  ox = e.clientX
  oy = e.clientY
  stick.hidden = false
  stick.style.left = ox + 'px'
  stick.style.top = oy + 'px'
  if (s.mode === 'ready') s.mode = 'play'
}
canvas.onpointermove = (e) => {
  if (e.pointerId !== pointer) return
  const x = e.clientX - ox,
    z = e.clientY - oy,
    d = Math.max(32, Math.hypot(x, z))
  dx = x / d
  dz = z / d
  stick.firstElementChild!.setAttribute('style', `transform:translate(${dx * 32}px,${dz * 32}px)`)
}
canvas.onlostpointercapture = (e) => {
  if (e.pointerId === pointer) {
    pointer = -1
    dx = dz = 0
    stick.hidden = true
  }
}
pause.onclick = togglePause
dash.onpointerdown = () => {
  rush = true
}
dash.onclick = (e) => {
  if (e.detail === 0) rush = true
}
sound.onclick = () => {
  const on = audio.toggle()
  sound.innerHTML = icon(on ? 'sound' : 'mute')
  if (!sound.matches(':focus-visible')) sound.blur()
  sound.setAttribute('aria-label', on ? '소리 끄기' : '소리 켜기')
}
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  if (active()) togglePause()
  lost = true
  $('loading').hidden = false
  $('loading').textContent = '그래픽 연결 복구 중…'
})
canvas.addEventListener('webglcontextrestored', () => {
  lost = false
  $('loading').hidden = true
})
function start() {
  try {
    return createView(canvas)
  } catch (error) {
    $('loading').textContent =
      '3D 화면을 열지 못했습니다. WebGL 2 지원과 하드웨어 가속 설정을 확인하세요.'
    throw error
  }
}
const view = start()
audio.prepare()
let last = performance.now(),
  elapsed = 0,
  t = 0
let redraw = true
window.addEventListener('resize', () => {
  redraw = true
})
function loop(now: number) {
  const dt = Math.max(0, Math.min(0.15, (now - last) / 1000))
  last = now
  if (active()) t += dt
  elapsed += dt
  while (elapsed >= tick) {
    let x = dx,
      z = dz
    for (const key of keys) {
      x += move[key][0]
      z += move[key][1]
    }
    step(s, { x, z, dash: rush })
    rush = false
    elapsed -= tick
  }
  const events = s.effects.splice(0)
  if (!lost && (active() || redraw || prior !== s.mode || events.length)) {
    redraw = false
    view.draw(s, t, events)
    feedback(events)
    hud()
    audio.update(events, s.frame)
    shown($('loading'), false)
  }
  frameRequest = requestAnimationFrame(loop)
}
let frameRequest = requestAnimationFrame(loop)
function dispose() {
  cancelAnimationFrame(frameRequest)
  s.stats.run.dispose()
  audio.dispose()
  view.dispose()
}
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) dispose()
})
import.meta.hot?.dispose(dispose)
