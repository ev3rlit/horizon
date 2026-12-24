import type { FlowEntry } from 'everlight-engine/ui'
import { waterway, buildings, emplacements, lensRange, type TowerKind } from './content'
import { preview, type Harbor, type Order } from './game'
import type { Glyph } from './glyphs'
import type { Focus } from './sea'
import type { Target } from './voyage'

export type Pick = TowerKind | 'upgrade' | 'priority' | 'sell'
type Option = { pick: Pick; label: string; selected: boolean; glyph?: Glyph; price?: number }
export type OrderSheet = {
  title: string
  detail: string
  options: Option[]
  confirm: string
  reason?: string
}
function draft(h: Harbor, target: Target): Order {
  if ('lane' in target) return { op: 'ring', lane: target.lane }
  const t = h.towerAt(target.spot)
  return t
    ? { op: 'upgrade', spot: target.spot, id: t.id }
    : { op: 'build', spot: target.spot, kind: 'bolt' }
}
function describe(h: Harbor, { order: o, preview: quote }: Focus): OrderSheet {
  const cost = quote.price
  let title = '',
    detail = '',
    confirm = '',
    options: Option[] = []
  if (o.op === 'ring') {
    title = waterway[o.lane] + ' · 종소리 ' + cost + '개'
    const ships = h.state.fleet.filter((b) => b.lane === o.lane)
    const boss = ships.some((b) => b.hull === 'whale')
    detail =
      quote.reason ||
      (boss ? '고래 정지 · 갑주 4초 해제' : '선박 ' + ships.length + '척 역류') +
        ' · 3초 뒤 양쪽 항로에 ' +
        quote.threats +
        '척' +
        (quote.prevented ? ' · 불빛 ' + quote.prevented + '칸 보전' : '')
    confirm = '종 울리기'
  } else if (o.op === 'build') {
    const k = o.kind
    title =
      emplacements[k].name +
      ' · ' +
      (k === 'lens' ? '위력 +' : '위력 ') +
      quote.power +
      ' · 사거리 ' +
      quote.range
    detail =
      emplacements[k].text +
      (k === 'lens' ? ' 사거리 +' + lensRange[0] + ' · 지원 ' + quote.targets.length + '곳' : '')
    options = buildings.map((b) => ({
      pick: b,
      label: emplacements[b].name,
      glyph: b,
      price: h.quote({ op: 'build', kind: b, spot: o.spot }).price,
      selected: b === k,
    }))
    confirm = '건설 · ' + cost
  } else {
    const tower = h.towerAt(o.spot)!,
      gun = emplacements[tower.kind],
      source = h.actor(tower.id)
    const mode = tower.priority === 'near' ? '선두' : '강한 적'
    const lens = tower.kind === 'lens'
    const support = lens
      ? '지원 ' + h.state.towers.filter((t) => h.projections(t).includes(tower)).length + '곳'
      : mode + ' 우선'
    title = gun.name + (tower.tier ? ' Ⅱ' : ' Ⅰ') + ' · ' + support
    const delta = (input: number, target: number) =>
      input === target ? String(input) : input + ' → ' + target
    detail =
      o.op === 'sell'
        ? '투자한 은화의 65%를 돌려받습니다.'
        : o.op === 'priority'
          ? (mode === '선두' ? '체력이 높은 적부터' : '등대에 가까운 적부터') + ' 조준합니다.'
          : '위력 ' +
            delta(source.read('Power'), quote.power) +
            ' · 사거리 ' +
            delta(source.read('Reach'), quote.range) +
            (lens ? '' : ' · 명중 피해 ' + tower.tally)
    options = (['upgrade', ...(lens ? [] : ['priority' as const]), 'sell'] as const).map((v) => ({
      pick: v,
      label: v === 'upgrade' ? '강화' : v === 'sell' ? '판매' : '조준',
      selected: o.op === v,
    }))
    confirm =
      o.op === 'upgrade'
        ? tower.tier
          ? '최고 단계'
          : '강화 · ' + cost
        : o.op === 'sell'
          ? '판매 · +' + -cost
          : '조준 변경'
  }

  return { title, detail, options, confirm, reason: quote.reason }
}

/** The order being drafted in one open window. A new instance starts over.
 * The game quotes and previews, this only chooses what to ask and say. */
export function orderDesk(h: Harbor) {
  let key = 0
  let page: { focus: Focus; sheet: OrderSheet }
  function write(order: Order) {
    const focus = { order, preview: preview(h, order) }
    page = { focus, sheet: describe(h, focus) }
  }
  function at(entry: FlowEntry) {
    if (key !== entry.key) {
      write(draft(h, entry.params as Target))
      key = entry.key
    }
    return page
  }
  return {
    at,
    pick(entry: FlowEntry, pick: Pick) {
      const { order } = at(entry).focus
      if (order.op === 'ring') return
      if (order.op === 'build') {
        const kind = buildings.find((b) => b === pick)
        if (kind) write({ ...order, kind })
      } else if (pick === 'upgrade' || pick === 'priority' || pick === 'sell')
        write({ ...order, op: pick })
    },
  }
}
export type OrderDesk = ReturnType<typeof orderDesk>
