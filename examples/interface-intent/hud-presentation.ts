import type { UINode } from '../../packages/engine/src/ui/index.js'
import type { HudSettings } from './hud-alerts.js'

// Only the public fields rendered by this example. No game state, receipts or rule callbacks.
export type Listing = {
  id: string
  target: string
  refs: string[]
  canSubmit: boolean
  canResolve: boolean
}
export type Observation = {
  id: string
  run: string
  generation: number
  subject: string
  commit: number
  timeUs: number
  basis: string
  values: Record<string, number>
  units: Record<string, string>
  condition: boolean | null
  actions: Record<
    string,
    { effect: string; input: { min: number; max: number; unit: string }; readiness: string }
  >
}
export type Outcome = {
  id: string
  ref: string
  recordRevision: number
  status: string
  action?: string
  commit?: number
  delivery?: string
  code?: string
  requests?: number
  evaluation?: { verdict: string }
  cost?: { spent: number | null; reserved: number; unit: string }
}

export type HudModel = {
  view?: Observation
  record?: Outcome
  history?: { gap: boolean; count: number }
  warning?: { id: string; text: string; announce: boolean }
  waiting?: boolean
}
const translation: Record<string, [string, string]> = {
  potion: ['물약', 'Potion'],
  spell: ['마법', 'Spell'],
  buy: ['구매', 'Buy'],
  hp: ['체력', 'HP'],
  mana: ['마나', 'Mana'],
  potions: ['물약', 'Potions'],
  stock: ['재고', 'Stock'],
  items: ['보유', 'Owned'],
  cash: ['잔액', 'Balance'],
  bottle: ['병', ' bottle'],
  cast: ['회', ' cast'],
  point: ['', ''],
  coin: ['코인', ' coins'],
  item: ['개', ' items'],
  met: ['달성', 'Met'],
  missed: ['미달', 'Missed'],
  pending: ['대기', 'Pending'],
  unknown: ['미확인', 'Unknown'],
  applied: ['완료', 'Complete'],
  rejected: ['거절', 'Rejected'],
  cancelled: ['취소', 'Cancelled'],
  accepted: ['접수', 'Accepted'],
}
const effects = new Map([
  ['물약 1병 소비, 체력 30포인트 회복', 'Consume one potion to recover 30 HP'],
  ['마나 1포인트 소비, 체력 40포인트 회복', 'Spend one mana to recover 40 HP'],
  ['코인을 지불하고 지정한 수량만큼 물품 구매', 'Pay coins for the selected quantity'],
])

/** Project only authorized observations into Screen nodes. Keep the owner's verdict independent of rounding. */
export function hudNodes(
  model: HudModel,
  catalog: readonly Listing[],
  settings: HudSettings,
  quantity: Map<string, number>,
) {
  const { view, record, history, warning } = model
  const en = settings.language === 'en'
  const word = (id: string) => translation[id]?.[en ? 1 : 0] ?? id
  const nodes: UINode[] = []
  function line(value: string) {
    nodes.push({ kind: 'text', value })
  }
  function button(id: string, label: string, disabled = false) {
    nodes.push({
      kind: 'button',
      id,
      label,
      disabled,
      children: [{ kind: 'text', value: label, align: 'center' }],
    })
  }
  const action = (id: string) => catalog.find((entry) => entry.id === id)
  if (model.waiting) line(en ? 'Checking…' : '확인 중')
  if (!view && !record && !model.waiting) {
    catalog.forEach((item, i) => {
      if (!item.canResolve) button('target' + i, item.target)
      item.refs.forEach((ref, j) =>
        button('ref' + i + '_' + j, (item.target + ' · ' + ref).slice(0, 120)),
      )
    })
  }
  if (view) {
    const { values, units, actions, condition } = view
    const health = Object.hasOwn(values, 'hp') && values.maxHp > 0
    if (health) {
      const ratio = values.hp / values.maxHp
      line(`${Math.round(100 * ratio)}% · ${values.hp} / ${values.maxHp}`)
      nodes.push({ kind: 'progress', id: 'health', label: word('hp'), value: ratio })
    }
    if (condition !== null) line((en ? 'Condition ' : '조건 ') + word(condition ? 'met' : 'missed'))
    const fields = Object.entries(values)
      .filter(([k]) => !health || (k !== 'hp' && k !== 'maxHp'))
      .map(([k, n]) => `${word(k)} ${n}${word(units[k])}`)
    if (fields.length) line(fields.join(' · '))
    for (const [id, desc] of Object.entries(actions)) {
      const { min, max, unit } = desc.input
      const n = quantity.get(id) ?? min
      const range = min === max ? '' : ` (${min}~${max})`
      const label = `${word(id)} ${n}${word(unit)}${range}`
      line(en ? (effects.get(desc.effect) ?? desc.effect) : desc.effect)
      const disabled = !action(view.id)?.canSubmit || desc.readiness === 'blocked'
      button(id, label, disabled)
      if (min !== max && !disabled) button('amount-' + id, en ? 'Change quantity' : '수량 바꾸기')
    }
  }
  if (record) {
    const purchase = record.action === 'buy'
    const title =
      record.status === 'pending' && purchase
        ? en
          ? 'Order result pending'
          : '주문 결과 대기'
        : [record.action ? word(record.action) : '', word(record.status)].join(' ').trim()
    line(title)
    if (record.code === 'supply.insufficient') line(en ? 'Insufficient resources' : '자원 부족')
    if (record.delivery === 'failed') line(en ? 'Notification failed' : '알림 전달 실패')
    if (record.cost) {
      const { reserved, spent, unit } = record.cost
      const amount =
        spent === null
          ? `${reserved}${word(unit)} ${en ? 'reserved' : '예약'}`
          : `${spent}${word(unit)} ${en ? 'spent' : '사용'}`
      line(`${record.requests}${word('cast')} · ${amount}`)
    }
    if (record.evaluation) line((en ? 'Goal ' : '목표 ') + word(record.evaluation.verdict))
    if (view && record.commit !== undefined && view.commit !== record.commit) {
      line(
        en
          ? `Result #${record.commit} · Current #${view.commit}`
          : `결과 #${record.commit} · 현재 #${view.commit}`,
      )
    }
    if (!model.waiting && action(record.id)?.canResolve)
      button('resolve', en ? 'Check receipt' : '원래 주문 확인')
    button('refresh', en ? 'Refresh result' : '결과 새로고침')
  }
  if (history) {
    line(en ? `Alerts · ${history.count}` : `경고 ${history.count}건`)
    if (history.gap) line(en ? 'Incomplete history' : '이력 일부 누락')
  }
  if (warning)
    nodes.push({
      kind: 'text',
      id: warning.id,
      value: warning.text,
      tone: 'warning',
      ...(warning.announce ? { announce: 'assertive' as const } : {}),
    })
  if ((view || record) && (catalog.length > 1 || catalog.some((item) => item.refs.length)))
    button('catalog', en ? 'Targets and requests' : '대상과 요청 목록')
  return nodes
}
