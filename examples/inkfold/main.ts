import './style.css'
import { tale, type Tale, type Turn, type Order, type Painting, type Beat } from './tale'
import { bookmark, type Selection } from './bookmark'
import { landscape } from './cover'
import { side } from './grid'
import { chapters } from './journey'
import { page } from './sheet'
import { koto } from './koto'
import { icon } from './icons'
import { queue, advise, label, summary, timeline, report, beatName } from './reading'
import { button, id, show, text, initialize, offer, collection, epilogue, cellLabel } from './pages'

initialize()
const sound = koto(),
  art = landscape(id('land'))
const guide = id('guide') as HTMLDialogElement
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const slot = 'everlight.inkfold.album.v1'
const draw = page(id('board') as HTMLCanvasElement)
const tiles = Array.from({ length: side * side }, (_, i) => {
  const el = document.createElement('button')
  el.id = 'tile-' + i
  el.hidden = true
  el.style.gridColumn = String((i % side) + 1)
  el.style.gridRow = String(Math.floor(i / side) + 1)
  return el
})
id('cells').append(...tiles)
let g: Tale | undefined,
  face = 'home'
let pending: Selection | undefined
let saved: { data: string; page: ReturnType<typeof bookmark> } | undefined
let playing: { turn: Turn; index: number; elapsed: number } | undefined
let screen: Painting | undefined,
  available: Order[] = [],
  marked = -1,
  lastFocus: HTMLElement | undefined
let previous = performance.now(),
  messageUntil = 0,
  raf = 0
function message(body: string) {
  text('note', body)
  show('note', true)
  messageUntil = Math.max(previous, performance.now()) + 2000
}
function switchTo(key: 'home' | 'play' | 'fork' | 'ending') {
  if (face === 'fork' && key !== 'fork') {
    button('choose').onclick = null
    id('paths').replaceChildren()
  }
  face = key
  for (const name of ['home', 'play', 'fork', 'ending']) show(name, name === key)
  const front = key === 'home' || key === 'ending'
  document.body.className = front ? 'front' : key === 'fork' ? 'crossroads' : 'field'
  show('stats', !front)
  show('pouch', !front)
  show('save', !front)
  show('note', false)
  art.resize(key === 'ending' ? g!.state.phase : key)
}
function stats(s: Painting) {
  text('hp', s.hp)
  text('ink', s.ink)
  text('count', g!.state.route.length)
}
function buttons(mode: 'input' | 'preview' | 'resolve') {
  show('moves', mode === 'input')
  show('response', mode === 'preview')
  show('resolving', mode === 'resolve')
  show('cells', mode === 'input')
  for (const k of ['save', 'help', 'pouch']) button(k).disabled = mode === 'resolve'
  id('reading').classList.toggle('preview', mode === 'preview')
}
function ready(game: Tale) {
  const s = game.state
  screen = game.paint()
  stats(screen)
  buttons('input')
  if (s.phase === 'cleared') {
    switchTo('fork')
    const revision = s.revision
    offer(
      game,
      (i) => {
        if (g !== game || !game.choose(i, revision)) return
        marked = -1
        sound.cadence('path')
        ready(game)
      },
      (i) => (marked = i),
      marked,
    )
    return
  }
  if (s.phase !== 'turn') {
    switchTo('ending')
    epilogue(game)
    return
  }
  if (face !== 'play') switchTo('play')
  const chapter = s.route.length
  text('location', chapters[chapter])
  text('counter', '제 ' + (chapter + 1) + ' 장')
  id('leaves').innerHTML = chapters
    .map((_, i) => '<i class="' + (i < chapter ? 'past' : i === chapter ? 'now' : '') + '"></i>')
    .join('')
  text('turn', s.turn + ' 수')
  text('title', chapter === 0 && s.turn === 1 ? '학을 붉은 자리에서 구하세요' : '적의 차례 · 번호 순')
  id('queue').innerHTML = queue(screen)
  text('hint', advise(game))
  available = game.options()
  for (const el of tiles) {
    el.hidden = true
    el.onclick = null
  }
  for (const m of available)
    if ('cell' in m) {
      const el = tiles[m.cell]
      el.hidden = false
      el.title = cellLabel(m, game)
      el.setAttribute('aria-label', el.title)
      el.onclick = () => select(m)
    }
  for (const k of ['across', 'down'] as const) {
    const reason = game.reason({ action: k, revision: s.revision })
    button(k).disabled = !!reason
    button(k).title = reason ?? '먹 하나로 학과 그림자의 위치를 뒤집습니다'
  }
}
function dropBookmark() {
  saved?.page.game.run.dispose()
  saved = undefined
}
function enter(next: Tale, peek?: Selection, choice = -1) {
  dropBookmark()
  g?.run.dispose()
  g = next
  sound.reset()
  id('collection').replaceChildren()
  pending = playing = undefined
  lastFocus = undefined
  marked = choice
  ready(next)
  if (peek) preview(peek)
}
function select(order: Order) {
  if (!g || pending || playing || face !== 'play' || guide.open) return
  const refusal = g.reason(order)
  if (refusal) {
    message(refusal)
    return
  }
  const turn = g.preview(order)
  if (!turn) return
  preview({ order, turn })
}
function preview(selection: Selection) {
  const { order, turn } = selection
  show('note', false)
  lastFocus =
    document.activeElement instanceof HTMLButtonElement && !document.activeElement.hidden
      ? document.activeElement
      : undefined
  pending = selection
  buttons('preview')
  id('title').innerHTML = label(order, g!)
  id('queue').innerHTML = timeline(turn)
  text('hint', summary(turn))
  button('confirm').focus({ preventScroll: true })
}
function cancel() {
  if (!pending || !g) return
  pending = undefined
  ready(g)
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true })
  lastFocus = undefined
}
const length: Record<Beat['kind'], number> = {
  fold: 480,
  step: 214,
  rest: 225,
  cut: 255,
  well: 205,
  echo: 310,
  skip: 140,
  strike: 324,
  fog: 258,
  thorn: 230,
}
function cue(t: Turn, index: number) {
  const b = t.beats[index]
  stats(b.sheet)
  text('event', beatName(b, t) + ' · ' + report(b, t))
  id('queue').innerHTML = timeline(t, index)
  sound.action(b)
}
function confirm() {
  if (!g || !pending || playing) return
  const turn = g.play(pending.order)
  pending = undefined
  if (!turn) {
    ready(g)
    return
  }
  playing = { turn, index: 0, elapsed: 0 }
  buttons('resolve')
  cue(turn, 0)
}
id('confirm').onclick = confirm
id('cancel').onclick = cancel
for (const action of ['across', 'down', 'rest'] as const)
  id(action).onclick = () => {
    if (g) select({ action, revision: g.state.revision })
  }
id('new').onclick = () => enter(tale())
id('retry').onclick = () => enter(tale(undefined, g!.state.seed))
id('another').onclick = () => enter(tale(undefined, (g!.state.seed % 999999) + 1))
id('sound').onclick = () => {
  const on = sound.toggle()
  const el = button('sound')
  el.innerHTML = icon(on ? 'sound' : 'mute')
  el.setAttribute('aria-label', (el.title = on ? '소리 끄기' : '소리 켜기'))
}
function openBook(items: boolean) {
  if (playing || guide.open) return
  if (items && g) collection(g)
  show('manual', !items)
  show('collection', items)
  guide.showModal()
  guide.scrollTop = 0
}
id('help').onclick = () => openBook(false)
id('pouch').onclick = () => openBook(true)
function inspectSlot() {
  dropBookmark()
  try {
    const data = localStorage.getItem(slot)
    show('resume', !!data)
    text('error', '')
    if (!data) return
    const page = bookmark(data)
    saved = { data, page }
    text('resume', '제' + (page.game.state.route.length + 1) + '장 이어 읽기')
  } catch {
    show('resume', false)
    text('error', '저장한 여정을 열 수 없습니다. 첫 장부터 다시 시작하세요.')
  }
}
// Prepare the chapter and the exact pending forecast after the cover has
// painted. A click before idle, or a change from another tab, uses fresh data.
try {
  if (localStorage.getItem(slot)) {
    show('resume', true)
    const prepare = () => {
      if (face === 'home' && !saved) inspectSlot()
    }
    if ('requestIdleCallback' in window) requestIdleCallback(prepare, { timeout: 600 })
    else setTimeout(prepare, 60)
  }
} catch {
  text('error', '이 브라우저에서는 여정을 저장할 수 없습니다.')
}
window.addEventListener('storage', (e) => {
  if (face === 'home' && (e.key === slot || e.key === null)) inspectSlot()
})
function save() {
  if (!g || playing || !['fork', 'play'].includes(face)) return
  try {
    localStorage.setItem(
      slot,
      JSON.stringify({ book: g.run.snapshot(), peek: pending?.order, choice: marked }),
    )
    message('여정 저장 완료 · 제' + (g.state.route.length + 1) + '장')
  } catch {
    message('저장하지 못했습니다. 브라우저의 저장 공간을 확인하세요.')
  }
}
id('save').onclick = save
id('resume').onclick = () => {
  try {
    const data = localStorage.getItem(slot)
    if (!data) throw Error('Empty slot')
    const read = saved?.data === data ? saved.page : bookmark(data)
    if (read === saved?.page) saved = undefined
    enter(read.game, read.pending, read.choice)
  } catch {
    dropBookmark()
    text('error', '이 여정은 열 수 없습니다. 첫 장부터 다시 시작하세요.')
  }
}
window.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || guide.open) return
  if (e.repeat || playing) {
    if (['Space', 'Enter'].includes(e.code)) e.preventDefault()
    return
  }
  if (e.code === 'KeyS') {
    save()
    return
  }
  if (e.code === 'Escape' && pending) {
    cancel()
    return
  }
  if (e.code === 'KeyH') {
    openBook(false)
    return
  }
  if (!g || face !== 'play') return
  if (pending) {
    if (e.code === 'Enter' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault()
      confirm()
    }
    return
  }
  const move = ({ KeyQ: 'across', KeyE: 'down', KeyR: 'rest' } as const)[
    e.code as 'KeyQ' | 'KeyE' | 'KeyR'
  ]
  if (move) {
    select({ action: move, revision: g.state.revision })
    return
  }
  const delta = (
    { ArrowUp: -side, ArrowDown: side, ArrowLeft: -1, ArrowRight: 1 } as Record<string, number>
  )[e.code]
  if (delta) {
    e.preventDefault()
    const order = available.find((m) => 'cell' in m && m.cell === g!.state.at + delta)
    if (order) select(order)
    else message('선택할 수 있는 이웃 칸을 고르세요.')
  }
})
window.addEventListener('pointerdown', sound.unlock)
window.addEventListener('keydown', sound.unlock)
window.addEventListener('resize', () => art.resize())
function advance(now: number) {
  const dt = Math.max(0, Math.min(240, now - previous))
  previous = now
  if (now >= messageUntil && !id('note').hidden) show('note', false)
  const t = reduced.matches ? 0 : now / 1000
  if (playing && g) {
    const player = playing
    const turn = player.turn
    const duration = () => (reduced.matches ? 112 : length[turn.beats[player.index].kind])
    player.elapsed += dt
    while (player.elapsed >= duration()) {
      player.elapsed -= duration()
      if (++player.index === turn.beats.length) {
        playing = undefined
        if (g.state.phase !== 'turn') sound.cadence(g.state.phase)
        ready(g)
        break
      }
      cue(turn, player.index)
    }
    if (playing) {
      const i = player.index,
        beat = turn.beats[i]
      draw(beat.sheet, t, {
        beat,
        forecast: ['fold', 'step', 'rest', 'well'].includes(beat.kind) ? turn.beats : undefined,
        progress: reduced.matches ? 1 : player.elapsed / duration(),
        from: i ? turn.beats[i - 1].sheet : turn.before,
      })
      return
    }
  }
  if (face === 'play' && screen) {
    if (pending) {
      const step = pending.turn.beats[0]
      draw(step.sheet, t, {
        beat: step,
        from: screen,
        progress: 1,
        preview: true,
        forecast: pending.turn.beats,
      })
    } else draw(screen, t, undefined, available)
  } else if (face !== 'fork') art.draw(t)
  if (!pending && g && !guide.open) sound.song()
}
function frame(now: number) {
  advance(now)
  raf = requestAnimationFrame(frame)
}
switchTo('home')
raf = requestAnimationFrame(frame)
function dispose() {
  cancelAnimationFrame(raf)
  dropBookmark()
  g?.run.dispose()
  sound.dispose()
}
addEventListener('pagehide', (e) => {
  if (!e.persisted) dispose()
})
import.meta.hot?.dispose(dispose)
