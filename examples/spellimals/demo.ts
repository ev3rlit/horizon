import './style.css'
import { play } from './learning/play'
import { spectate } from './learning/watch'
import { cards, type Decision, type Side } from './cards'
import { champion, type Fighter } from './battle'
import { hz } from './gas'
import { board, byId, historyPage, panel, report, rewards, settings, title } from './hud'
import { decorate, icon } from './icons'
import { journal, matches, resume, start, type Journal } from './journey'
import { restore, session, type Session } from './session'
import { sound } from './sound'
import { elementName, elements, spellName, type Element as SpellElement } from './spell'
import { modes, type Mode, type Observation, type VisualPlan } from './presentation'
import { colors } from './herd'
import { habitatFor, habitats, places, type HabitatId } from './habitats'
import { develop } from './plates'
import { viewport } from './view'

export function bootDemo() {
const game = byId('game')
const modal = byId<HTMLDialogElement>('panel')
const draft = byId('rewards')
const loading = byId('loading')
const field = byId<HTMLCanvasElement>('world')
const mode = new URLSearchParams(location.search).get('learning')
const spectator = mode === 'watch'
const slot = mode === 'play' ? 'spellimals.learning.v1' : 'spellimals.v1'
function read(key: string) {
  try {
    return localStorage.getItem(slot + key)
  } catch {
    return null
  }
}
function store(key: string, data: string) {
  try {
    localStorage.setItem(slot + key, data)
  } catch {
    notify('자동 저장을 사용할 수 없습니다. 설정에서 기록을 저장하세요.')
  }
}

let message = 0
function notify(text: string) {
  clearTimeout(message)
  const toast = byId('toast')
  toast.textContent = text
  message = window.setTimeout(() => (toast.textContent = ''), 2600)
}

async function boot() {
  const view = await viewport(field)
  develop(view.photograph)
  decorate()
  let current: Session
  const experiment = mode === 'play' ? play(draft, () => current, replace, notify) : undefined
  try {
    current = spectator ? restore(null) : experiment ? experiment.load() : restore(read('.journey'))
  } catch {
    current = restore(null)
    notify('저장된 기록을 읽을 수 없어 첫 전투를 준비했습니다.')
  }
  let original: Session | undefined, recording: Journal | undefined, singleRound: number | undefined
  let player: ReturnType<typeof board>
  let focus: Fighter | undefined
  const savedMode = read('.mode') as Mode,
    savedElement = read('.element') as SpellElement
  const observation: Observation = {
    mode: Object.hasOwn(modes, savedMode) ? savedMode : 'tactical',
    element: elements.includes(savedElement) ? savedElement : 'ice',
    adaptive: read('.adaptive') !== 'false',
    actor: -1,
  }
  const pinned = read('.habitat') as HabitatId
  let chosen: HabitatId | undefined = places.includes(pinned) ? pinned : undefined
  const here = () => habitatFor(current.fight.round, chosen)
  let visual: VisualPlan
  let subject: { side: Side; id: number } | undefined
  function highlight(unit: Fighter) {
    observation.actor = unit.body.actor.id
    subject = { side: unit.side, id: unit.animal.id }
    redraw = true
  }
  function modeTitle() {
    const { mode, element, actor } = observation
    const target = current.fight.fighters.find((u) => u.body.actor.id === actor)
    return (
      modes[mode][0] +
      (mode === 'element' ? ' · ' + elementName[element] : mode === 'focus' ? ' · ' + target?.animal.name : '')
    )
  }
  function observe() {
    const { mode, element, adaptive } = observation
    const { missiles } = current.fight
    inspect(
      panel(
        '관전 모드',
        `<div class="viewPrefs">
    <div class="modes">${(Object.keys(modes) as Mode[]).map((key) => `<button data-mode="${key}" aria-pressed="${mode === key}"><b>${modes[key][0]}</b><span>${modes[key][1]}</span></button>${key === 'element' ? `<div class="elements" aria-label="강조할 원소">${elements.map((id) => `<button data-element="${id}" style="--hue:${colors(id)}" aria-pressed="${mode === 'element' && id === element}">${elementName[id]}</button>`).join('')}</div>` : ''}`).join('')}</div>
    <label><input id="adaptive" type="checkbox" ${adaptive ? 'checked' : ''}> 효과 밀도 자동 조절</label>
    <p>투사체 ${missiles.length}개 · 전투 밀도 ${Math.round(visual.density * 100)}% · 잔상 ${visual.trail}단계</p>
    <p>전장이 붐비면 잔상과 불빛을 줄입니다. 투사체 수와 피해는 유지됩니다.</p></div>`,
      ),
      'observer',
    )
  }
  function changeMode(mode: Mode) {
    observation.mode = mode
    if (mode === 'focus' && focus) highlight(focus)
    store('.mode', mode)
    modal.close()
    sync()
    notify(modeTitle() + (mode === 'focus' ? ' · 체력바로 대상 변경' : ''))
  }
  let rate = 1,
    auto = false
  let calm =
    read('.calm') === null ? matchMedia('(prefers-reduced-motion: reduce)').matches : read('.calm') === 'true'
  let bloom = read('.bloom') !== 'false'
  let redraw = true
  let last = 0,
    elapsed = 0,
    accumulated = 0,
    hold = 0
  const music = sound(read('.sound') !== 'false', () => {
    notify('이 브라우저에서는 소리를 재생할 수 없습니다.')
    audioState()
  })

  function save() {
    if (original || spectator) return
    if (experiment) experiment.save()
    else store('.journey', current.save())
  }
  function audioState() {
    const button = byId('audio')
    button.innerHTML = icon(music.enabled ? 'sound' : 'mute')
    button.setAttribute('aria-pressed', String(music.enabled))
    button.title = music.enabled ? '소리 끄기' : '소리 켜기'
    button.setAttribute('aria-label', button.title)
    const option = modal.querySelector<HTMLInputElement>('#sound')
    if (option) option.checked = music.enabled
  }
  function track(unit?: Fighter) {
    focus = unit
    const camera = byId('camera')
    camera.classList.toggle('tracking', !!focus)
    camera.title = focus ? focus.animal.name + ' 추적 종료' : '시점 초기화'
    camera.setAttribute('aria-label', camera.title)
    for (const bar of document.querySelectorAll<HTMLElement>('.life')) {
      bar.classList.toggle('tracked', focus?.body.actor.id === Number(bar.dataset.unit))
    }
    redraw = true
  }

  function drawDraft() {
    if (experiment) return experiment.draw()
    const left = draft.querySelector('.candidates')?.scrollLeft || 0
    const top = draft.querySelector('.deck')?.scrollTop || 0
    const scroll = draft.querySelector('.deck')?.scrollLeft || 0
    const focus = document.activeElement
    const key = focus instanceof HTMLElement && draft.contains(focus) ? focus.dataset.card : undefined
    draft.innerHTML = rewards(current.fight, current.hand, current.picks, current.pending, current.rerolls)
    draft.querySelector('.candidates')!.scrollLeft = left
    const deck = draft.querySelector('.deck')!
    deck.scrollTop = top
    deck.scrollLeft = scroll
    if (key) draft.querySelector<HTMLElement>('[data-card="' + key + '"]')?.focus({ preventScroll: true })
  }
  function sync() {
    redraw = true
    const { phase, fight } = current
    const paused = phase === 'paused'
    const picking = phase === 'draft'
    game.dataset.phase = phase
    const lens = byId('observe')
    lens.title = '관전 모드 (V) · ' + modeTitle()
    lens.dataset.label = modeTitle()
    lens.classList.toggle('active', observation.mode !== 'tactical')
    game.dataset.mode = observation.mode
    byId('place').textContent = habitats[here()].name
    music.settle(habitats[here()], fight)
    game.classList.toggle('calm', calm)
    byId('start').hidden = phase !== 'ready'
    byId('transport').hidden = phase === 'ready' || phase === 'result' || picking
    byId('pause').innerHTML = icon(paused ? 'play' : 'pause')
    byId('pause').title = paused ? '계속하기' : '일시정지'
    byId('pause').setAttribute('aria-label', byId('pause').title)
    byId('stopReplay').hidden = !original
    byId('auto').hidden = !!original || !!experiment
    if (experiment)
      byId('transport').querySelector<HTMLButtonElement>('[data-action=finish]')!.hidden = !!original || paused
    byId('auto').setAttribute('aria-pressed', String(auto))
    for (const el of document.querySelectorAll<HTMLElement>('[data-rate]'))
      el.setAttribute('aria-pressed', String(rate === Number(el.dataset.rate)))
    const banner = byId('banner')
    banner.hidden = !paused && phase !== 'result'
    banner.textContent = paused ? '일시정지' : fight.outcome ? title[fight.outcome] : ''
    banner.className = fight.outcome || ''
    if (fight.outcome) {
      const best = fight.teams.dawn.reduce((a, b) => (a.stats.damage > b.stats.damage ? a : b))
      const summary = document.createElement('small')
      summary.textContent =
        '아침 무리 최고 피해　' +
        best.animal.name +
        '　' +
        best.stats.damage +
        ' 피해  ·  ' +
        best.stats.activations +
        '회 발동'
      banner.append(summary)
    }
    for (const query of ['header', 'footer', '#bars', '#world'])
      document.querySelector<HTMLElement>(query)!.inert = picking
    if (picking) {
      byId('toast').textContent = ''
      drawDraft()
    }
    draft.hidden = !picking
    if (!picking) draft.replaceChildren()
    audioState()
    view.setPost(bloom)
  }
  function show(run: Session) {
    experiment?.invalidate()
    current = run
    const previous = subject && run.fight.teams[subject.side][subject.id]
    highlight(previous ?? run.fight.teams.dawn[0])
    player = board(run.fight, view)
    track()
    accumulated = 0
    hold = 0
    sync()
    if (champion(current.fight.round) && !original) notify('우두머리 출현 · 저녁 무리의 선봉이 강화됩니다')
  }
  function replace(run: Session) {
    current.fight.dispose()
    show(run)
    save()
  }
  function note(choice: Decision, prior: number) {
    const {
      party: { dawn },
    } = current.fight
    const summary = choice.picks.map(({ card, target }) => {
      if (card === 'recruit') return dawn.units.at(-1)!.name + ' 합류'
      if (target === undefined) return cards.get(card)!.title
      const { name, spell } = dawn.units[target]
      const index = spell.findIndex((g) =>
        [g.via, ...g.parts, ...g.wraps].some((part) => part?.round === prior && part.card === card),
      )
      const item = name + ' · ' + cards.get(card)!.title
      const g = spell[index]
      if (choice.picks.length === 1 && g?.via?.round === prior && g.via.card === card) {
        return (
          item +
          '　#' +
          (g.via.parent + 1) +
          ' ' +
          spellName(spell[g.via.parent]) +
          ' → #' +
          (index + 1) +
          ' ' +
          spellName(g)
        )
      }
      return item + (index >= 0 ? ' #' + (index + 1) : '')
    })
    notify(summary.join('　') + (champion(prior + 1) ? '　우두머리 출현' : ''))
  }
  function apply(choice: Decision) {
    const prior = current.fight.round
    const next = current.advance(choice)
    replace(session(next, true))
    note(choice, prior)
  }

  function watch(log?: Journal, round?: number) {
    if (original) return
    if (log && !log.turns.length) {
      byId('warning').textContent = '보상을 적용한 기록이 없습니다.'
      return
    }
    // Seeking a local round replays just the decisions before it. A full
    // replay starts from seed alone and checks every intermediate battle.
    const entry = log
      ? round
        ? resume({ ...log, turns: log.turns.slice(0, round - 1) })
        : start(log.seed)
      : current.journey
    modal.close()
    if (current.phase === 'battle') current.toggle()
    save()
    original = current
    recording = log
    singleRound = round
    show(session(entry, true))
    notify(
      round
        ? round + '라운드 다시 보기'
        : log
          ? '기록 재생 · ' + log.turns.length + '개 라운드'
          : '이번 전투 다시 보기',
    )
  }
  function exitReplay(text: string) {
    if (!original) return
    const back = original
    original = undefined
    recording = undefined
    singleRound = undefined
    modal.close()
    replace(back)
    notify(text)
  }
  function afterResult() {
    if (original) {
      if (!recording) {
        exitReplay('다시 보기를 마쳤습니다.')
        return
      }
      const entry = recording.turns[current.fight.round - 1]
      try {
        if (!matches(current.fight.result(), entry)) throw Error('Replay mismatch')
        const next = current.advance(entry.choice)
        if (singleRound) exitReplay(singleRound + '라운드의 결과가 일치합니다.')
        else if (next.round > recording.turns.length) exitReplay('모든 라운드의 결과가 일치합니다.')
        else replace(session(next, true))
      } catch {
        exitReplay(current.fight.round + '라운드의 기록이 일치하지 않습니다.')
      }
    } else if (auto) apply(current.auto())
    else {
      current.draft()
      sync()
      save()
    }
  }

  function inspect(html: string, kind: string) {
    const top = modal.querySelector('.leaders')?.scrollTop || 0
    modal.className = kind
    modal.innerHTML = html
    if (!modal.open) modal.showModal()
    modal.scrollTop = 0
    const list = modal.querySelector('.leaders')
    if (list) list.scrollTop = top
  }
  function stats(member?: Fighter, side: Side = 'dawn') {
    const { fight, journey } = current
    const hero = member || fight.teams[side].reduce((a, b) => (a.stats.damage >= b.stats.damage ? a : b))
    inspect(
      report(fight, hero, journey, current.pending ? cards.get(current.pending) : undefined, !!original),
      'stats',
    )
  }
  function exportFile() {
    const { log } = current.journey
    const url = URL.createObjectURL(new Blob([JSON.stringify(log, null, 2)], { type: 'application/json' }))
    const link = document.createElement('a')
    link.download = 'spellimals-' + log.seed + '-r' + log.turns.length + '.json'
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  modal.addEventListener('change', async (event) => {
    const input = event.target as HTMLInputElement
    if (input.id === 'adaptive') {
      observation.adaptive = input.checked
      modal.close()
      notify('효과 밀도 자동 조절 ' + (input.checked ? '켜짐' : '꺼짐'))
    }
    if (input.id === 'bloom') bloom = input.checked
    if (input.id === 'calm') calm = input.checked
    if (input.id === 'sound' && input.checked !== music.enabled) music.toggle()
    if (input.type === 'checkbox') {
      store('.' + input.id, String(input.checked))
      sync()
    }
    const file = input.files?.[0]
    if (!file) return
    try {
      const data = journal.parse(JSON.parse(await file.text()))
      if (modal.open && input.isConnected) watch(data)
    } catch {
      if (input.isConnected) byId('warning').textContent = '올바른 Spellimals 리플레이 파일을 선택하세요.'
    } finally {
      input.value = ''
    }
  })
  modal.addEventListener('submit', (e) => {
    e.preventDefault()
    const seed = byId<HTMLInputElement>('newSeed').valueAsNumber
    const begin = () => {
      modal.close()
      auto = false
      experiment?.reset()
      rate = 1
      view.reset()
      replace(session(start(seed)))
    }
    if (!current.fight.frame && !current.journey.log.turns.length) begin()
    else {
      inspect(
        panel(
          '새 게임 시작',
          `<div class="prefs"><p>현재 진행을 지우고 시드 ${seed}로 다시 시작할까요?</p>
      <div class="options"><button class="sub" data-action="close">취소</button><button id="confirm" class="sub">시작하기</button></div></div>`,
        ),
        'settings',
      )
      byId('confirm').onclick = begin
    }
  })
  modal.addEventListener('click', (e) => {
    if (e.target !== modal) return
    const rect = modal.getBoundingClientRect()
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom)
      modal.close()
  })
  function pick(card: string) {
    if (experiment) return experiment.card(card)
    if (current.choose(card)) {
      music.pick()
      drawDraft()
      draft
        .querySelector<HTMLElement>('[data-card="' + card + '"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      save()
    }
  }
  document.addEventListener(
    'wheel',
    (e) => {
      const list = (e.target as HTMLElement).closest<HTMLElement>('#roster,.candidates,.deck')
      if (!list || list.scrollWidth <= list.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return
      list.scrollLeft += e.deltaY
      e.preventDefault()
    },
    { passive: false },
  )
  function act(action?: string) {
    switch (action) {
      case 'start':
      case 'pause':
        current.toggle()
        sync()
        save()
        break
      case 'finish':
        if (experiment && !original && current.phase === 'battle') {
          while (current.tick()) { /* advance the real battle without rendering each tick */ }
          afterResult()
        }
        break
      case 'auto':
        if (experiment) return
        auto = !auto
        sync()
        notify(auto ? '매 라운드 카드를 자동으로 고릅니다.' : '직접 성장 카드를 선택합니다.')
        break
      case 'observe':
        observe()
        break
      case 'camera':
        track()
        view.reset()
        break
      case 'stats':
        stats()
        break
      case 'settings':
        inspect(settings(current.journey, calm, bloom, music.enabled, !!original, chosen), 'settings')
        break
      case 'close':
        modal.close()
        break
      case 'audio':
        music.toggle()
        audioState()
        store('.sound', String(music.enabled))
        break
      case 'random':
        byId<HTMLInputElement>('newSeed').value = String(crypto.getRandomValues(new Uint32Array(1))[0])
        break
      case 'export':
        exportFile()
        break
      case 'import':
        byId('file').click()
        break
      case 'watch':
        watch(current.journey.log)
        break
      case 'review':
        watch()
        break
      case 'exit':
        exitReplay('리플레이 종료')
        break
      case 'reroll':
        if (experiment) return
        if (current.reroll()) {
          music.pick()
          drawDraft()
          save()
        }
        break
      case 'apply':
        if (experiment) return experiment.submit()
        if (current.complete()) {
          music.pick()
          apply({ picks: current.picks, rerolls: current.rerolls })
        }
        break
    }
  }
  document.addEventListener('click', (event) => {
    const button = (event.target as Element).closest('button')
    if (!button || !button.isConnected || spectator) return
    const data = button.dataset
    if (data.action !== 'audio') music.unlock()
    if (data.mode) changeMode(data.mode as Mode)
    else if (data.element) {
      observation.element = data.element as SpellElement
      store('.element', observation.element)
      changeMode('element')
    } else if (
      data.unit &&
      observation.mode === 'focus' &&
      current.phase !== 'draft' &&
      Number(data.unit) !== observation.actor
    ) {
      const hero = current.fight.fighters.find((u) => u.body.actor.id === Number(data.unit))
      if (hero) {
        highlight(hero)
        if (focus && hero.hp) track(hero)
        sync()
        notify(modeTitle())
      }
    } else if (data.habitat) {
      chosen = places.find((id) => id === data.habitat)
      store('.habitat', chosen ?? 'auto')
      modal.close()
      sync()
      notify('서식지 · ' + habitats[here()].name)
    } else if (data.rate) {
      rate = Number(data.rate)
      sync()
    } else if (data.focus) {
      const hero = current.fight.fighters.find((u) => u.body.actor.id === Number(data.focus))
      if (hero?.hp) {
        modal.close()
        if (observation.mode === 'focus') {
          highlight(hero)
          sync()
        }
        track(hero)
        notify(hero.animal.name + ' 추적 중 · 카메라 버튼으로 전체 보기')
      }
    } else if (data.unit || data.inspect)
      stats(current.fight.fighters.find((u) => u.body.actor.id === Number(data.unit || data.inspect)))
    else if (data.page !== undefined) inspect(historyPage(current.journey, Number(data.page)), 'history')
    else if (data.review) watch(current.journey.log, Number(data.review))
    else if (data.side) stats(undefined, data.side as Side)
    else if (data.card) pick(data.card)
    else if (data.target !== undefined) {
      if (experiment) return experiment.target(Number(data.target))
      if (current.target(Number(data.target))) {
        if (modal.open) modal.close()
        music.pick()
        drawDraft()
        save()
      }
    } else act(data.action)
  })
  document.addEventListener('keydown', (e) => {
    if (spectator || modal.open || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.code === 'KeyV' && current.phase !== 'draft') {
      observe()
      return
    }
    if (e.key === 'Escape' && original) {
      exitReplay('리플레이 종료')
      return
    }
    if (current.phase === 'draft') {
      const card = current.hand[(Number(e.key) + 9) % 10]
      if (card && /^[0-9]$/.test(e.key)) {
        e.preventDefault()
        music.unlock()
        pick(card.id)
      } else if (e.key === 'Enter' && current.complete() && !(e.target instanceof HTMLButtonElement))
        act('apply')
    } else if (e.code === 'Space') {
      e.preventDefault()
      music.unlock()
      act('pause')
    }
  })
  document.addEventListener('visibilitychange', () => {
    last = 0
    redraw = true
    if (document.hidden) save()
  })
  window.addEventListener('pagehide', save)
  field.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    if (current.phase === 'battle') current.toggle()
    save()
    loading.lastElementChild!.textContent = '그래픽 연결을 복구하는 중…'
    loading.hidden = false
  })
  field.addEventListener('webglcontextrestored', () => location.reload())

  function render(dt = 0) {
    redraw = false
    const after = current.phase === 'draft' ? hz : hold * hz
    if (focus && !focus.hp) track()
    visual = view.render(current.fight, {
      habitat: here(),
      observation,
      seconds: calm ? 0 : elapsed,
      dt,
      calm,
      after,
      director: auto || !!original,
      focus,
    })
    player.update(calm, after, visual, observation)
    Object.assign(window, {
      __THREE_GAME_DIAGNOSTICS__: {
        presentation: {
          ...observation,
          density: visual.density,
          trail: visual.trail,
          particles: visual.particles,
          glow: visual.glow,
        },
        renderer: view.diagnostics(),
        phase: current.phase,
        round: current.fight.round,
        tick: current.fight.frame,
        actors: current.fight.fighters.length,
        missiles: current.fight.missiles.length,
        fields: current.fight.fields.length,
        inFlight: current.fight.inFlight,
        denied: current.fight.denied,
        replay: !!original,
      },
    })
  }
  function frame(ms: number) {
    const dt = last ? Math.max(0, Math.min(0.25, (ms - last) / 1000)) : 0
    last = ms
    if (!document.hidden && !modal.open) {
      if (current.phase === 'battle') {
        accumulated += dt * hz * rate
        while (accumulated >= 1 && current.tick()) {
          accumulated--
          view.step(current.fight, here())
          player.step()
          music.step(current.fight)
        }
        if (current.fight.outcome) {
          music.end()
          sync()
          save()
        }
      } else if (current.phase === 'result' && !spectator) {
        hold += dt
        if (hold >= (auto && !original ? 2 : 1.15)) afterResult()
      }
      if (current.phase === 'battle' || current.phase === 'result' || (current.phase === 'ready' && !calm)) {
        elapsed += dt
        redraw = true
      }
    }
    // Keep the last presented image while reading or choosing. Camera,
    // resize and settings changes still invalidate a paused frame.
    if (!document.hidden && (redraw || view.needsRender())) render(dt)
    requestAnimationFrame(frame)
  }
  if (experiment) {
    byId('transport').insertAdjacentHTML('beforeend', '<button class="sub" data-action="finish">결과 보기</button>')
  }
  show(current)
  if (spectator) spectate(game, copy => replace(session(copy, true)))
  render()
  game.inert = false
  loading.hidden = true
  requestAnimationFrame(frame)
}

return boot()
}
