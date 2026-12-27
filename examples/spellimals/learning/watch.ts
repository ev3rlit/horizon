import { cards } from '../cards'
import { title } from '../hud'
import { resume, type Journey } from '../journey'
import type { JourneyEvent } from './task'

type Row = {
  sequence: number
  slot: string
  token: { generation: number }
  threadId: number
  event: Pick<JourneyEvent, 'seed' | 'log' | 'round' | 'verdict' | 'choice'>
}

// A slow spectator drops frames, never actions. No environment call, token or ack.
export function spectate(root: HTMLElement, render: (copy: Journey) => void) {
  const bar = document.createElement('aside')
  bar.id = 'trainingWatch'
  bar.innerHTML = '<p aria-live="polite">훈련 경기 대기 중</p><div></div>'
  root.append(bar)
  root.classList.add('watching')
  const message = bar.querySelector('p')!
  const list = bar.querySelector('div')!
  let slot = 'A'
  let drawn = -1
  let latest = 0
  let rows: Row[] = []
  let alive = true
  function refresh() {
    list.replaceChildren(
      ...rows.map((row) => {
        const button = document.createElement('button')
        const { seed, round, verdict, choice } = row.event
        const selected = choice?.picks
          .map((p) => cards.get(p.card)!.title + (p.target !== undefined ? ' #' + (p.target + 1) : ''))
          .join(' → ')
        button.textContent = `${row.slot} · 시드 ${seed} · ${row.token.generation}세대\n${round}라운드 ${title[verdict.outcome]} · ${selected ?? '준비 전투'}`
        button.dataset.slot = row.slot
        button.setAttribute('aria-pressed', String(slot === row.slot))
        button.onclick = () => {
          slot = row.slot
          drawn = -1
          refresh()
        }
        return button
      }),
    )
    const row = rows.find((r) => r.slot === slot)
    if (!row || row.sequence === drawn) return
    render(resume(row.event.log))
    drawn = row.sequence
    bar.dataset.sequence = String(drawn)
    bar.dataset.selected = slot
  }
  async function update() {
    try {
      const res = await fetch('/learning/snapshot', {
        cache: 'no-store',
        signal: AbortSignal.timeout(2000),
      })
      if (!res.ok) throw Error('No snapshot')
      const data = await res.json()
      if (!alive) return
      if (data.sequence !== latest) {
        rows = data.rows.sort((a: Row, b: Row) => a.slot.localeCompare(b.slot))
        refresh()
        latest = data.sequence
      }
      message.textContent = latest ? '훈련 관전 · 최근 경기 재생 · 기록 ' + latest : '훈련 경기 대기 중'
    } catch {
      message.textContent = '관전 연결 대기 중 · 잠시 후 다시 연결합니다.'
    }
    if (alive) setTimeout(update, 100)
  }
  addEventListener(
    'pagehide',
    () => {
      alive = false
    },
    { once: true },
  )
  void update()
}
