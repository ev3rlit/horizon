import { type PathChoice, chapters, kinds, masks, paths, talismans } from './journey'
import { type Tale } from './tale'
import { icon, type Sign } from './icons'
import { actionName, address } from './reading'
import { type Order } from './tale'

export const id = (s: string) => document.getElementById(s)!
export const button = (s: string) => id(s) as HTMLButtonElement
export const text = (s: string, value: string | number) => {
  const el = id(s)
  if (el.textContent !== String(value)) el.textContent = String(value)
}
export const show = (s: string, on: boolean) => {
  if (id(s).hidden === on) id(s).hidden = !on
}
export function initialize() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-sign]'))
    el.innerHTML = icon(el.dataset.sign as Sign)
  id('bestiary').innerHTML = kinds
    .map((k) => '<p><b>' + masks[k].name + '</b>　' + masks[k].pattern + '</p>')
    .join('')
}
export function collection(g: Tale) {
  const trinkets = g.state.route.map((v) => {
    const gift = talismans[v.charm]
    return (
      '<div class="gift">' + icon(v.charm) + '<p><b>' + gift.name + '</b>　' + gift.text + '</p></div>'
    )
  })
  id('collection').innerHTML =
    '<div class="kicker">두루마리 ' +
    g.state.seed +
    '</div><h2>학의 보따리</h2>' +
    (trinkets.join('') || '<p>그림자를 모두 걷어내면 다음 길에서 부적을 고릅니다.</p>') +
    '<hr/><p>붓끝 피해 ' +
    g.hero.read('Edge') +
    '　사거리 ' +
    g.hero.read('Reach') +
    '칸　접은 횟수 ' +
    g.state.folds +
    '</p>'
}
export function offer(
  g: Tale,
  choose: (i: number) => void,
  highlight: (i: number) => void,
  current: number,
) {
  const s = g.state
  const n = s.route.length
  text('crossing', chapters[n] + ' · 그림자를 걷었다')
  text('next', chapters[n + 1] + ' 가는 길')
  const forecast = s.offers.map((_, i) => g.previewPath(i, s.revision)!)
  const card = (a: PathChoice, i: number) => {
    const charm = talismans[a.charm],
      path = paths[a.path]
    const result = forecast[i]
    const actors = result.figures.map(({ kind }) => masks[kind].short).join(' · ')
    const benefit = path.hp
      ? '숨 ' + g.hero.read('Health') + ' → ' + result.hp
      : '먹 ' + g.hero.read('Ink') + ' → ' + result.ink
    const b = document.createElement('button')
    b.className = 'path ' + a.path
    b.id = a.path
    b.setAttribute('aria-pressed', 'false')
    b.innerHTML =
      '<div class="road">' +
      icon(a.path) +
      '<strong>' +
      path.name +
      '</strong><em>' +
      benefit +
      '</em></div>' +
      '<div class="token">' +
      icon(a.charm) +
      '</div><strong>' +
      charm.name +
      '</strong><p>' +
      charm.text +
      '</p>' +
      '<div class="meet">마주칠 적　' +
      actors +
      '</div>'
    return b
  }
  const pair = s.offers.map(card)
  let selected = -1
  button('choose').disabled = true
  text('choose', '갈 길을 고르세요')
  pair.forEach((el, i) => {
    el.onclick = () => {
      selected = i
      highlight(i)
      pair.forEach((b, j) => b.setAttribute('aria-pressed', String(j === i)))
      button('choose').disabled = false
      const next = forecast[i]
      text('choose', paths[s.offers[i].path].name + '로 떠나기　·　숨 ' + next.hp + '　먹 ' + next.ink)
    }
  })
  id('paths').replaceChildren(...pair)
  if (current >= 0) pair[current]?.click()
  button('choose').onclick = () => {
    if (selected >= 0) choose(selected)
  }
}
export function epilogue(g: Tale) {
  const s = g.state,
    win = s.phase === 'won'
  text('ending-label', win ? '마지막 장 · 보름' : chapters[s.route.length] + ' · 그믐')
  text('result', win ? '달을 놓아주다' : '접힌 날개')
  text(
    'poem',
    win
      ? '사슴의 뿔 사이로 보름달이 떠올랐습니다. 다섯 고개가 펴지자, 고향의 강에서 학들이 마중을 나왔습니다.'
      : s.cause === '달그늘'
        ? '달그늘에 마지막 숨을 잃었습니다. 일곱 수가 지나기 전에 붓끝으로 남은 적을 베어 보세요.'
        : s.cause +
          '의 일격에 날개가 꺾였습니다. ' +
          (!s.route.length
            ? '붉은 원은 접히지 않습니다. 좌우로 접어 까마귀를 그 자리에 올려 보세요.'
            : '두 공격이 겹치는 자리로 그림자를 옮기면 한 수를 아낄 수 있습니다.'),
  )
  text(
    'record',
    '여정 ' +
      s.seed +
      '　·　' +
      s.moves +
      '수　·　접기 ' +
      s.folds +
      '회　·　' +
      s.kills +
      '처치' +
      (win ? '　·　숨 ' + g.hero.read('Health') : ''),
  )
}
export function cellLabel(move: Order, t: Tale) {
  if (!('cell' in move)) return actionName[move.action]
  const enemy = t.state.foes.find((f) => f.at === move.cell)
  const pos = address(move.cell)
  return (
    pos +
    ' · ' +
    (enemy
      ? masks[enemy.kind].name + ' 붓끝 공격'
      : t.state.wells.includes(move.cell)
        ? '샘으로 걷기'
        : '걷기')
  )
}
