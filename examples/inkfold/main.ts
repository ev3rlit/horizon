import './style.css'
import { tale, type Turn, type Order } from './tale'
import type { Fold } from './paper'
import { scroll } from './land'
import { page } from './sheet'
import { koto } from './koto'

const id = (key: string) => document.getElementById(key)!
const sound = koto(),
  draw = page(id('board') as HTMLCanvasElement)
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
function resize() {
  id('land').replaceChildren(scroll(innerWidth, innerHeight))
}
resize()
addEventListener('resize', resize)
addEventListener('pointerdown', sound.unlock)
addEventListener('keydown', sound.unlock)
let game = tale(),
  screen = game.paint()
let preview: { order: Order; turn: Turn } | undefined
let playback: { turn: Turn; start: number; struck: boolean } | undefined
let now = performance.now()
function ui() {
  const victory = game.state.phase === 'cleared' && !playback
  const finished = victory || (!screen.ink && !playback)
  id('status').textContent = '숨 ' + screen.hp + ' / 9　·　먹 ' + screen.ink + ' / 3'
  id('message').textContent = playback
    ? '접히는 강'
    : victory
      ? '첫 그림자가 풀리다'
      : finished
        ? '먹이 말랐다'
        : preview
          ? preview.order.action === 'across'
            ? '좌우로 접으면'
            : '위아래로 접으면'
          : '붉은 자리에서 벗어나세요'
  id('description').textContent = playback
    ? '먹물 자국에 깃이 떨어집니다.'
    : victory
      ? '까마귀의 깃이 스스로를 꿰뚫었습니다.'
      : '먹 하나로 종이를 접습니다. 학과 적이 옮겨 가도 붉은 공격 자국은 남습니다.'
  if (preview)
    id('description').textContent =
      '먹 −1　·　학은 무사합니다. ' +
      (preview.turn.end.figures.length
        ? '까마귀의 깃이 빈 곳을 칩니다.'
        : '까마귀가 자기 깃에 맞아 쓰러집니다.')
  id('choices').hidden = !!preview || !!playback || finished
  id('response').hidden = !preview
  id('again').hidden = !finished
}
function choose(action: Fold) {
  if (preview || playback) return
  const order = { action, revision: game.state.revision }
  const turn = game.preview(order)
  if (turn) preview = { order, turn }
  ui()
}
id('across').onclick = () => choose('across')
id('down').onclick = () => choose('down')
id('cancel').onclick = () => {
  preview = undefined
  ui()
}
id('confirm').onclick = () => {
  if (!preview || playback) return
  const result = game.play(preview.order)
  preview = undefined
  if (!result) return
  playback = { turn: result, start: now, struck: false }
  screen = { ...result.before, ink: result.end.ink }
  sound.crease()
  ui()
}
id('again').onclick = () => {
  game.run.dispose()
  game = tale()
  screen = game.paint()
  sound.hush()
  ui()
}
ui()
function frame(at: number) {
  now = at
  const t = reduced.matches ? 0 : at / 1000
  if (playback) {
    const u = (at - playback.start) / (reduced.matches ? 175 : 520)
    const beats = playback.turn.beats
    if (u >= 1 && !playback.struck) {
      sound.strike()
      playback.struck = true
    }
    if (u >= 2) {
      screen = playback.turn.end
      playback = undefined
      ui()
      if (!screen.figures.length) {
        sound.string(392)
        sound.string(587, 0.14)
        sound.string(880, 0.28)
      }
      draw(screen, t)
    } else {
      const i = u >= 1 ? 1 : 0
      const beat = beats[i]
      draw(beat.sheet, t, {
        from: i ? beats[0].sheet : screen,
        beat,
        progress: reduced.matches ? 1 : u - i,
      })
    }
  } else if (preview) {
    const beat = preview.turn.beats[0]
    draw(beat.sheet, t, { from: screen, beat, progress: 1, preview: true })
  } else draw(screen, t)
  raf = requestAnimationFrame(frame)
}
let raf = requestAnimationFrame(frame)
function dispose() {
  cancelAnimationFrame(raf)
  game.run.dispose()
  sound.dispose()
}
addEventListener('pagehide', (e) => {
  if (!e.persisted) dispose()
})
import.meta.hot?.dispose(dispose)
