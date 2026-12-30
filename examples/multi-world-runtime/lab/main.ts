import { runtime } from 'everlight-engine'
import * as cpu from 'everlight-engine/cpu'
import * as web from 'everlight-engine/cpu/web'
import * as execution from 'everlight-engine/execution'
import { villageDriver } from './driver'
import { webWorldPool } from 'everlight-engine/worlds/web'
import { ResidentLaboratory } from './resident'
import { Laboratory, firstDifference, project } from './laboratory'
import { cargo, complete, destination, hz, jobs, names, reason, roads, X, Z } from './settlement'
import { villageView } from './view'
import { maps, number } from './maps'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const at = el<HTMLInputElement>('at')
const who = el<HTMLSelectElement>('who')
const timing = (ticks: number) => {
  const s = Math.floor(ticks / hz)
  return [Math.floor(s / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':')
}
const icons = [
  [
    '목재',
    '<path fill="#b57644" d="M2 14 13 3q9-1 9 8L11 22Z"/><circle cx="7" cy="17" r="5" fill="#ffd797"/><circle cx="7" cy="17" r="2" fill="#a35c34"/><path stroke="#714126" stroke-width="2" d="M11 15 21 6"/>',
  ],
  [
    '석재',
    '<path fill="#a8b6c3" d="M1 17 6 7 14 3 21 8 23 17 14 21H6Z"/><path fill="#e0eaf3" d="m6 7 8-4 7 5-10 3Z"/><path fill="#657487" d="m11 11 10-3 2 9-9 4Z"/>',
  ],
  [
    '식량',
    '<path fill="#9eba62" d="M11 10Q0 9 4 1q7 0 7 6 4-8 11-5-1 8-11 8"/><circle cx="7" cy="14" r="5" fill="#cc4341"/><circle cx="13" cy="18" r="5" fill="#f68b5f"/><circle cx="17" cy="12" r="5" fill="#ff6554"/>',
  ],
  [
    '완공한 집',
    '<path fill="#ffe2ac" d="M4 11h16v10H4Z"/><path fill="#ae6744" d="M9 14h6v7H9Z"/><path fill="#f19c52" d="M0 12 12 1l12 11z"/>',
  ],
  [
    '포장한 길',
    '<path fill="#c1b594" d="M3 18h8v4H1Zm10 0h8l2 4H13ZM6 12h12l2 4H4Zm2-5h3v3H7Zm5 0h3l1 3h-4ZM10 2h4l1 3H9Z"/>',
  ],
]
const counters = icons.map(([label, svg]) => {
  const span = document.createElement('span')
  span.title = label
  span.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + svg + '</svg>'
  const value = document.createElement('b')
  span.append(value)
  el('stock').append(span)
  return value
})
names.forEach((name, i) => who.add(new Option(name, String(i))))
const config = new URL(location.href).searchParams
const workers = Number(config.get('workers'))
const entry = new URL('./lab-worker.js', import.meta.url)
const pool = workers ? webWorldPool(workers, entry) : undefined
const automatic =
  config.get('policy') === 'auto'
    ? {
        host: execution.host(project, web.workers(entry, cpu.reuse())),
        plan: runtime.compile(project),
        nextIds: Array.from({ length: 100 }, (_, i) => 'Village' + (i + 1)),
      }
    : undefined

async function open() {
  if (!automatic) return pool ? ResidentLaboratory.open({ mode: 'parallel', pool }) : new Laboratory()
  const { host, plan, nextIds } = automatic
  try {
    const result = await host.open(
      execution.request(plan, { nextIds, world: { driver: villageDriver } }),
    )
    if (!result.ok) throw Error(JSON.stringify(result.error))
    const current = await ResidentLaboratory.attach(result.value)
    const decision = result.value.decision()
    const status = el('policy')
    const reason = decision.fallback ?? decision.reason
    status.textContent =
      'CPU 자동 · ' + (decision.actual ? '워커 ' + decision.actual + '개' : '로컬 실행')
    status.title = '선택 사유 ' + reason + ' · 재사용 ' + decision.reused + '개'
    status.hidden = false
    Object.assign(document.body.dataset, {
      policy: 'auto',
      execution: result.value.execution().selected,
      workers: String(decision.actual),
      reason,
      reused: String(decision.reused),
    })
    return current
  } catch (error) {
    await host.close()
    throw error
  }
}
let lab = await open(),
  selected = [0],
  person = -1,
  pending = -1,
  pairing = false,
  paused = false,
  speed = 1,
  fraction = 0,
  last = performance.now(),
  busy = false
document.body.dataset.execution =
  lab instanceof ResidentLaboratory ? lab.session.execution().selected : 'serial'
const view = villageView(el<HTMLCanvasElement>('village'), inspect)
const overview = () => selected.length === 0
const drawMaps = maps(el('maps'), (i) => {
  if (!pairing) show([i])
  else if (pending < 0 || pending === i) {
    pending = pending === i ? -1 : i
    update()
  } else show([pending, i])
})
function inspect(i: number) {
  person = i
  if (i < 0 && view.following) view.reset()
  if (i >= 0) who.value = String(i)
  el('inspector').hidden = i < 0
  update()
}
let screen = 0
async function show(indices: number[]) {
  const request = ++screen
  if (lab instanceof ResidentLaboratory) {
    await lab.select(indices)
    if (request !== screen) return
  }
  selected = indices
  pending = -1
  pairing = false
  view.reset()
  inspect(-1)
}
function mode(compare: boolean) {
  pairing = compare
  pending = -1
  update()
}
function choiceLabel(d: { job: number; at: number }) {
  return jobs[d.job] + ' (' + X(d.at) + ', ' + Z(d.at) + ')'
}
function update() {
  const grid = overview(),
    compare = selected.length === 2
  document.body.classList.toggle('compare', compare)
  document.body.classList.toggle('paused', paused)
  el('overview').hidden = el('modes').hidden = !grid
  el('camera').hidden = grid
  el('divider').hidden = el('captions').hidden = !compare
  el('stock').hidden = grid || compare
  el('before').hidden = !!lab.saved
  el('after').hidden = !lab.saved
  el('showMaps').hidden = grid
  el('quick').hidden = !grid
  el('step').hidden = !paused
  el('time').textContent = timing(lab.tick)
  el('tick').textContent = lab.tick + ' 틱'
  el('one').setAttribute('aria-pressed', String(!pairing))
  el('pair').setAttribute('aria-pressed', String(pairing))
  el('speed').textContent = speed + '×'
  const hint = el('hint')
  if (grid) {
    drawMaps(lab.worlds, pending)
    el('summary').textContent = '100개 마을 · ' + timing(lab.saved!.clock.steps) + ' 분기'
    hint.textContent = pairing
      ? pending < 0
        ? '비교할 두 마을을 선택하세요'
        : number(pending) + '번과 비교할 마을을 선택하세요'
      : '마을을 선택하면 3D로 볼 수 있습니다'
    return
  }
  const branches = selected.map((i) => lab.worlds[i])
  if (compare) {
    branches.forEach(({ state: v }, i) => {
      el('captions').children[i].innerHTML =
        '마을 ' +
        number(selected[i]) +
        '<small>집 ' +
        complete(v) +
        ' · 포장 ' +
        roads(v) +
        ' · 식량 ' +
        v.store.food +
        '</small>'
    })
    el('summary').textContent = '100개 마을 진행' + (paused ? ' 정지' : ' 중')
    const diff = firstDifference(branches[0], branches[1])
    if (diff) {
      if (!hint.firstElementChild) {
        const button = document.createElement('button')
        button.textContent =
          '첫 차이 · ' +
          diff.a.tick +
          '틱 · ' +
          names[diff.a.who] +
          '　' +
          choiceLabel(diff.a) +
          ' / ' +
          choiceLabel(diff.b)
        button.title = '당시 후보와 점수\n' + diff.a.choices.join('\n')
        button.onclick = () => {
          view.track(true)
          inspect(diff.a.who)
        }
        hint.replaceChildren(button)
      }
    } else
      hint.textContent =
        branches[0].log.length >= 512
          ? '저장한 선택 기록에서 차이가 없습니다'
          : '아직 두 마을의 선택이 같습니다'
  } else {
    const v = branches[0].state
    const counts = [v.store.wood, v.store.stone, v.store.food, complete(v), roads(v)]
    counters.forEach((b, i) => {
      b.textContent = String(counts[i])
      b.parentElement!.setAttribute('aria-label', icons[i][0] + ' ' + counts[i])
    })
    el('summary').textContent = '마을 ' + number(selected[0]) + ' / 100'
    hint.textContent = matchMedia('(pointer:coarse)').matches
      ? '드래그 회전　·　두 손가락 확대　·　주민 선택'
      : '드래그 회전　·　휠 확대　·　주민 선택'
  }
  if (person >= 0) {
    el('track').setAttribute('aria-pressed', String(view.following))
    el('work').innerHTML = branches
      .map(({ state }, i) => {
        const p = state.people[person]
        return (
          '<p><strong>' +
          (compare ? number(selected[i]) + ' · ' : '') +
          jobs[p.job] +
          '</strong>　' +
          cargo(p) +
          '<br>' +
          (p.job ? '목적지　' + destination(p.goal) : '대기 중') +
          '<small>' +
          reason(p) +
          (p.job ? ' · 후보 ' + p.options + '개' : '') +
          '</small></p>'
        )
      })
      .join('')
  }
}
function prepare(immediate: boolean) {
  if (busy || lab.saved) return
  busy = true
  el('busy').hidden = false
  requestAnimationFrame(() =>
    requestAnimationFrame(async () => {
      try {
        if (immediate) await lab.split()
        else await lab.advance()
        fraction = 0
        await show([])
        el('busy').hidden = true
        busy = false
        last = performance.now()
      } catch (e) {
        el('busy').textContent = '분기에 실패했습니다. 페이지를 새로고침하세요.'
        throw e
      }
    }),
  )
}
async function advance() {
  if (busy) return
  if (!lab.saved && lab.tick + 1 >= lab.splitTick) {
    prepare(false)
    return
  }
  busy = true
  try {
    await lab.advance()
  } finally {
    busy = false
  }
}
function playback() {
  const button = el('pause')
  button.title = paused ? '계속 진행' : '일시 정지'
  button.setAttribute('aria-label', button.title)
  button.querySelector('path')!.setAttribute('d', paused ? 'M6 3v18l15-9Z' : 'M5 4h5v16H5zm9 0h5v16h-5z')
  update()
}
function setTime() {
  const seconds = Math.min(
    3600,
    Math.max(Math.floor(lab.tick / hz) + 1, Math.round(at.valueAsNumber) || 30),
  )
  at.value = String(seconds)
  lab.splitTick = seconds * hz
}
at.onchange = setTime
at.onkeydown = (e) => {
  if (e.key === 'Enter') at.blur()
}
el('split').onclick = () => prepare(true)
el('one').onclick = () => mode(false)
el('pair').onclick = () => mode(true)
el('quick').onclick = () => show([0, 1])
el('showMaps').onclick = () => show([])
el('speed').onclick = () => {
  speed = speed === 4 ? 1 : speed * 2
  update()
}
el('pause').onclick = () => {
  paused = !paused
  playback()
}
el('step').onclick = async () => {
  fraction = 0
  await advance()
  update()
}
el('reset').onclick = async () => {
  if (busy) return
  busy = true
  ++screen
  await lab.close()
  lab = await open()
  busy = false
  setTime()
  paused = false
  speed = 1
  fraction = 0
  await show([0])
  playback()
}
el('home').onclick = () => {
  view.reset()
  update()
}
el('plus').onclick = () => view.magnify(1.25)
el('minus').onclick = () => view.magnify(0.8)
el('residents').onclick = () => inspect(person < 0 ? 0 : -1)
el('close').onclick = () => inspect(-1)
who.onchange = () => inspect(Number(who.value))
el('track').onclick = () => {
  view.track(!view.following)
  update()
}
window.addEventListener('keydown', (e) => {
  if (busy || e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
  if (e.key === 'Escape') {
    if (person >= 0) inspect(-1)
    else if (lab.saved) show([])
  }
  if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault()
    el('pause').click()
  }
})
async function frame(now: number) {
  const elapsed = Math.min(0.25, Math.max(0, (now - last) / 1000))
  last = now
  if (!busy) {
    if (!paused) fraction += elapsed * hz * speed
    if (fraction >= 1) {
      while (fraction >= 1 && !busy) {
        fraction--
        await advance()
      }
      if (!busy) update()
    }
    if (!overview()) {
      view.render(
        selected.map((i) => lab.worlds[i]),
        person,
        fraction,
      )
      if (person >= 0 && el('track').getAttribute('aria-pressed') !== String(view.following)) update()
    }
  }
  if (!closed) frameId = requestAnimationFrame(frame)
}
window.addEventListener('pagehide', (e) => {
  if (e.persisted) return
  closed = true
  ++screen
  cancelAnimationFrame(frameId)
  view.dispose()
  void Promise.resolve(lab.close()).finally(() => (automatic ? automatic.host.close() : pool?.close()))
})
update()
let closed = false
let frameId = requestAnimationFrame(frame)
