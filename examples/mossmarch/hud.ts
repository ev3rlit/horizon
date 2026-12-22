import acorn from './icon.svg?raw'
import { portrait } from './field'
import type { Battle } from './battle'
import {
  chapters,
  capacity,
  gateHealth,
  harvest,
  hz,
  income,
  lanes,
  patrol,
  ranks,
  recovery,
  reserve,
  roles,
  seconds,
  sides,
  type Lane,
  type Role,
} from './company'

export const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const button = (id: string) => get<HTMLButtonElement>(id)
const paths = {
  book: 'M12 6Q6 2 2 5V19Q7 17 12 21Q17 17 22 19V5Q18 2 12 6V21',
  sound: 'M3 9H7L12 5V19L7 15H3Z M16 9Q19 12 16 15 M19 5Q25 12 19 19',
  mute: 'M3 9H7L12 5V19L7 15H3Z M16 9L22 15 M16 15L22 9',
  pause: 'M6 5H9V19H6Z M15 5H18V19H15Z',
  left: 'M15 5L8 12L15 19',
  right: 'M9 5L16 12L9 19',
  west: 'M6 17V6H17 M6 6L19 19',
  east: 'M7 6H18V17 M18 6L5 19',
  wind: 'M2 8H13C18 8 18 2 14 2Q12 2 12 4 M4 12H19C23 12 23 7 20 7 M2 16H13C18 16 17 22 13 22Q11 22 11 20',
  timer: 'M5 3H19M5 21H19 M7 3V7L17 17V21 M17 3V7L7 17V21',
  hand: 'M8 14V5C8 2 12 2 12 5V11C12 9 15 9 15 11C16 9 18 10 18 12C20 11 21 13 21 15L19 21H9L3 14C2 12 4 11 6 12Z',
  castle: 'M3 4V10L5 12L4 21H10V17Q12 13 14 17V21H20L19 12L21 10V4H17V8H14V4H10V8H7V4Z',
  helm: 'M3 14Q2 5 12 4Q22 5 21 14L18 20L15 21V14H9V21L6 20Z M12 4V10 M10 3V2H14V3',
  close: 'M5 5L19 19 M19 5L5 19',
}
export function icon(key: keyof typeof paths | 'acorn') {
  if (key === 'acorn') return acorn
  const fill = key === 'pause' || key === 'castle' ? 'currentColor' : 'none'
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="' +
    fill +
    '" stroke-width="2.45" stroke-linejoin="round" stroke-linecap="round"><path d="' +
    paths[key] +
    '"/></svg>'
  )
}

const words = (id: string, text: string | number) => {
  const el = get(id)
  if (el.textContent !== String(text)) el.textContent = String(text)
}
export const roadName = (lane: Lane) => (lane === 'left' ? '왼쪽' : '오른쪽')
export const timeLeft = (t: number) =>
  Math.floor(t / 60) + ':' + String(Math.ceil(t) % 60).padStart(2, '0')
const off = (b: HTMLElement, reason?: string) => {
  const value = String(!!reason)
  if (b.getAttribute('aria-disabled') !== value) b.setAttribute('aria-disabled', value)
}
export function hud() {
  for (const node of document.querySelectorAll<HTMLElement>('[data-icon]')) {
    node.innerHTML = icon(node.dataset.icon as keyof typeof paths)
    node.querySelector('svg')!.setAttribute('aria-hidden', 'true')
  }
  words('capacity', '/' + capacity)
  words('max', '/' + reserve)
  words(
    'harvest',
    '도토리는 ' +
      income +
      '초마다 한 개씩 열려요. 다리를 건너 점령하면 다리마다 ' +
      harvest +
      '초에 한 개 더 얻어요. 방패병 한 명이 ' +
      patrol +
      '초마다 선택한 길로 합류해요.',
  )
  words(
    'signal',
    '집결은 도토리 한 개로 반대편 병사들을 데려와요. 합류한 병사들은 3초간 더 빠르고 강해져요. ' +
      recovery +
      '초 뒤 다시 쓸 수 있어요.',
  )
  for (const [index, role] of roles.entries()) {
    const { name, detail, price } = ranks[role]
    const card = document.createElement('button')
    card.setAttribute('aria-label', name + ' 출전, 도토리 ' + price + '개')
    card.setAttribute('aria-keyshortcuts', String(index + 1))
    card.id = role
    card.title = name + ' · ' + detail
    card.innerHTML =
      '<canvas aria-hidden="true"></canvas><small>' +
      icon('acorn') +
      price +
      '</small><span>' +
      name +
      '</span>'
    portrait(card.querySelector('canvas')!, 'blue', role)
    get('cards').append(card)
    const note = document.createElement('div')
    note.innerHTML =
      '<canvas aria-hidden="true"></canvas><div><strong>' + name + '</strong> ' + detail + '</div>'
    portrait(note.querySelector('canvas')!, 'blue', role)
    get('codex').append(note)
  }
  const pips = Array.from({ length: reserve }, () => document.createElement('i'))
  get('bar').append(...pips)
  let last: Role | undefined
  let stage = -1
  function hidden(id: string, value: boolean) {
    const el = get(id)
    if (el.hidden !== value) el.hidden = value
  }
  function set(id: string, attr: string, value: string) {
    const el = get(id)
    if (el.getAttribute(attr) !== value) el.setAttribute(attr, value)
  }
  function update(b: Battle) {
    const { phase, flag, chapter } = b.state
    const ready = phase === 'ready'
    if (get('game').dataset.phase !== phase) get('game').dataset.phase = phase
    for (const id of ['ready', 'tip', 'brand', 'audio']) hidden(id, !ready)
    for (const id of ['speed', 'pause', 'battlehead']) hidden(id, ready)
    if (stage !== chapter) {
      stage = chapter
      const { name, rank } = chapters[chapter]
      words('title', name)
      words('rank', '제' + (chapter + 1) + '장 · ' + rank)
      words('location', name)
      Array.from(get('dots').children).forEach((dot, i) => dot.classList.toggle('lit', i === chapter))
    }
    const left = seconds - Math.floor(b.frame() / hz)
    words('time', timeLeft(left))
    get('time').classList.toggle('urgent', left <= 15)
    for (const side of sides) {
      const life = get(side),
        hp = b.life(side)
      if (life.dataset.hp === String(hp)) continue
      life.dataset.hp = String(hp)
      life.querySelector('span')!.textContent = String(hp)
      life.style.setProperty('--hp', (100 * hp) / gateHealth + '%')
    }
    const raid = b.nextRaid()
    hidden('scout', ready || !raid)
    if (!ready && raid) {
      if (last !== raid.role) {
        portrait(get('opponent'), 'red', raid.role)
        last = raid.role
      }
      const t = Math.ceil((raid.frame - b.frame()) / hz)
      words('incoming', roadName(raid.lane))
      words('eta', t > 0 ? t + '초 뒤' : '대기 중')
      set('scout', 'aria-label', '다음 적 ' + ranks[raid.role].foe + ' · ' + roadName(raid.lane) + ' 길')
    }
    for (const lane of lanes) set(lane, 'aria-pressed', String(flag === lane))
    const cooldown = Math.ceil(b.rallyCooldown())
    hidden('rest', !cooldown)
    hidden('rally-cost', !!cooldown)
    words('rest', cooldown + '초')
    off(get('rally'), b.canRally(flag))
    const gold = b.gold()
    words('count', b.units('blue').length)
    words('gold', gold)
    pips.forEach((pip, i) => pip.classList.toggle('full', i < gold))
    for (const role of roles) {
      off(get(role), b.canHire('blue', role))
      get(role).classList.toggle('poor', gold < ranks[role].price)
    }
  }
  return update
}
