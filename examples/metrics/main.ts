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

let refreshHistoryAt = 0
function history() {
  const { rows, refreshAt } = screen.recent()
  refreshHistoryAt = refreshAt
  const display = (n: number | null) => (n === null ? '—' : number(n))
  byId('rows').innerHTML =
    rows
      .map(({ tick, damage, dps, quest }) => {
        const labels: string[] = []
        if (!tick) labels.push('퀘스트 수락')
        else {
          if (damage.changed)
            labels.push(damage.delta === null ? '피해 발생' : '피해 +' + number(damage.delta))
          else if (dps.changed) labels.push('피해 만료')
          if (quest.changed) labels.push(quest.delta === null ? '고블린 처치' : '처치 +' + quest.delta)
        }
        const kind =
          !tick || (quest.changed && !damage.changed) ? 'quest' : damage.changed ? 'hit' : 'expired'
        const count = quest.value === null ? '—' : quest.value + ' / 30'
        return `<tr data-kind="${kind}"><td>${seconds(tick)}</td><td>${labels.join(' · ')}</td><td>${display(damage.value)}</td><td>${display(dps.value)}</td><td>${count}</td></tr>`
      })
      .join('') || '<tr><td colspan="5">최근 10분 동안 변화가 없습니다.</td></tr>'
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
  if (changed || tick >= refreshHistoryAt) history()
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
