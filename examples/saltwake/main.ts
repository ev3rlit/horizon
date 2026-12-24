import {
  lanes,
  reefs,
  height,
  width,
  waterway,
  type Lane,
  emplacements,
  hulls,
  stepSeconds,
  watches,
} from './content'
import { harbor, threatByLane, type Harbor, type Order } from './game'
import './style.css'
import { chimes } from './chimes'
import { sea } from './sea'
import { cover } from './cover'
import { linkFlow } from 'everlight-engine/ui'
import { orderDesk, type OrderDesk } from './orders'
import { types, voyage, type Target } from './voyage'
import { mountScreens } from './screens'
import { icon, type Glyph } from './glyphs'

const find = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!
const id = (name: string) => find<HTMLElement>('#' + name)
const btn = (name: string) => find<HTMLButtonElement>('#' + name)
const label = (element: Element, value: string) => {
  if (element.textContent !== value) element.textContent = value
}
const hidden = (element: HTMLElement, off: boolean) => {
  if (element.hidden !== off) element.hidden = off
}
const disabled = (name: string, off: boolean) => {
  const b = btn(name)
  if (b.disabled !== off) b.disabled = off
}
const ending = find<HTMLDialogElement>('#ending')
const slot = 'everlight.saltwake.harbor.v1'
for (const el of document.querySelectorAll<HTMLElement>('[data-icon]'))
  el.innerHTML = icon(el.dataset.icon as Glyph)
const sound = chimes(),
  page = cover(find('#cover'))
let scene: ReturnType<typeof sea> | undefined
let game: Harbor | undefined, desk: OrderDesk | undefined
let speed = 1,
  clock = 0,
  prev = performance.now(),
  raf = 0
let noticeUntil = 0,
  oldMode = '',
  status = ''
try {
  btn('resume').hidden = !localStorage.getItem(slot)
} catch {}
function toast(message: string) {
  label(id('toast'), message)
  id('toast').hidden = false
  noticeUntil = Math.max(prev, performance.now()) + 2050
}
window.addEventListener('pointerdown', sound.unlock)
window.addEventListener('keydown', sound.unlock)
const flow = linkFlow(voyage, {
  types,
  commands: {
    order(command: Order) {
      const accepted = game!.order(command)
      if (!accepted) toast('전장이 바뀌어 명령을 취소했습니다')
      else if (command.op === 'ring') toast(waterway[command.lane] + ' · 역류')
      else if (command.op === 'priority') toast('조준 순서를 바꿨습니다')
      return accepted
    },
  },
  onError: (problem) => console.error(problem),
})
const screens = mountScreens(id('screens'))
const ordering = () => flow.read().visible.find((entry) => entry.screen === 'Order')
const selected = () => {
  const target = ordering()?.params as Target | undefined
  return target && 'spot' in target ? target.spot : -1
}
let shown = flow.read()
flow.subscribe(() => {
  const view = flow.read(),
    order = ordering()
  const fresh = order && !shown.visible.some((entry) => entry.key === order.key)
  const closed = view.visible.length < shown.visible.length
  shown = view
  screens.draw({ flow, view, desk, footer: find('footer') })
  id('bridge').hidden = !!order
  if (fresh) id('toast').hidden = true
  if (closed && view.focus) id(view.focus).focus({ preventScroll: true })
  status = ''
  if (game) update(game)
})
// The second half of a double click belongs to the window that the first
// half closed or opened, not to whatever has appeared under the pointer.
let pressed = 0
window.addEventListener(
  'click',
  (e) => {
    const { key } = flow.top()
    if (e.detail < 2) pressed = key
    else if (key !== pressed) {
      e.preventDefault()
      e.stopImmediatePropagation()
    }
  },
  true,
)
btn('book').onclick = () => flow.send('GuideRequested', undefined, { focus: 'book' })
btn('sound').onclick = () => {
  const on = sound.toggle()
  btn('sound').innerHTML = icon(on ? 'sound' : 'mute')
  btn('sound').setAttribute('aria-label', (btn('sound').title = on ? '소리 끄기' : '소리 켜기'))
}
btn('save').onclick = () => {
  if (!game || game.terminal() || ordering()) return
  if (game.state.phase === 'sailing') game.pause()
  try {
    localStorage.setItem(slot, JSON.stringify(game.run.snapshot()))
    toast('항해 저장 완료 · ' + (game.state.watch + 1) + '번째 밀물')
  } catch {
    toast('저장하지 못했어요 · 브라우저 저장 공간 확인')
  }
}
function select(target: Target) {
  if (!game || game.terminal()) return
  const focus = 'spot' in target ? 'reef-' + target.spot : target.lane
  flow.send('TargetSelected', target, { focus })
}
const pick = (spot: number) => select({ spot })
function toll(lane: Lane) {
  if (!game || ordering()) return
  const blocked = game.quote({ op: 'ring', lane }).reason
  if (blocked) toast(blocked)
  else select({ lane })
}
function start() {
  if (!game || game.terminal() || flow.read().held) return
  if (game.state.phase === 'plan') game.start()
  else game.pause()
  clock = 0
  update(game)
}
btn('start').onclick = start
btn('pause').onclick = start
btn('speed').onclick = () => {
  speed = speed === 1 ? 2 : speed === 2 ? 3 : 1
  label(btn('speed'), '×' + speed)
}
for (const lane of lanes) btn(lane).onclick = () => toll(lane)
window.addEventListener('blur', () => {
  if (game?.state.phase === 'sailing') game.pause()
})
const plots = reefs.map((p, i) => {
  const b = document.createElement('button')
  b.id = 'reef-' + i
  b.className = 'plot'
  b.style.setProperty('--x', (p.x * 100) / width + '%')
  b.style.setProperty('--y', (p.y * 100) / height + '%')
  b.innerHTML = '<i></i>'
  b.onclick = () => pick(i)
  id('plots').append(b)
  return b
})
function leave() {
  game?.run.dispose()
  sound.reset()
  scene?.reset()
}
function enter(next: Harbor) {
  if (!game) {
    id('home').hidden = true
    find('main').hidden = false
    document.body.classList.add('playing')
    find('.tools').append(id('utility'))
    page.dispose()
    scene = sea(find('#water'))
  }
  leave()
  game = next
  ending.close()
  desk = orderDesk(game)
  speed = 1
  clock = 0
  oldMode = ''
  noticeUntil = 0
  label(btn('speed'), '×1')
  flow.reset()
  id('toast').hidden = true
}
btn('new').onclick = () => enter(harbor())
btn('resume').onclick = () => {
  try {
    const next = harbor(JSON.parse(localStorage.getItem(slot) ?? 'null'))
    if (next.terminal()) {
      next.run.dispose()
      throw Error('finished')
    }
    enter(next)
  } catch {
    label(id('opening'), '저장된 항해를 열 수 없습니다. 새 항로로 출발하세요.')
  }
}
btn('again').onclick = () => enter(harbor(undefined, game!.state.seed))
btn('other').onclick = () => enter(harbor(undefined, (game!.state.seed % 999999) + 1))
ending.oncancel = (e) => e.preventDefault()
function focusOrder() {
  if (!ordering()) return
  const primary = btn('confirm')
  const picked = id('orders').querySelector<HTMLButtonElement>('[aria-pressed="true"]')
  const target = primary.disabled ? (picked ?? btn('cancel')) : primary
  target.focus({ preventScroll: true })
}
window.addEventListener('keydown', (e) => {
  if (e.repeat && (e.code === 'Space' || e.code === 'Enter')) e.preventDefault()
  if (e.repeat || e.metaKey || e.altKey || e.ctrlKey || flow.top().screen === 'Guide') return
  if (ending.open) return
  if (!game) {
    if (e.code === 'Enter' && !(e.target instanceof HTMLButtonElement)) btn('new').click()
    return
  }
  const digit = Number(e.key)
  if (ordering()) {
    if (e.code === 'Escape') flow.back()
    else if (e.code === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault()
      btn('confirm').click()
    } else if (digit >= 1 && digit <= 3) {
      id('orders').querySelectorAll<HTMLButtonElement>('[data-pick]')[digit - 1]?.click()
      focusOrder()
    }
  } else if (
    e.code === 'Space' &&
    !(e.target instanceof HTMLButtonElement && e.target.matches(':focus-visible'))
  ) {
    e.preventDefault()
    start()
  } else if (e.code === 'KeyP' || (e.code === 'Escape' && game.state.phase !== 'plan')) start()
  else if (digit >= 1 && digit <= 8) {
    pick(digit - 1)
    focusOrder()
  } else if (e.code === 'KeyQ' || e.code === 'KeyE') {
    toll(e.code === 'KeyQ' ? 'north' : 'south')
    focusOrder()
  }
})
function finish(g: Harbor) {
  const won = g.state.phase === 'victory',
    s = g.state
  label(id('outcome'), won ? '제5야 · 동이 틀 무렵' : '제' + (s.watch + 1) + '야 · 꺼진 불빛')
  label(ending.querySelector('h2')!, won ? '해협에 아침이 왔다' : '밀물에 잠긴 등대')
  label(
    id('epilogue'),
    won
      ? '마지막 파도가 잦아든다. 소금기 어린 불빛을 따라 고깃배들이 돌아온다.'
      : hulls[s.lastBreach!].name +
          ' 돌파 · ' +
          (s.lastBreach === 'whale'
            ? '강한 적을 조준하고 포대 앞에서 종으로 왕관을 깨세요.'
            : s.watch === 2
              ? '가운데에 불항아리를 세워 멀리 가기 전에 무리를 태우세요.'
              : '두 물길이 만나는 암초를 지키고 가장 앞선 배를 되돌려 보세요.'),
  )
  label(id('tally'), '격침 ' + s.kills + '척　·　돌파 ' + s.escaped + '척　·　역류 ' + s.bells + '회')
  ending.showModal()
}
function update(h: Harbor) {
  const s = h.state,
    planning = s.phase === 'plan',
    stopped = s.phase === 'paused'
  const selection = selected(),
    available = !ordering()
  const stats = [h.run.tick, s.phase, h.light.commitVersion, selection, available].join()
  if (stats === status) return
  status = stats
  const ready = h.light.read('Echo'),
    rest = h.cooldown(),
    advice = watches[s.watch]
  if (oldMode !== s.phase) {
    btn('pause').innerHTML = icon(stopped ? 'play' : 'pause')
    btn('pause').setAttribute('aria-label', (btn('pause').title = stopped ? '계속하기' : '일시정지'))
    btn('start').innerHTML = planning
      ? '밀물 맞이' + icon('play')
      : stopped
        ? '계속하기' + icon('play')
        : '정지' + icon('pause')
    id('chart').classList.toggle('stopped', stopped)
    oldMode = s.phase
    if (h.terminal()) finish(h)
  }
  disabled('save', !available || h.terminal())
  disabled('pause', !available || planning)
  disabled('speed', !available)
  label(id('lamp'), h.light.read('Health') + '/8')
  label(id('silver'), String(h.light.read('Silver')))
  label(id('echo'), ready + '/6')
  label(id('watch'), s.watch + 1 + ' / ' + watches.length + '　' + advice.name)
  const arrivals = h.arrivals
  const threats = planning ? threatByLane(arrivals) : []
  const left = arrivals.length - s.sent + s.fleet.length
  label(id('fleet'), stopped ? '작전 정지' : planning ? '선박 ' + left + '척' : '남은 배 ' + left + '척')
  const fraction = 1 - left / arrivals.length
  id('track').querySelector('i')!.style.width = 100 * fraction + '%'
  for (const lane of lanes) {
    const pending = arrivals.find((x, i) => i >= s.sent && x.lane === lane)
    const threat = threats.find((row) => row.lane === lane)
    const count = planning ? threat?.enemies ?? 0 : s.fleet.filter((b) => b.lane === lane).length
    const text = !planning && h.view(lane) < 0 ? '역류 중' : count + '척'
    const heading = (lane === 'north' ? '북' : '남') + ' · '
    label(id(lane + '-count'), heading + text)
    const b = btn(lane)
    const offer = h.quote({ op: 'ring', lane })
    b.classList.toggle('dim', Boolean(offer.reason))
    const hint = waterway[lane] + ' · ' + (pending ? '다음 ' + hulls[pending.hull].name : '진입 완료')
      + (threat ? ' · 총 체력 ' + threat.totalHp + ' HP' : '')
    if (b.title !== hint) b.title = hint
    label(
      b.querySelector('small')!,
      rest > 0 ? rest.toFixed(1) + '초' : (lane === 'north' ? 'Q' : 'E') + ' · ' + offer.price,
    )
  }
  hidden(id('bridge').querySelector<HTMLElement>('.pair')!, planning)
  const next = arrivals[s.sent]
  const wave = next ? (next.lane === 'north' ? '북쪽 ' : '남쪽 ') + hulls[next.hull].name : '모두 진입'
  const threat = s.fleet.find((b) => b.hull === 'whale')
  const brief = planning
    ? !s.towers.length
      ? '빛나는 + 암초를 눌러 포대를 세우세요'
      : s.watch === 0
        ? '두 물길에서 등대를 지키세요'
        : '다음 밀물 · ' + advice.name
    : (stopped ? '작전 정지　·　' : '') + (next ? '다음 배 · ' : '') + wave
  label(id('brief'), brief)
  const tip = planning
    ? advice.tip
    : threat
      ? '왕관고래는 종에 멈추며 4초간 갑주를 잃습니다.'
      : '종소리 3개로 한 물길을 3초간 역류 · 5척 격침마다 +1'
  label(id('tip'), tip)
  hidden(id('boss'), !threat)
  if (threat) {
    id('boss').querySelector('i')!.style.width = (h.health(threat) / hulls.whale.hp) * 100 + '%'
    label(
      id('boss').querySelector('span')!,
      h.actor(threat.id).read('Plate') === 0 ? '갑주 파괴' : String(h.health(threat)),
    )
  }
  for (const [i, b] of plots.entries()) {
    const tower = h.towerAt(i),
      name = tower ? emplacements[tower.kind].name + (tower.tier ? ' 2단계' : ' 1단계') : '빈 암초'
    const hint = i + 1 + '번 ' + name
    if (b.title !== hint) {
      b.title = hint
      b.setAttribute('aria-label', hint)
    }
    b.classList.toggle('filled', !!tower)
    b.classList.toggle('selected', selection === i)
  }
}
function frame(now: number) {
  const dt = Math.max(0, Math.min(0.25, (now - prev) / 1000))
  prev = now
  if (!game) page.draw(now / 1000)
  else {
    const s = game.state
    if (!flow.read().held && s.phase === 'sailing') {
      clock += dt * speed
      while (clock + 1e-8 >= stepSeconds && s.phase === 'sailing') {
        game.tick()
        clock -= stepSeconds
      }
      sound.music(s.watch === 4)
    }
    const events = game.events.splice(0)
    for (const e of events) {
      sound.play(e)
      if (e.kind === 'harvest') toast('밀물 방어 · 은화 +18　종소리 +1')
      if (e.kind === 'crown') toast('왕관 파괴 · 4초 동안 갑주 해제')
      if (e.kind === 'arrival') toast('등대 돌파 · 불빛 −' + e.value)
    }
    if (now >= noticeUntil) hidden(id('toast'), true)
    const drafted = ordering()
    scene!.draw(game, now / 1000, events, drafted && desk!.at(drafted).focus)
    update(game)
  }
  raf = requestAnimationFrame(frame)
}
raf = requestAnimationFrame(frame)
function dispose() {
  cancelAnimationFrame(raf)
  leave()
  screens.dispose()
  scene?.dispose()
  page.dispose()
  sound.dispose()
}
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) dispose()
})
import.meta.hot?.dispose(dispose)
