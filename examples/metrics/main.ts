import { openBattle } from './battle.js'
import { combatPlot, forest, number, seconds } from './plot.js'

const byId = (id: string) => document.getElementById(id)!
const button = (action: string) =>
  document.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!
const screen = openBattle()
const chart = combatPlot(document.querySelector<SVGSVGElement>('#chart')!, byId('cursor'))
forest(document.querySelector<SVGSVGElement>('#landscape')!)
const slot = 'everlight.metrics.forest.v1'
let bookmark: string | null = null
let timeout = 0
let frame = 0,
  previous = 0
function status(text: string) {
  clearTimeout(timeout)
  byId('notice').textContent = text
  timeout = window.setTimeout(() => (byId('notice').textContent = ''), 2800)
}
function saved(json: string) {
  const tick = JSON.parse(json).simulation.tick
  if (!Number.isSafeInteger(tick)) throw Error('Invalid clock')
  bookmark = json
  button('restore').disabled = false
  byId('save-status').textContent = seconds(tick) + ' 저장됨'
}
try {
  const json = localStorage.getItem(slot)
  if (json) saved(json)
} catch {
  // Local file storage may be unavailable. The current tab can still save.
}

// Reconstruct the event list from the restored traces, never a second mutable
// event log. Coalesce observations made at a single simulation instant.
function history() {
  const changes = new Map<number, Record<string, number>>()
  for (const key of ['dps', 'damage', 'quest']) {
    for (const { tick, value } of screen.recording(key)) {
      let row = changes.get(tick)
      if (!row) changes.set(tick, (row = {}))
      row[key] = value ?? 0
    }
  }
  const rows = []
  let dps = 0,
    damage = 0,
    quest = 0
  for (const [tick, row] of [...changes].sort(([a], [b]) => a - b)) {
    const hit = (row.damage ?? damage) - damage
    const kills = (row.quest ?? quest) - quest
    dps = row.dps ?? dps
    damage = row.damage ?? damage
    quest = row.quest ?? quest
    const name =
      tick === 0
        ? '퀘스트 수락'
        : hit
          ? '피해 +' + number(hit)
          : kills
            ? '고블린 ' + kills + '마리 처치'
            : '피해 만료'
    const kind = hit ? 'hit' : kills || !tick ? 'quest' : 'expired'
    rows.push(
      `<tr data-kind="${kind}"><td>${seconds(tick)}</td><td>${name}</td><td>${number(damage)}</td><td>${number(dps)}</td><td>${quest} / 30</td></tr>`,
    )
  }
  byId('rows').innerHTML =
    rows.slice(-5).reverse().join('') || '<tr><td colspan="5">최근 10분 동안 변화가 없습니다.</td></tr>'
}
let last = screen.read()
let forecast: ReturnType<typeof screen.forecast> = []
function render(force = false) {
  const state = screen.read()
  const { tick, dps, damage, next, quest, lifetime, baseline, completion, playing } = state
  const changed = force || last.dps !== dps || last.damage !== damage || last.quest !== quest
  if (!force && last.tick === tick && last.playing === playing && !changed) return
  last = state
  document.body.classList.toggle('playing', playing)
  byId('status').textContent = playing ? '재생 중' : '일시정지'
  byId('clock').textContent = (tick / 1e6).toFixed(1)
  button('toggle').querySelector('span')!.textContent = playing ? '일시정지' : '재생'
  button('toggle')
    .querySelector('use')!
    .setAttribute('href', playing ? '#pause' : '#play')
  button('next').disabled = next === null
  byId('deadline').textContent = next === null ? '없음' : seconds(next)
  if (changed) forecast = screen.forecast()
  chart.draw(tick, screen.recording('dps'), forecast)
  if (!changed) return
  byId('damage').textContent = number(damage)
  byId('dps').textContent = number(dps)
  byId('quest').textContent = String(quest)
  byId('lifetime').textContent = lifetime + '마리'
  byId('baseline').textContent = baseline + '마리'
  byId('quest-state').textContent = completion ? '완료 · ' + seconds(completion.tick) : '진행 중'
  ;(byId('bar') as HTMLProgressElement).value = quest
  button('one').disabled = button('finish').disabled = !!completion
  button('finish').querySelector('span')!.textContent = completion
    ? '퀘스트 완료'
    : '남은 ' + (30 - quest) + '마리 처치'
  button('finish')
    .querySelector('use')!
    .setAttribute('href', completion ? '#check' : '#cross')
  history()
}
function animate(time: number) {
  const delta = Math.max(0, time - previous)
  if (delta >= 50) {
    previous = time
    screen.advance(Math.min(delta, 250) / 1000)
    render()
  }
  if (last.playing) frame = requestAnimationFrame(animate)
}
function refresh() {
  render(true)
  cancelAnimationFrame(frame)
  if (last.playing) {
    previous = performance.now()
    frame = requestAnimationFrame(animate)
  }
}
const actions: Record<string, () => void> = {
  toggle: screen.toggle,
  step: screen.step,
  next: screen.next,
  sword: () => screen.strike(100),
  bow: () => screen.strike(50),
  one: () => screen.hunt(),
  finish: () => screen.hunt(true),
  reset() {
    screen.reset()
    status('12초의 훈련 상태로 돌아왔습니다.')
  },
  save() {
    const json = screen.save()
    saved(json)
    try {
      localStorage.setItem(slot, json)
      status('현재 시점과 퀘스트를 저장했습니다.')
    } catch {
      status('이 탭에서만 저장됩니다.')
    }
  },
  restore() {
    if (!bookmark) return
    try {
      screen.restore(bookmark)
      status('저장한 시점으로 돌아왔습니다.')
    } catch {
      status('저장본을 읽을 수 없어 현재 상태를 유지합니다.')
    }
  },
}
for (const [name, act] of Object.entries(actions))
  button(name).addEventListener('click', () => {
    const completed = last.completion
    act()
    refresh()
    if (!completed && last.completion && (name === 'one' || name === 'finish'))
      status('숲의 사냥꾼 퀘스트를 완료했습니다.')
  })
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    screen.pause()
    refresh()
  }
})
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return
  cancelAnimationFrame(frame)
  chart.dispose()
  screen.close()
})
refresh()
