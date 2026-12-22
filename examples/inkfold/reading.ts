import { masks, type Mask } from './journey'
import { type Beat, type Order, type Painting, type Tale, type Turn, fogTurn } from './tale'
import { column, row } from './grid'
import { icon, type Sign } from './icons'
export const address = (p: number) => row(p) + 1 + '행 ' + (column(p) + 1) + '열'
export const actionName: Record<Order['action'], string> = {
  across: '좌우 접기',
  down: '상하 접기',
  rest: '먹 갈기',
  step: '걷기',
  cut: '붓끝',
}
export const warning = (key: Mask) =>
  ({ crow: '한 칸', fox: '한 줄', carapace: '십자', hart: '거울뿔' })[key]
// Before selecting a move each red number is the risk to the crane.
// A preview sums resolved hits. During playback only the current beat lands.
export function damages(beats: readonly Beat[]) {
  const result = new Map<number, number>()
  for (const beat of beats)
    for (const hit of beat.hits) result.set(hit.at, (result.get(hit.at) ?? 0) + hit.damage)
  return result
}
const name = (sheet: Painting, id: number) => {
  const target = sheet.figures.find((f) => f.id === id)
  return target ? masks[target.kind].short : '학'
}
const line = (what: string, how: string, special = false) =>
  '<div class="row' + (special ? ' done' : '') + '"><b>' + what + '</b><span>' + how + '</span></div>'
const circled = ['①', '②', '③', '④']
export function queue(sheet: Painting) {
  return sheet.figures
    .map((f, i) => {
      const mark = sheet.marks.find((m) => m.from === f.id)
      return line(
        circled[i] + ' ' + masks[f.kind].short + ' <small>숨 ' + f.hp + '</small>',
        (f.thorn ? '가시 · ' : f.wet ? '젖음 · ' : '') + warning(f.kind) + ' −' + mark?.danger,
      )
    })
    .join('')
}
export function advise(t: Tale) {
  const s = t.state
  if (s.turn >= fogTurn - 1) return '일곱 수부터 달그늘이 숨을 1씩 거둡니다. 적을 남기지 마세요.'
  if (!s.route.length && s.turn === 1)
    return '좌우로 접어 까마귀를 붉은 자리에 올려 보세요. 공격 자국은 그대로 남습니다.'
  if (!t.hero.read('Ink')) return '먹이 말랐습니다. 초록 잎으로 걷거나 먹을 갈아 다시 채우세요.'
  if (!s.route.length) return '적의 깃을 되돌리거나 붓끝 문양이 있는 적을 직접 누르세요.'
  if (s.route.length === 4)
    return '사슴은 접은 반대편도 노립니다. 뿔이 닿는 곳에 다른 그림자를 남겨 보세요.'
  if (t.options().some((o) => o.action === 'cut'))
    return '붓끝 문양을 눌러 적을 베거나, 초록 잎을 눌러 피하세요. 걷기에는 먹이 1 찹니다.'
  return '초록 잎으로 걸으면 먹이 1 찹니다. 물방울은 숨과 먹을 채우는 샘입니다.'
}
export function beatName(b: Beat, turn: Turn) {
  if (b.kind === 'strike' || b.kind === 'skip') return name(turn.before, b.who)
  if (b.kind === 'fold') return actionName[b.axis]
  return {
    echo: '산울림',
    step: '걷기',
    cut: '붓끝',
    rest: '먹 갈기',
    well: '샘물',
    fog: '달그늘',
    thorn: '잔먹 가시',
  }[b.kind]
}
export function report(b: Beat, t: Turn) {
  if (b.kind === 'skip') return '퇴장 · 공격 취소'
  if (b.kind === 'well') return '샘을 마셨다'
  if (b.kind === 'rest') return '타격마다 1 방어'
  if (b.kind === 'step') return address(b.sheet.at)
  if (b.kind === 'fold') return '학과 그림자 이동'
  if (!b.hits.length) return '빗나감'
  return b.hits
    .map((h) => {
      const who = b.kind === 'strike' && b.who === h.id ? '자신' : name(t.before, h.id)
      return who + (h.damage ? ' −' + h.damage : ' 막음') + (h.fallen ? ' ×' : '')
    })
    .join(' · ')
}
export function timeline(t: Turn, cursor = -1) {
  return t.beats
    .map((b, i) => {
      if (!i && b.kind !== 'cut') return ''
      const info = report(b, t)
      return line(beatName(b, t), info, i === cursor)
    })
    .join('')
}
export function summary(turn: Turn) {
  const a = turn.before,
    b = turn.end
  return (
    '숨 ' +
    a.hp +
    ' → ' +
    b.hp +
    '　먹 ' +
    a.ink +
    ' → ' +
    b.ink +
    (!b.hp
      ? '　학 쓰러짐'
      : !b.figures.length
        ? '　길 열림'
        : a.figures.length > b.figures.length
          ? '　적 ' + (a.figures.length - b.figures.length) + ' 퇴장'
          : '')
  )
}
export function label(move: Order, t: Tale) {
  const sign = move.action as Sign
  const target = 'cell' in move && t.state.foes.find((f) => f.at === move.cell)
  return icon(sign) + ' ' + actionName[move.action] + (target ? ' · ' + masks[target.kind].name : '')
}
