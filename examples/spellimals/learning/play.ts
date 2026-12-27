import { cards, requiresTarget, type Decision, type PickCard } from '../cards'
import { verdict } from '../journey'
import { hz } from '../gas'
import { rewards, title } from '../hud'
import { restore, session, type Session } from '../session'
import { suggest, type Answer } from './browser'
import { compare, describe, type Fork } from './compare'
import { draft, select } from './draft'
import { observe, reward, space } from './task'
import './play.css'

const key = 'spellimals.learning.v1'
type Preview = { card: string; action?: number; source: 'human' | 'automatic' | 'policy' }
type Vote = Preview & { action: number }
type Step = Vote & {
  hand: string[]
  choice: Decision
  reasons: string[]
  mask: boolean[]
  prior: ReturnType<typeof verdict>
  recommendation?: Answer
}
type Trail = {
  run: string
  steps: Step[]
  preview?: Preview
}
const empty = (): Trail => ({ run: crypto.randomUUID(), steps: [] })

function ended(current: Session) {
  return current.journey.round === 5
}
function facing(current: Session) {
  const {
    journey: { round },
    fight,
  } = current
  return round === 1 ? '준비 전투 · 채점 전' : '직전 선택의 보상 ' + reward(round, fight.outcome!) + '점'
}

function comparison(fork: Fork, sample: boolean) {
  if (!fork) return '<p>차이 없음 · 네 번의 첫 선택이 모두 같았습니다.</p>'
  const detail = (path: typeof fork.auto, label: string) => {
    const format = (i: number) => {
      const r = path.outcomes.at(i)!
      return `${r.round}라운드 · ${title[r.outcome]} · ${r.frame}틱 · ${r.reward}점`
    }
    return `<section><small>${label}</small><b>${path.choice}</b><span>다음 전투　${format(0)}</span><span>최종 전투　${format(-1)}</span></section>`
  }
  return `<h3>${sample ? '연습 경기 47341' : '처음 달라진 선택'} · ${fork.round}번째</h3>
  <p>${fork.hand.join(' / ')} 중 첫 선택만 바꿨습니다. 이후에는 양쪽 모두 자기 손패에서 자동 선택했습니다.</p>
  <div class="branches">${detail(fork.auto, '기존 자동')}${detail(fork.alternative, sample ? '직접 변경' : '모델 추천')}</div>`
}

// The demo owns the live session. Draft edits, policy I/O and counterfactuals
// never call choose/target/advance on it. Only submit() may publish a replacement.
export function play(
  root: HTMLElement,
  active: () => Session,
  replace: (next: Session) => void,
  notify: (s: string) => void,
) {
  let trail = empty()
  let revision = 0
  let pending: AbortController | undefined
  let answer: Answer | undefined
  let error = ''
  let submitting = false
  let fork: { result: Fork; sample: boolean; policy?: Answer } | undefined

  function load() {
    const data = localStorage.getItem(key)
    if (!data) return restore(null)
    const saved = JSON.parse(data)
    const current = restore(saved.session)
    try {
      const { run, steps, preview } = saved.trail
      if (
        !Array.isArray(steps) ||
        steps.length !== current.journey.log.turns.length ||
        steps.length > 4 ||
        typeof run !== 'string' ||
        current.rerolls ||
        current.picks.length
      )
        throw Error('Invalid experiment')
      trail = { run, steps }
      // The policy cache expires on reload. Keep only the user's tentative edit.
      if (preview && current.phase === 'draft' && !ended(current)) {
        const menu = draft(current.journey)
        if (
          menu.hand.some((c) => c.id === preview.card) &&
          (preview.action === undefined ||
            (Number.isInteger(preview.action) &&
              menu.choices[preview.action]?.picks[0].card === preview.card))
        )
          trail.preview = { card: preview.card, action: preview.action, source: 'human' }
      }
      return current
    } catch (e) {
      current.fight.dispose()
      trail = empty()
      throw e
    }
  }
  function save() {
    try {
      localStorage.setItem(key, JSON.stringify({ session: active().save(), trail }))
      return true
    } catch {
      notify('저장 공간을 확인하세요. 다음 저장은 현재 상태에서 다시 시도합니다.')
      return false
    }
  }
  function invalidate() {
    revision++
    pending?.abort()
    pending = undefined
    error = ''
    answer = undefined
    fork = undefined
  }
  function reset() {
    invalidate()
    trail = empty()
  }
  function edit(preview?: Preview) {
    // Keep a successful suggestion as a reference, never as an implicit target.
    const reference = answer
    invalidate()
    if (preview) answer = reference
    trail.preview = preview
    save()
    draw()
  }
  function card(id: string) {
    const { journey } = active()
    const menu = draft(journey)
    if (!menu.hand.some((c) => c.id === id)) return
    if (id === trail.preview?.card) return edit()
    const action = menu.choices.findIndex(
      (c) => c?.picks[0].card === id && c.picks[0].target === undefined,
    )
    edit({ card: id, source: 'human', action: action < 0 ? undefined : action })
  }
  function target(id: number) {
    const selected = trail.preview?.card
    if (!selected) return
    const menu = draft(active().journey)
    const action = menu.choices.findIndex(
      (c) => c?.picks[0].card === selected && c.picks[0].target === id,
    )
    if (action >= 0) edit({ card: selected, action, source: 'human' })
  }

  async function lookup(kind: 'suggest' | 'compare' | 'practice') {
    const current = active()
    invalidate()
    const request = new AbortController()
    pending = request
    const version = revision
    const seed = current.journey.log.seed
    const valid = () =>
      active() === current &&
      current.phase === 'draft' &&
      revision === version &&
      !request.signal.aborted
    draw()
    try {
      if (kind === 'suggest') {
        const result = await suggest(current.journey, current.fight.result(), request.signal)
        if (valid()) answer = result
      } else {
        const sample = kind === 'practice'
        let policy: Answer | undefined
        const result = await compare(sample ? 47341 : seed, async (game, report) => {
          request.signal.throwIfAborted()
          if (sample) return 0
          policy = await suggest(game, report, request.signal, policy)
          return policy.action
        })
        if (valid()) fork = { result, sample, policy }
      }
    } catch (e) {
      if (valid()) error = '추천을 받지 못했습니다. 직접 고르거나 다시 요청하세요.'
    } finally {
      if (valid()) {
        pending = undefined
        draw()
      }
    }
  }

  function submit() {
    const current = active()
    const preview = trail.preview
    if (submitting || current.phase !== 'draft' || ended(current) || preview?.action === undefined)
      return
    const vote: Vote = { ...preview, action: preview.action }
    submitting = true
    try {
      const menu = draft(current.journey)
      const choice = select(menu, vote.action)
      if (choice.picks[0].card !== vote.card) throw Error('Stale card')
      const step = {
        ...vote,
        edited: answer != null && vote.action !== answer.action,
        hand: menu.hand.map((c) => c.id),
        choice,
        automatic: menu.auto,
        recommendation: answer,
        prior: verdict(current.fight.result()),
        reasons: menu.reasons,
        mask: menu.mask,
        observation: observe(current.journey, current.fight.result(), menu),
      }
      const next = session(current.advance(choice), true)
      invalidate()
      trail.steps.push(step)
      trail.preview = undefined
      replace(next)
    } catch {
      error = '적용하지 못했습니다. 카드와 대상을 다시 확인하세요.'
      if (active() === current) draw()
    } finally {
      submitting = false
    }
  }
  function download() {
    const current = active()
    const {
      journey: { log, party },
      fight,
    } = current
    const final = verdict(fight.result())
    const inputs = trail.steps.map(({ hand, mask, reasons, action, choice }) => ({
      hand,
      mask,
      reasons,
      action,
      choice,
    }))
    let ticks = 0
    const steps = trail.steps.map((step, index) => {
      const after = trail.steps[index + 1]?.prior ?? final
      ticks += after.frame
      return {
        ...step,
        after,
        ticks: after.frame,
        reward: reward(index + 2, after.outcome),
        atUs: Math.round((ticks * 1e6) / hz),
      }
    })
    const blob = new Blob(
      [
        JSON.stringify({
          task: space.task,
          seed: log.seed,
          log,
          party,
          verdict: final,
          ...trail,
          controller: 'player',
          inputs,
          actions: steps.map((s) => s.action),
          steps,
          fork,
        }),
      ],
      { type: 'application/json' },
    )
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = 'spellimals-play-' + log.seed + '-r' + fight.round + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  function draw() {
    const current = active()
    const { journey: game, fight } = current
    const result = ended(current)
    const top = root.scrollTop
    const left = root.querySelector('.candidates')?.scrollLeft ?? 0
    const scroll = root.querySelector('.deck')?.scrollLeft ?? 0
    const focused = document.activeElement
    const focus = focused instanceof HTMLElement && root.contains(focused) ? focused : null
    root.classList.add('experiment')
    if (result) {
      root.innerHTML = `<div class="rewardBody"><div class="rewardTop"><h2>첫 우두머리 · ${title[fight.outcome!]}</h2><button class="sub" data-action="settings">새 여정</button></div>
        <p>${game.log.seed} · 4회 선택 완료 · ${facing(current)} · ${fight.frame}틱</p>
        <button class="primary" data-study="download">경기 기록 저장</button></div>`
    } else {
      const menu = draft(game)
      const preview = trail.preview
      const choice = preview?.action === undefined ? null : menu.choices[preview.action]
      const chosen = preview && cards.get(preview.card)
      const picks: PickCard[] = preview ? [choice?.picks[0] ?? { card: preview.card }] : []
      const targeting = chosen && requiresTarget(chosen) ? chosen.id : undefined
      root.innerHTML = rewards(fight, menu.hand, picks, targeting, 0)
      root.querySelector('[data-action=reroll]')?.remove()
      root.querySelector('.headline')!.innerHTML =
        `<h2>첫 카드 선택　${game.round} / 4</h2><small>${facing(current)}</small>`
      root.querySelector('.prompt')!.textContent = choice
        ? '첫 카드 뒤의 카드는 자동으로 채웁니다. 적용 전까지 바꿀 수 있어요.'
        : targeting
          ? '강화할 동물을 선택하세요.'
          : '성장 카드를 고르거나 아래 선택을 미리 보세요.'
      const blocked: string[] = []
      for (const button of root.querySelectorAll<HTMLButtonElement>('[data-card]')) {
        const index = menu.hand.findIndex((c) => c.id === button.dataset.card)
        if (!menu.mask.slice(index * 7, index * 7 + 7).some(Boolean)) {
          button.disabled = true
          blocked.push(menu.hand[index].title + ' · 적용할 수 있는 조합 없음')
        }
      }
      if (targeting) {
        const index = menu.hand.findIndex((c) => c.id === targeting)
        for (const button of root.querySelectorAll<HTMLButtonElement>('[data-target]')) {
          const id = Number(button.dataset.target)
          const reason = menu.reasons[index * 7 + id + 1]
          button.disabled = !!reason
          button.setAttribute('aria-pressed', String(picks[0]?.target === id))
          if (reason) {
            button.title = reason
            blocked.push(game.party.dawn.units[id].name + ' · ' + reason)
          }
        }
      }
      const label = (a: number) => describe(game, select(menu, a))
      const model = answer ? label(answer.action) : pending ? '조회 중…' : '추천 받기'
      root.querySelector('.apply')!.insertAdjacentHTML(
        'beforebegin',
        `
        <div class="trial"><div><small>내 선택</small><b>${choice ? describe(game, choice) : chosen ? chosen.title + ' · 대상 선택' : '아직 선택하지 않음'}</b></div>
         <button data-study="auto"><small>기존 자동　미리 보기</small><b>${label(menu.auto)}</b></button>
         <button data-study="model"><small>모델　${answer ? '미리 보기' : ''}</small><b>${model}</b></button>
        </div><div role="status" class="trialStatus">${blocked.join(' / ')}</div>`,
      )
      root.querySelector<HTMLButtonElement>('#apply')!.disabled = !choice
      root
        .querySelector('.apply')!
        .insertAdjacentHTML('afterbegin', '<button data-study="cancel" class="sub">선택 취소</button>')
      root.querySelector('.deck')!.scrollLeft = scroll
      root.querySelector('.candidates')!.scrollLeft = left
    }
    root.querySelector('.rewardBody')!.insertAdjacentHTML(
      'beforeend',
      `<div class="studyActions">
      ${!result ? '<button data-study="suggest">다시 요청</button>' : ''}
      <button data-study="compare">자동과 모델의 첫 차이</button>
      <button data-study="practice">47341 첫 선택 바꾸기</button>
      ${!result ? '<button data-study="download">기록 저장</button>' : ''}
    </div><p role="status" class="studyProgress">${error || (pending ? '확인 중…' : '')}</p>
    ${fork ? '<div class="fork">' + comparison(fork.result, fork.sample) + '</div>' : ''}`,
    )
    root.scrollTop = top
    if (fork) root.querySelector('.fork')!.scrollIntoView({ block: 'nearest' })
    if (focus)
      for (const attr of ['data-card', 'data-target', 'data-study']) {
        const id = focus.getAttribute(attr)
        if (id)
          root
            .querySelector<HTMLElement>('[' + attr + '="' + CSS.escape(id) + '"]')
            ?.focus({ preventScroll: true })
      }
  }
  root.addEventListener('click', (event) => {
    const control = (event.target as HTMLElement).closest<HTMLElement>('[data-study]')?.dataset.study
    const current = active()
    if (!control || current.phase !== 'draft') return
    if (control === 'cancel') edit()
    if (control === 'download') download()
    if (control === 'auto' || control === 'model') {
      const menu = draft(current.journey)
      const action = control === 'auto' ? menu.auto : answer?.action
      if (action === undefined) void lookup('suggest')
      else
        edit({
          card: select(menu, action).picks[0].card,
          source: control === 'auto' ? 'automatic' : 'policy',
          action,
        })
    }
    if (control === 'compare' || control === 'practice' || control === 'suggest') void lookup(control)
  })
  addEventListener('offline', () => {
    invalidate()
    if (active().phase === 'draft') {
      error = '연결이 끊겼습니다. 직접 선택할 수 있습니다.'
      draw()
    }
  })
  addEventListener('pagehide', invalidate)
  return { load, save, reset, invalidate, draw, card, target, submit }
}
