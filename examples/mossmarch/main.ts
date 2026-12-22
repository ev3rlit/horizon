import './moss.css'
import { march, restore, type Battle } from './battle'
import { chapters, hz, lanes, roles, type Lane, type Role } from './company'
import { field, illustrations, portrait } from './field'
import { button, get, hud, icon, roadName } from './hud'
import { score } from './sound'

const saveKey = 'mossmarch.expedition.1',
  audioKey = 'mossmarch.quiet'
function read(key: string) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

async function main() {
  const song = score()
  let silent = read(audioKey) === 'yes'
  song.mute(silent)
  song.prepare()
  await illustrations
  const app = get('game'),
    board = get<HTMLCanvasElement>('map'),
    dialog = get<HTMLDialogElement>('sheet')
  const update = hud(),
    scene = field(board)
  const quiet = matchMedia('(prefers-reduced-motion: reduce)')
  let animation = 0,
    idleElapsed = 0
  let b = march()
  let speed = 1,
    carry = 0,
    finishDelay = 0,
    last: number | undefined,
    notice = 0
  let saved = read(saveKey),
    view: 'guide' | 'record' | 'pause' | undefined
  const active = () => !dialog.open && !b.terminal()
  const hideNotice = () => {
    notice = 0
    get('notice').hidden = true
  }
  function hint(message: string) {
    notice = 1450
    get('notice').textContent = message
    get('notice').hidden = false
  }
  function sound() {
    song.mute(silent)
    get('audio').innerHTML = icon(silent ? 'mute' : 'sound')
    const label = silent ? '소리 켜기' : '소리 끄기'
    get('audio').setAttribute('aria-label', label)
    get('audio').title = label
    get('sound').textContent = label
  }
  function changeSound() {
    silent = !silent
    sound()
    write(audioKey, silent ? 'yes' : 'no')
    song.unlock()
    song.tap()
  }
  function tempo(x: number) {
    speed = x
    button('speed').textContent = '×' + speed
    button('speed').setAttribute('aria-label', speed === 1 ? '두 배속으로 전환' : '기본 속도로 전환')
  }
  function collect() {
    for (const moment of b.events) {
      scene.accept(moment)
      song.play(moment)
      if (moment.kind === 'signal') hint('바람 집결 · ' + moment.paths.length + '명 합류')
      if (moment.kind === 'arrive' && moment.side === 'blue' && moment.free)
        hint(roadName(moment.at.lane) + ' 길에 방패병 합류')
    }
    b.events.length = 0
  }
  function refresh() {
    collect()
    update(b)
    scene.draw(b, 0)
  }
  function close() {
    view = undefined
    if (dialog.open) dialog.close()
    if (b.state.phase === 'paused') b.pause()
    refresh()
  }
  function save() {
    if (b.state.phase !== 'paused') return false
    const json = JSON.stringify(b.run.snapshot())
    if (!write(saveKey, json)) return false
    saved = json
    return true
  }
  function switchTo(next: Battle) {
    if (dialog.open) dialog.close()
    view = undefined
    song.clear()
    scene.reset()
    b.run.dispose()
    b = next
    carry = 0
    finishDelay = 0
    app.inert = false
    tempo(1)
    hideNotice()
    get('continue').hidden = !saved
    refresh()
  }
  function ready(chapter = b.state.chapter, seed = b.state.seed) {
    switchTo(march(seed, chapter))
  }
  function load() {
    if (!saved) return
    let next: Battle
    try {
      next = restore(JSON.parse(saved))
      if (next.state.phase !== 'paused') {
        next.run.dispose()
        throw Error('Expected a paused expedition')
      }
    } catch {
      hint('저장된 전투를 읽을 수 없어요')
      return
    }
    next.pause()
    switchTo(next)
    hint('원정대를 다시 지휘하세요')
  }
  function open(kind: NonNullable<typeof view>) {
    cancelDrag()
    if (b.state.phase === 'battle') b.pause()
    if (kind !== 'record') song.clear()
    view = kind
    const guide = kind === 'guide',
      end = kind === 'record',
      won = b.state.phase === 'won',
      draw = b.state.phase === 'draw'
    get('close').hidden = end
    get('guide').hidden = !guide
    get('record').hidden = !end
    get('feedback').hidden = true
    const actions = guide
      ? ['ok']
      : end
        ? won
          ? ['advance', 'retry', 'home']
          : ['retry', 'home']
        : ['resume', 'save', 'sound', 'retry', 'home']
    for (const node of get('actions').children) (node as HTMLElement).hidden = !actions.includes(node.id)
    button('retry').classList.toggle('action', end && !won)
    const timeout = end && b.life('red') > 0 && b.life('blue') > 0
    const label = timeout ? '시간 종료' : get('time').textContent
    get('eyebrow').textContent = guide ? '도토리 원정대' : chapters[b.state.chapter].name + ' · ' + label
    let heading = guide ? '전투 안내' : '잠시 쉬는 중'
    if (end) {
      heading = won
        ? '원정 성공!'
        : draw
          ? '무승부'
          : timeout
            ? '성 체력이 모자랐어요'
            : '성문이 무너졌어요'
      get('advance').textContent = b.state.chapter + 1 === chapters.length ? '새 원정' : '다음 전장'
      portrait(get('hero'), won || draw ? 'blue' : 'red', won ? 'bear' : draw ? 'guard' : 'mage')
      get('score').textContent = '우리 성 ' + b.life('blue') + '  ·  적 성 ' + b.life('red')
      get('stats').textContent =
        '격파 ' + b.state.defeated + '  ·  집결 ' + b.state.rallies + '  ·  도토리 사용 ' + b.state.spent
    }
    get('heading').textContent = heading
    refresh()
    dialog.showModal()
    button(actions[0]).focus({ preventScroll: true })
    get('paper').scrollTop = 0
  }
  let interrupted = false
  function interrupt() {
    if (interrupted) return
    interrupted = true
    last = undefined
    if (b.state.phase === 'battle') open('pause')
    if (b.state.phase === 'paused') save()
  }

  function send(role: Role, lane = b.state.flag) {
    if (!active()) return
    if (!b.send(role, lane)) {
      hint(b.canHire('blue', role) ?? '출전할 수 없어요')
      song.block()
    } else hideNotice()
    refresh()
  }
  function choose(lane: Lane) {
    if (active() && b.flag(lane)) {
      song.tap()
      refresh()
    }
  }
  function rally() {
    if (!active()) return
    if (!b.rally()) {
      hint(b.canRally(b.state.flag) ?? '집결할 수 없어요')
      song.block()
    }
    refresh()
  }
  function bind(id: string, action: () => void) {
    button(id).addEventListener('click', () => {
      song.unlock()
      action()
    })
  }
  bind('prev', () => ready((b.state.chapter + chapters.length - 1) % chapters.length))
  bind('next', () => ready((b.state.chapter + 1) % chapters.length))
  bind('help', () => open('guide'))
  bind('pause', () => open('pause'))
  bind('audio', changeSound)
  bind('speed', () => {
    tempo(speed === 1 ? 2 : 1)
    song.tap()
  })
  bind('sound', changeSound)
  bind('save', () => {
    get('feedback').textContent = save()
      ? '이 기기에 전투를 저장했어요'
      : '이 브라우저에서는 저장할 수 없어요'
    get('feedback').hidden = false
  })
  bind('continue', load)
  bind('resume', close)
  bind('ok', close)
  bind('close', close)
  bind('retry', () => ready())
  bind('advance', () => {
    const stage = (b.state.chapter + 1) % chapters.length
    ready(stage, stage === 0 ? (b.state.seed % 999999) + 1 : b.state.seed)
  })
  bind('home', () => {
    if (b.state.phase === 'paused') save()
    ready()
  })
  dialog.addEventListener('cancel', (e) => {
    e.preventDefault()
    if (view !== 'record') close()
  })
  for (const lane of lanes) bind(lane, () => choose(lane))
  bind('rally', rally)
  board.addEventListener('click', (e) => {
    const lane = scene.laneAt(e.clientX, e.clientY)
    song.unlock()
    if (lane) choose(lane)
  })

  type Drag = { id: number; role: Role; x: number; y: number; ghost?: HTMLCanvasElement }
  let drag: Drag | undefined, consumed: Role | undefined
  function cancelDrag() {
    if (!drag) return
    const card = button(drag.role)
    if (card.hasPointerCapture(drag.id)) card.releasePointerCapture(drag.id)
    drag.ghost?.remove()
    card.classList.remove('held')
    scene.aim()
    drag = undefined
  }
  for (const role of roles) {
    const card = button(role)
    card.addEventListener('pointerdown', (e) => {
      if (!active() || !e.isPrimary || e.button !== 0) return
      song.unlock()
      consumed = undefined
      cancelDrag()
      drag = { id: e.pointerId, role, x: e.clientX, y: e.clientY }
      card.setPointerCapture(e.pointerId)
    })
    card.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.id) return
      if (!drag.ghost) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 12) return
        drag.ghost = document.createElement('canvas')
        drag.ghost.id = 'ghost'
        drag.ghost.ariaHidden = 'true'
        portrait(drag.ghost, 'blue', role)
        card.classList.add('held')
        document.body.append(drag.ghost)
      }
      drag.ghost.style.left = e.clientX + 'px'
      drag.ghost.style.top = e.clientY + 'px'
      scene.aim(scene.laneAt(e.clientX, e.clientY))
      scene.draw(b, 0)
    })
    card.addEventListener('pointerup', (e) => {
      if (!drag || e.pointerId !== drag.id) return
      const pulled = !!drag.ghost,
        lane = scene.laneAt(e.clientX, e.clientY)
      cancelDrag()
      if (!pulled) return
      consumed = role
      if (lane) send(role, lane)
      else refresh()
    })
    for (const type of ['pointercancel', 'lostpointercapture'])
      card.addEventListener(type, () => {
        if (drag?.role === role) {
          cancelDrag()
          refresh()
        }
      })
    card.addEventListener('click', (e) => {
      if (e.detail === 0 || consumed !== role) {
        song.unlock()
        send(role)
      }
      consumed = undefined
    })
  }
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.altKey || e.metaKey || e.ctrlKey) return
    if (dialog.open) {
      if (e.code === 'KeyP' && view === 'pause') close()
      if (e.code === 'KeyR' && view === 'record') ready()
      return
    }
    const role = roles[Number(e.key) - 1]
    if (
      e.code === 'Space' &&
      e.target instanceof HTMLButtonElement &&
      e.target.matches(':focus-visible')
    )
      return
    song.unlock()
    if (role) send(role)
    else if (e.code === 'KeyA' || e.code === 'ArrowLeft') choose('left')
    else if (e.code === 'KeyD' || e.code === 'ArrowRight') choose('right')
    else if (e.code === 'Space') rally()
    else if (e.code === 'KeyP' && b.state.phase === 'battle') open('pause')
    else return
    e.preventDefault()
  })
  function frame(now: number) {
    const delta = last === undefined ? 0 : Math.min(250, Math.max(0, now - last))
    last = now
    if (!dialog.open) {
      if (notice > 0 && (notice -= delta) <= 0) hideNotice()
      if (b.state.phase === 'battle') {
        carry += delta * speed
        let changed = false
        while (carry >= 1000 / hz && b.tick()) {
          carry -= 1000 / hz
          changed = true
          if (b.frame() % 10 === 0) song.beat(b.frame() / 10)
          collect()
        }
        if (changed) update(b)
        if (b.terminal()) {
          cancelDrag()
          hideNotice()
          app.inert = true
          finishDelay = quiet.matches ? 0 : 600
        }
      } else if (b.terminal()) {
        finishDelay -= delta
      }
      // The last impact plays on the presentation clock only. Combat and
      // orders stop on the exact frame on which the result was settled.
      if (b.state.phase === 'ready') {
        idleElapsed += delta
        if (!quiet.matches && idleElapsed >= 1000 / 24) {
          scene.draw(b, idleElapsed)
          idleElapsed = 0
        }
      } else {
        idleElapsed = 0
        scene.draw(b, b.terminal() ? delta : delta * speed)
      }
      if (b.terminal() && finishDelay <= 0) open('record')
    }
    animation = requestAnimationFrame(frame)
  }
  const observer = new ResizeObserver(() => {
    scene.resize()
    scene.draw(b, 0)
  })
  observer.observe(board)
  function visibility() {
    if (document.hidden) interrupt()
    else interrupted = false
  }
  document.addEventListener('visibilitychange', visibility)
  window.addEventListener('pageshow', () => {
    interrupted = false
  })
  window.addEventListener('pagehide', (e) => {
    interrupt()
    // The back/forward cache keeps this document and its paused simulation.
    if (e.persisted) return
    // WebKit can deliver visibilitychange after pagehide.
    document.removeEventListener('visibilitychange', visibility)
    cancelAnimationFrame(animation)
    observer.disconnect()
    song.dispose()
    b.run.dispose()
  })
  document.addEventListener('contextmenu', (e) => {
    if (drag) e.preventDefault()
  })
  get('continue').hidden = !saved
  sound()
  refresh()
  app.inert = false
  animation = requestAnimationFrame(frame)
}
void main().catch((error) => {
  get('notice').hidden = false
  get('notice').textContent = '원정대를 준비하지 못했어요. 새로 열어 주세요.'
  console.error(error)
})
