/** Browser inputs and HUD for Desk War. @module */
import { roster, stats, tagged, type Troop } from './arsenal'
import { battle, limit, type Unit } from './battle'
import { pads } from './board'
import { stage } from './stage'

const el = (id: string) => document.getElementById(id)!
const canvas = el('desk') as HTMLCanvasElement
const modal = el('modal') as HTMLDialogElement
function mount() {
  try {
    return stage(canvas)
  } catch (error) {
    el('hint').textContent = '3D 장면을 열 수 없습니다. WebGL 2 지원과 브라우저 콘솔을 확인하세요.'
    throw error
  }
}
const scene = mount()
const { camera, screen } = scene,
  { c } = camera
let game = battle(),
  selection: Unit[] = [],
  started = false
let hintUntil = 0,
  lag = 0,
  last = performance.now()
const keys = new Set<string>()
const icons: Record<Troop, string> = {
  Stapler: 'M5 33H58V38H5ZM7 29V14L54 6L56 14L15 20V29ZM15 23L53 18V23L39 25',
  Eraser: 'M7 24L24 7H55V18L38 35H7ZM7 24H38L55 7M38 24V35M16 24L33 7M28 24L45 7M16 24V35M28 24V35',
  Pencil: 'M6 29L44 9L59 7L48 17L10 37ZM44 9L48 17M14 25L18 33M17 24L21 31M20 28L46 13',
  Binder: 'M13 21H51L46 38H18ZM23 21L20 9C20 0 44 0 44 9L41 21M25 36L23 19C23 13 41 13 41 19L39 36',
  Scissors: 'M21 14A8 7 0 1 1 20 9L57 33L33 23M21 30A8 7 0 1 0 20 35L57 10L33 20M31 21H33',
  Clip: 'M45 24L20 35C5 41 0 22 13 17L43 5C56 0 62 15 50 20L21 32C12 36 8 25 17 21L42 11',
}
function hint(text: string) {
  el('hint').hidden = false
  el('hint').textContent = text
  hintUntil = performance.now() + 2800
}
function build(k: Troop) {
  if (modal.open || game.winner !== undefined) return
  if (game.produce(0, k)) {
    started = true
    hint(stats[k].name + ' 생산 시작 · 3초')
  } else hint('용지와 부대 정원, 생산 중인 주문을 확인하세요.')
}
const cards = roster.map((k, i) => {
  const b = document.createElement('button')
  b.title = stats[k].role + ' · 용지 ' + stats[k].cost + '장'
  b.innerHTML =
    '<kbd>' +
    (i + 1) +
    '</kbd><svg viewBox="0 0 64 42" aria-hidden="true"><path d="' +
    icons[k] +
    '"/></svg>' +
    stats[k].name +
    '<strong>' +
    stats[k].cost +
    '</strong>'
  b.onclick = () => build(k)
  el('cards').append(b)
  return b
})
function condition(u: Unit) {
  const a = u.actor
  if (tagged(a, 'State.Bound')) return '속박'
  if (tagged(a, 'State.Refill')) return u.kind === 'Pencil' ? '심 깎기' : '재장전'
  if (tagged(a, 'State.Wet')) return '젖음'
  if (tagged(a, 'State.Dash')) return '돌진'
  if (a.readGrants({ definition: 'Gather' }).length) return '채집'
  return ''
}
const heights = {
  Stapler: 1,
  Eraser: 0.52,
  Pencil: 0.34,
  Binder: 1.5,
  Scissors: 0.33,
  Clip: 0.2,
  HQ: 2.45,
}
const badges = new Map<number, HTMLElement>()
function label(id: number, x: number, y: number, className: string, html: string) {
  let b = badges.get(id)
  if (!b) {
    b = document.createElement('div')
    b.dataset.id = String(id)
    badges.set(id, b)
    el('labels').append(b)
  }
  b.hidden = false
  b.style.left = x + 'px'
  b.style.top = y + 'px'
  b.className = 'badge ' + className
  if (b.dataset.text !== html) {
    b.innerHTML = html
    b.dataset.text = html
  }
}
const timer = (t: number) => String(Math.floor(t)).padStart(2, '0')
function hud() {
  for (const [id, b] of badges) {
    if (id > 0 && !game.units.some((u) => u.id === id)) {
      b.remove()
      badges.delete(id)
    } else b.hidden = true
  }
  for (const u of game.units) {
    if (!camera.visible(u)) continue
    const { x, y } = screen(u.x, heights[u.kind], u.z),
      hq = u.kind === 'HQ'
    const name = hq ? (u.side ? '적색 본부' : '청색 본부') : condition(u)
    const percent = (100 * u.actor.read('Health')) / stats[u.kind].hp
    label(
      u.id,
      x,
      y - 6,
      (u.side ? 'enemy ' : 'ally ') + (hq ? 'base ' : '') + (selection.includes(u) ? 'chosen' : ''),
      name + '<i><b style="width:' + percent + '%"></b></i>',
    )
  }
  if (!c.macro)
    pads.forEach((p, i) => {
      const { x, y } = screen(p.x, 0.48, p.z)
      label(-i - 1, x, y - 10, 'pad', '용지 +6')
    })
  game.bases.forEach((a, i) => {
    const id = i ? 'red' : 'blue',
      hp = a.read('Health')
    el(id).textContent = String(hp)
    ;(el(id + 'Bar') as HTMLMeterElement).value = hp
  })
  const base = game.bases[0],
    stock = base.read('Stock'),
    count = game.count(0)
  const current = roster.find((k) => tagged(base, 'Building.' + k))
  el('time').textContent = timer(game.tick / 1200) + ':' + timer((game.tick / 20) % 60)
  el('stock').textContent = String(stock)
  el('count').textContent = '부대 ' + count + ' / ' + limit
  el('queue').textContent = current ? stats[current].name + ' 생산 중' : '생산 가능 · 3초'
  cards.forEach((b, i) => (b.disabled = !!current || stock < stats[roster[i]].cost || count >= limit))
  const u = selection[0]
  el('detail').textContent = !u
    ? '청색 사무국'
    : selection.length > 1
      ? selection.length + '개 부대'
      : stats[u.kind].name + '  ·  ' + u.actor.read('Health') + ' HP'
  el('status').textContent = !u
    ? '적색 본부를 파괴하세요. 종이클립을 노란 메모로 보내 용지를 모으세요.'
    : selection.length > 1
      ? '우클릭으로 이동 또는 집중 공격 · C로 근접 관찰'
      : [
          stats[u.kind].role,
          '방어 ' + u.actor.read('Armor'),
          stats[u.kind].load ? '잔량 ' + u.actor.read('Load') + '/' + stats[u.kind].load : '',
          condition(u),
        ]
          .filter(Boolean)
          .join(' · ')
  if (!started && performance.now() > hintUntil)
    el('hint').textContent = '아군 클릭 또는 드래그로 선택  ·  우클릭으로 명령  ·  ? 조작법'
  else if (started && performance.now() > hintUntil) el('hint').hidden = true
}
function home() {
  Object.assign(c, { x: 0, z: 0.65, yaw: 0, zoom: 1, macro: false })
  el('lens').textContent = '매크로'
}
function toggleLens() {
  if (c.macro) {
    home()
    return
  }
  const focus = selection[0] ?? game.units.find((u) => !u.side && u.kind !== 'HQ') ?? game.hq[0]
  Object.assign(c, { x: focus.x, z: focus.z, zoom: 1, macro: true })
  el('lens').textContent = '전략'
}
function selectAll() {
  selection = game.units.filter((u) => !u.side && u.kind !== 'HQ')
}
function menu(help = false) {
  keys.clear()
  el('title').textContent =
    game.winner === 0
      ? '승리 · 책상 장악'
      : game.winner === 1
        ? '패배 · 본부 함락'
        : help
          ? '작전 지침'
          : '일시정지'
  el('manual').hidden = !help
  el('resume').hidden = game.winner !== undefined
  modal.showModal()
}
el('help').onclick = () => menu(true)
el('pause').onclick = () => menu()
el('resume').onclick = () => modal.close()
el('restart').onclick = () => {
  game.dispose()
  game = battle()
  selection = []
  started = false
  lag = 0
  home()
  modal.close()
  hintUntil = 0
  el('hint').hidden = false
  for (const b of badges.values()) b.remove()
  badges.clear()
}
modal.oncancel = (e) => {
  if (game.winner !== undefined) e.preventDefault()
}
el('lens').onclick = toggleLens
el('all').onclick = selectAll
function pick(x: number, y: number, side: number) {
  let closest: Unit | undefined,
    best = Infinity
  for (const u of game.units) {
    if (side !== u.side || !camera.visible(u) || (side === 0 && u.kind === 'HQ')) continue
    const badge = badges.get(u.id)?.getBoundingClientRect()
    if (badge && x >= badge.left && x <= badge.right && y >= badge.top && y <= badge.bottom) return u
    const center = screen(u.x, heights[u.kind] * 0.4, u.z)
    const foot = screen(u.x, 0, u.z)
    const half = screen(u.x + 0.72 * Math.cos(c.yaw), 0, u.z - 0.72 * Math.sin(c.yaw))
    const radius = Math.max(17, Math.abs(half.x - foot.x)) * (u.kind === 'HQ' ? 2 : 1.3)
    const d = Math.hypot(x - center.x, y - center.y)
    if (d < radius && d < best) {
      closest = u
      best = d
    }
  }
  return closest
}
let drag: { x: number; y: number } | undefined
const box = el('drag')
canvas.oncontextmenu = (e) => e.preventDefault()
canvas.onpointerdown = (e) => {
  if (modal.open) return
  const { clientX: x, clientY: y } = e
  if (e.button === 0) {
    canvas.setPointerCapture(e.pointerId)
    drag = { x, y }
  } else if (e.button === 2) {
    if (!selection.length) {
      hint('먼저 아군을 선택하세요.')
      return
    }
    const target = pick(x, y, 1)
    const pad = pads.find((p) => {
      const q = screen(p.x, 0.24, p.z)
      return Math.abs(x - q.x) < 32 && y > q.y - 48 && y < q.y + 18
    })
    game.command(selection, pad ?? camera.ground(x, y), target)
    started = true
    const ping = el('ping')
    Object.assign(ping.style, {
      left: x + 'px',
      top: y + 'px',
      borderColor: target ? '#ff6953' : '#ffef95',
    })
    ping.hidden = false
    ping.animate(
      [
        { scale: 0.4, opacity: 1 },
        { scale: 1.4, opacity: 0 },
      ],
      { duration: 560, fill: 'forwards' },
    )
    if (target) hint(stats[target.kind].name + ' 집중 공격')
    else if (pad)
      hint(
        selection.some((u) => u.kind === 'Clip') ? '용지 채집 명령' : '채집에는 종이클립이 필요합니다.',
      )
  }
}
canvas.onpointermove = (e) => {
  if (!drag) return
  const { x, y } = drag
  box.hidden = false
  Object.assign(box.style, {
    left: Math.min(x, e.clientX) + 'px',
    top: Math.min(y, e.clientY) + 'px',
    width: Math.abs(x - e.clientX) + 'px',
    height: Math.abs(y - e.clientY) + 'px',
  })
}
canvas.onpointercancel = () => {
  drag = undefined
  box.hidden = true
}
canvas.onpointerup = (e) => {
  if (!drag || e.button !== 0) return
  const { x, y } = drag,
    { clientX: a, clientY: b } = e
  const click = Math.hypot(x - a, y - b) < 6
  const hit = click ? pick(a, b, 0) : undefined
  const list = game.units.filter((u) => {
    if (u.side || u.kind === 'HQ' || !camera.visible(u)) return false
    if (click) return u === hit
    const p = screen(u.x, 0.25, u.z)
    return (p.x - a) * (p.x - x) <= 0 && (p.y - b) * (p.y - y) <= 0
  })
  selection = [...new Set(e.shiftKey ? [...selection, ...list] : list)]
  drag = undefined
  box.hidden = true
}
canvas.onwheel = (e) => {
  e.preventDefault()
  c.zoom = Math.min(2.1, Math.max(0.7, c.zoom * Math.exp(-e.deltaY * 0.001)))
}
window.onkeydown = (e) => {
  if (e.code === 'Space') {
    e.preventDefault()
    if (!e.repeat && game.winner === undefined) {
      if (modal.open) modal.close()
      else menu()
    }
    return
  }
  if (modal.open || e.repeat) return
  keys.add(e.code)
  if (e.code === 'KeyA') selectAll()
  if (e.code === 'KeyC') toggleLens()
  if (e.code === 'Escape') selection = []
  if (e.code === 'Home') home()
  if (/^Digit[1-6]$/.test(e.code)) build(roster[Number(e.code.slice(-1)) - 1])
}
window.onkeyup = (e) => keys.delete(e.code)
window.onblur = () => {
  keys.clear()
  if (started && !modal.open) menu()
}
window.onresize = scene.resize
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) {
    game.dispose()
    scene.dispose()
  }
})
function frame(now: number) {
  const dt = Math.min(0.2, (now - last) / 1000)
  last = now
  if (!modal.open) {
    const d = (a: string, b: string) => Number(keys.has(a)) - Number(keys.has(b))
    const speed = (dt * (c.macro ? 4 : 10)) / c.zoom
    camera.pan(d('ArrowRight', 'ArrowLeft') * speed, d('ArrowDown', 'ArrowUp') * speed)
    c.yaw += d('KeyE', 'KeyQ') * dt * 1.65
    if (started) {
      lag += dt
      while (lag >= 0.05) {
        game.step()
        lag -= 0.05
      }
      selection = selection.filter((u) => game.units.includes(u))
      if (game.winner !== undefined) menu()
    }
    scene.draw(game, selection)
    hud()
  }
  requestAnimationFrame(frame)
}
requestAnimationFrame(frame)
