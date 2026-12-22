import { waterway } from './chart'
import { buildings, emplacements, lensRange } from './fleets'
import { preview } from './forecast'
import { icon } from './glyphs'
import type { Harbor, Order } from './harbor'
import type { Focus } from './sea'

const text = (headline: string, tip: string) =>
  '<div class="detail"><strong>' + headline + '</strong><p>' + tip + '</p></div>'
export function setupOrders(h: Harbor, box: HTMLElement, done: (message?: string) => void) {
  let focus: Focus | undefined
  function open(o: Order) {
    const quote = preview(h, o),
      cost = quote.price
    focus = { order: o, preview: quote }
    let title = '',
      detail = '',
      confirm = '',
      options = ''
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
      options = buildings
        .map(
          (b) =>
            '<button data-pick="' +
            b +
            '" aria-pressed="' +
            (b === k) +
            '">' +
            icon(b) +
            '<span>' +
            emplacements[b].name +
            '</span><small>' +
            h.quote({ op: 'build', kind: b, spot: o.spot }).price +
            '</small></button>',
        )
        .join('')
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
      options = ['upgrade', ...(lens ? [] : ['priority']), 'sell']
        .map(
          (v) =>
            '<button data-pick="' +
            v +
            '" aria-pressed="' +
            (o.op === v) +
            '">' +
            (v === 'upgrade' ? '강화' : v === 'sell' ? '판매' : '조준') +
            '</button>',
        )
        .join('')
      confirm =
        o.op === 'upgrade'
          ? tower.tier
            ? '최고 단계'
            : '강화 · ' + cost
          : o.op === 'sell'
            ? '판매 · +' + -cost
            : '조준 변경'
    }
    box.innerHTML =
      (options ? '<div class="pair">' + options + '</div>' : '') +
      text(title, detail) +
      '<div class="pair"><button id="cancel" aria-label="취소">' +
      icon('close') +
      '</button><button id="confirm" class="gold" ' +
      (quote.reason ? 'disabled' : '') +
      '>' +
      (quote.reason || confirm) +
      '</button></div>'
    box.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((el) => {
      el.onclick = () => {
        const preserveFocus = el.matches(':focus-visible')
        const k = el.dataset.pick!
        if (o.op === 'build') {
          const kind = buildings.find((b) => b === k)!
          open({ ...o, kind })
        } else if (o.op !== 'ring' && (k === 'upgrade' || k === 'sell' || k === 'priority'))
          open({ ...o, op: k })
        if (preserveFocus)
          box.querySelector<HTMLButtonElement>('[data-pick="' + k + '"]')?.focus({ preventScroll: true })
      }
    })
    box.querySelector<HTMLButtonElement>('#cancel')!.onclick = () => done()
    box.querySelector<HTMLButtonElement>('#confirm')!.onclick = () => {
      if (focus?.order !== o || quote.reason) return
      const accepted = h.order(o)
      done(
        !accepted
          ? '전장이 바뀌어 명령을 취소했습니다'
          : o.op === 'ring'
            ? waterway[o.lane] + ' · 역류'
            : o.op === 'priority'
              ? '조준 순서를 바꿨습니다'
              : undefined,
      )
    }
  }
  return {
    open,
    get focus() {
      return focus
    },
    clear() {
      focus = undefined
      box.replaceChildren()
    },
  }
}
