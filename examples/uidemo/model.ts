import { z } from 'zod'
import { navigation, confirmOnce, type History } from 'everlight-engine/ui'
import { battle, type Run } from './combat'
import { crew, member, power, health, stations, items, describe, type Loot, type Item } from './content'

export const slot = 'everlight.uidemo.v1'
export const pages = [
  '',
  '타이틀',
  '우편차',
  '국장 프로필',
  '게시판',
  '설정',
  '대원 목록',
  '대원 상세',
  '레벨 업',
  '돌파',
  '스킬 강화',
  '장비 관리',
  '대원 도감',
  '호감도',
  '노선도',
  '역 상세',
  '파티 편성',
  '출격 준비',
  '배달 중',
  '일시정지',
  '배달 결과',
  '모집',
  '모집 결과',
  '가방',
  '상점',
  '우편함',
  '임무',
  '출석',
  '이벤트',
]
export const letters = [
  'TITLE',
  'LOBBY',
  'PROFILE',
  'BULLETIN',
  'SETTINGS',
  'CREW',
  'PERSONNEL',
  'TRAINING',
  'LIMIT BREAK',
  'SKILL',
  'EQUIPMENT',
  'ARCHIVE',
  'BOND',
  'ROUTE',
  'STATION',
  'FORMATION',
  'DEPARTURE',
  'IN TRANSIT',
  'PAUSE',
  'REPORT',
  'RECRUIT',
  'ARRIVAL',
  'INVENTORY',
  'STORE',
  'MAIL',
  'MISSIONS',
  'ATTENDANCE',
  'EVENT',
]
export const defaults = { volume: 30, large: false, reduced: false, quality: true, english: false }
const count = z.int().nonnegative(),
  hero = count.max(7),
  stage = count.max(6),
  p = z.int().min(1).max(28)
const loot = z.partialRecord(z.enum(Object.keys(items) as Item[]), count)
const mail = z.object({
  id: z.string(),
  from: z.string(),
  body: z.string(),
  read: z.boolean(),
  taken: z.boolean(),
  expiry: count,
  loot,
  station: stage.optional(),
  hero: hero.optional(),
})
export type Mail = z.infer<typeof mail>
export function envelope(id: string, from: string, body: string, loot: Loot = {}, expiry = 0): Mail {
  return { id, from, body, loot, read: false, taken: false, expiry }
}
const memberSchema = z.object({
  id: hero,
  lv: count.min(1).max(10),
  rank: count.max(1),
  skill: count.min(1).max(3),
  bond: count,
})
const profile = z.object({ name: z.string().trim().min(1).max(12), lead: hero, badge: z.string() })
export const prefs = z.object({
  volume: count.max(100),
  large: z.boolean(),
  reduced: z.boolean(),
  quality: z.boolean(),
  english: z.boolean(),
})
const draw = z.object({ id: hero, fresh: z.boolean() })
const run = z.object({
  stage,
  team: z.array(z.object({ id: hero, skill: count, attack: count, hp: count })).length(3),
  tick: count.max(120),
  casts: z.array(z.tuple([count.max(120), count.max(2)])).max(24),
  auto: z.boolean(),
  speed: z.literal([1, 2]),
})
const schema = z
  .object({
    v: z.literal(1),
    profile,
    settings: prefs,
    bag: z.record(z.enum(Object.keys(items) as Item[]), count),
    seed: count,
    crew: z.array(memberSchema).min(3).max(8),
    party: z.array(hero).length(3),
    equipment: z.array(z.int().min(-1).max(7)).length(4),
    cleared: count.max(6),
    wins: count,
    xp: count,
    mail: z.array(mail),
    stock: z.array(count).length(5),
    attendance: z.int(),
    eventEnd: count,
    claims: z.array(z.string()),
    history: z.array(draw),
    last: z.array(draw),
    guide: z.boolean(),
    fight: run.optional(),
    result: z.object({ win: z.boolean(), stars: count, loot, reason: z.string(), stage }).optional(),
  })
  .refine((s) => {
    const owned = new Set(s.crew.map((m) => m.id))
    return (
      owned.size === s.crew.length &&
      owned.has(s.profile.lead) &&
      s.party.every((i) => owned.has(i)) &&
      new Set(s.party).size === 3 &&
      s.equipment.every((i) => i === -1 || owned.has(i))
    )
  })
export type Game = z.infer<typeof schema>
export const day = 86400000
export function initial(now = Date.now()): Game {
  return {
    v: 1,
    profile: { name: '하늘', lead: 0, badge: '첫차' },
    settings: { ...defaults },
    seed: 731,
    bag: { coin: 180, ink: 1, book: 3, stamp: 2, invite: 5, seal: 0, ticket: 6, tea: 3, flower: 2 },
    crew: [0, 1, 2].map(member),
    party: [0, 1, 2],
    equipment: [-1, -1, -1, -1],
    cleared: 0,
    wins: 0,
    xp: 0,
    mail: [
      envelope(
        'first',
        '빨간 우산',
        '아빠가 등대에서 쓴 편지가 비 때문에 돌아오지 못했대요. 마지막 역까지 가 주시겠어요?',
        { coin: 30, ticket: 1 },
      ),
    ],
    stock: [5, 5, 5, 5, 5],
    attendance: -1,
    eventEnd: now + 7 * day,
    claims: [],
    history: [],
    last: [],
    guide: true,
  }
}
export const eligible = (m: Mail, now: number) =>
  !m.taken && (!m.expiry || now < m.expiry) && Object.keys(m.loot).length > 0
export const counts = (g: Game, now: number) => ({
  unread: g.mail.filter((m) => !m.read).length,
  ready: g.mail.filter((m) => eligible(m, now)).length,
})
export function credit(g: Game, loot: Loot, sign = 1) {
  for (const [k, n] of Object.entries(loot)) g.bag[k as Item] += n * sign
}
export const missing = (g: Game, cost: Loot) =>
  Object.entries(cost).flatMap(([k, v]) =>
    v > g.bag[k as Item] ? [{ item: k as Item, n: v - g.bag[k as Item] }] : [],
  )
export const cap = (rank: number) => 5 + 5 * rank
export const price = (from: number, to: number) => ({ ink: (to - from) * 3, coin: (to - from) * 100 })
export const cost = (_g: Game, id: number) => stations[id].cost
export const unlocked = (g: Game, id: number) => id === 6 || g.cleared >= id
export const sources: Record<Item, number[]> = {
  coin: [0, 3],
  ink: [1],
  invite: [0, 2],
  stamp: [2, 5],
  ticket: [6],
  book: [3, 4],
  tea: [0],
  flower: [3],
  seal: [],
}
const routeSchema = z.object({
  item: z.enum(Object.keys(items) as Item[]).optional(),
  id: z.string(),
  layer: z.string(),
  page: p,
  hero: hero.optional(),
  stage: stage.optional(),
  goal: count.optional(),
  tab: count.max(4).optional(),
  search: z.string().optional(),
  filter: z.string().optional(),
  sort: z.boolean().optional(),
  slot: count.max(2).optional(),
  mail: z.string().optional(),

  selection: count.optional(),
})
export type Params = Partial<Omit<z.infer<typeof routeSchema>, 'id' | 'page' | 'layer'>>
export type Order = {
  op:
    | 'level'
    | 'home'
    | 'title'
    | 'retire'
    | 'restart'
    | 'defaults'
    | 'reset'
    | 'buy'
    | 'draw'
    | 'gift'
    | 'rank'
    | 'skill'
    | 'gear'
    | 'trade'
  n?: number
  item?: Item
  index?: number
}
export type Screen = z.infer<typeof routeSchema> & {
  message?: string
  item?: Item
  order?: Order
  quantity?: number
  lines?: string[]
  draft?: Game['settings']
  profile?: Game['profile']
  back?: 'consume'
}
export const nav = navigation<Screen>([
  { id: 'backdrop', order: 0, input: 'pass' },
  { id: 'world', order: 1, input: 'pass' },
  { id: 'page', order: 2, input: 'normal' },
  { id: 'hud', order: 3, input: 'normal' },
  { id: 'pause', order: 4, input: 'exclusive', hold: true },
  { id: 'modal', order: 5, input: 'exclusive' },
  { id: 'notice', order: 6, input: 'pass' },
  { id: 'guide', order: 7, input: 'exclusive', hold: true },
  { id: 'transition', order: 8, input: 'exclusive', hold: true },
])
export const code = (prefix: string, id: number) => prefix + String(id).padStart(2, '0')
const page = (id: number, params: Params = {}): Screen => ({
  id: code('P', id),
  page: id,
  layer: id === 18 ? 'hud' : id === 19 ? 'pause' : 'page',
  ...params,
})
const record = z.object({
  key: count,
  route: routeSchema,
  scroll: z.number().optional(),
  focus: z.string().optional(),
})
const stored = z.object({ game: schema, pages: z.array(record).min(1).max(100), next: count })
export type State = ReturnType<typeof create>
export function create(game = initial(), start = 1) {
  const history: History<Screen> = nav.start(page(start))
  return {
    g: game,
    h: history,
    engine: undefined as ReturnType<typeof battle> | undefined,
    toast: '',
    notice: '',
    error: '',
    revision: 0,
  }
}
export const current = (s: State) => s.h.pages.at(-1)!.route
export const top = (s: State) => nav.top(s.h).route
export const who = (s: State) => s.g.crew.find((m) => m.id === current(s).hero) ?? s.g.crew[0]
export function assignLead(s: State) {
  if (current(s).page !== 7 || top(s) !== current(s)) return
  const { id } = who(s)
  s.g.profile.lead = id
  s.toast = crew[id].name + ' · 대표 대원으로 지정했습니다'
}
export function save(s: State) {
  const pages = s.h.pages.filter((e) => ![1, 3, 5, 19].includes(e.route.page))
  if (!pages.length) return
  return JSON.stringify({ game: s.g, pages, next: s.h.next })
}
export function restore(raw: string) {
  const { game, pages, next } = stored.parse(JSON.parse(raw))
  const s = create(game, 2)
  if (
    pages.every(
      (e) =>
        ![1, 3, 5, 19].includes(e.route.page) &&
        (e.route.page !== 26 || (e.route.tab ?? 0) < 3) &&
        (e.route.page !== 8 || (e.route.goal !== undefined && e.route.goal <= 10)) &&
        (e.route.page !== 20 || (game.result && pages.some((p) => p.route.page === 15))) &&
        (e.route.page !== 22 || game.last.length > 0) &&
        (e.route.page !== 18 || game.fight) &&
        e.route.id === code('P', e.route.page) &&
        e.route.layer === page(e.route.page).layer &&
        (e.route.hero === undefined || game.crew.some((m) => m.id === e.route.hero)),
    )
  )
    s.h = { pages, next, windows: [] }
  const r = current(s)
  if (game.fight) {
    if (
      r.page !== 18 ||
      s.h.pages.at(-2)?.route.page !== 17 ||
      !s.h.pages.some((e) => e.route.page === 15) ||
      game.fight.team.some((u, i) => u.id !== game.party[i])
    )
      throw Error('전투 경로 오류')
    for (const unit of game.fight.team) {
      const member = game.crew.find((m) => m.id === unit.id)!
      if (
        unit.hp !== health(member.lv) ||
        unit.skill !== member.skill ||
        unit.attack !== power(member, game.equipment)
      )
        throw Error('편성 정보 오류')
    }
    s.engine = battle(game.fight)
    if (game.guide && game.fight.tick >= 9) guide(s)
  } else if (r.page === 18 || (r.page === 20 && !game.result) || (r.page === 22 && !game.last.length))
    go(s, 2)
  return s
}
export function go(s: State, id: number, args: Params = {}, replace = false) {
  const r = page(id, args)
  if (id === 5) r.draft = { ...s.g.settings }
  if (id === 3) r.profile = { ...s.g.profile }
  if (id === 8) r.goal = Math.min(cap(who(s).rank), who(s).lv + 1)

  if (current(s).page === 2) current(s).tab = 0
  if (id === 2 || id === 1) s.notice = ''
  nav.push(s.h, r, id <= 2 ? 'reset' : replace ? 'replace' : 'push')
}
export function popup(s: State, id: number, params: Partial<Screen> = {}) {
  nav.push(
    s.h,
    {
      ...params,
      page: current(s).page,
      id: code('U', id),
      layer: id === 13 ? 'guide' : id === 11 || id === 14 ? 'transition' : 'modal',
      ...([11, 13, 14].includes(id) ? { back: 'consume' as const } : {}),
    },
    'open',
  )
}
export const ask = (s: State, message: string, order: Order) => popup(s, 1, { order, message })
export const reward = (s: State, ...lines: string[]) => popup(s, 6, { lines })
export const warn = (s: State, message: string, item?: Item) => popup(s, 2, { message, item })
export function back(s: State) {
  if (s.h.windows.length) {
    if (top(s).id === 'U13') {
      s.g.guide = false
      s.h.windows.pop()
    } else nav.back(s.h)
    return
  }
  switch (current(s).page) {
    case 2:
      if (current(s).tab) {
        current(s).tab = 0
        return
      }
      return ask(s, '타이틀로 돌아갈까요? 진행 상황은 저장됩니다.', { op: 'title' })
    case 18:
      return go(s, 19)
    case 19:
      return
    case 20:
      return finish(s)
    case 15:
      if (current(s).item) {
        s.h.pages.pop()
        return
      }
  }
  nav.back(s.h)
}
export function station(s: State, id: number, source?: Item) {
  go(s, 15, { stage: id })
  current(s).item = source
}
export function selectParty(s: State, slot: number, id: number) {
  const a = s.g.party,
    old = a.indexOf(id)
  if (!s.g.crew.some((m) => m.id === id) || slot < 0 || slot > 2) return
  if (old >= 0) a[old] = a[slot]
  a[slot] = id
}
function trim(s: State, page: number) {
  const index = s.h.pages.findLastIndex((e) => e.route.page === page)
  if (index < 0) throw Error('경로를 찾지 못했어요.')
  s.h.pages.length = index + 1
  s.h.windows = []
}
export function launch(s: State, restart = false) {
  const g = s.g,
    stage = current(s).stage ?? g.fight?.stage
  if (stage === undefined || current(s).page !== (restart ? 19 : 17) || s.h.windows.length) return false
  if (!unlocked(g, stage) || g.bag.ticket < cost(g, stage)) {
    warn(s, '승차권이 부족해요. 무료 연습 선로에서 얻을 수 있어요.', restart ? undefined : 'ticket')
    return false
  }
  const run: Run = {
    stage,
    tick: 0,
    auto: g.fight?.auto ?? true,
    speed: g.fight?.speed ?? 1,
    casts: [],
    team: g.party.map((id) => {
      const m = g.crew.find((x) => x.id === id)!
      return { id, attack: power(m, g.equipment), hp: health(m.lv), skill: m.skill }
    }),
  }
  let engine
  try {
    engine = battle(run)
  } catch {
    warn(s, '전투 준비에 실패했어요. 승차권은 사용되지 않았습니다. 다시 시도해 주세요.')
    return false
  }
  s.engine?.dispose()
  s.engine = engine
  g.fight = run
  g.bag.ticket -= cost(g, stage)
  // Completed expeditions below a new dispatch must never address a different report.
  s.h.pages = s.h.pages.filter((e) => e.route.page !== 20)
  delete g.result
  trim(s, 17)
  go(s, 18, { stage })
  return true
}
function guide(s: State) {
  if (s.g.fight?.team.some((m, i) => m.id === 1 && !s.engine?.cooldown(i))) popup(s, 13)
  else s.g.guide = false
}
export function step(s: State) {
  if (!s.engine || !s.g.fight || current(s).page !== 18 || nav.inspect(s.h).held) return
  const outcome = s.engine.advance()
  if (outcome)
    settle(s, outcome === 'win', s.g.fight.tick >= 120 ? '제한 시간 만료' : '광역 충격으로 전원 탈진')
  else if (s.g.guide && s.g.fight.tick === 9) guide(s)
}
function settle(s: State, win: boolean, reason: string) {
  const { g } = s,
    f = g.fight!
  const a = stations[f.stage],
    first = g.cleared === f.stage && f.stage < 6
  const loot: Loot = {}
  if (win) {
    if (first) {
      g.cleared++
      const id = 'reply' + f.stage
      g.mail.unshift({
        ...envelope(id, a.id === 5 ? '빨간 우산' : a.name, a.reply, { invite: 1, ink: 1 }),
        station: f.stage,
      })
      s.notice = id
    }
    for (const x of first ? [a.repeat, a.first] : [a.repeat])
      for (const [k, n] of Object.entries(x)) loot[k as Item] = (loot[k as Item] ?? 0) + n
    credit(g, loot)
    g.wins++
    g.xp += 10
  }
  g.result = {
    win,
    stage: f.stage,
    reason: win ? '배달 완료' : reason,
    loot,
    stars: win
      ? s
          .engine!.view()
          .slice(0, 3)
          .filter((a) => a.hp).length
      : 0,
  }
  s.engine!.dispose()
  s.engine = undefined
  delete g.fight
  trim(s, 17)
  go(s, 20, { stage: f.stage }, true)
  if (win) reward(s, describe(loot), '국장 경험치 +10')
}
export function finish(s: State, retry = false) {
  trim(s, 15)
  if (retry) {
    go(s, 16, { stage: current(s).stage })
    return
  }
  const caller = s.h.pages.at(-2)?.route.page
  if (caller !== 14 && caller !== 2) s.h.pages.pop()
}
export function reviewLevel(s: State) {
  const m = who(s),
    n = current(s).goal!
  const bill = price(m.lv, n),
    need = missing(s.g, bill)[0]
  if (need) return warn(s, items[need.item] + ' ' + need.n + '개 부족', need.item)
  if (n > m.lv)
    ask(s, crew[m.id].name + '  Lv.' + m.lv + ' → ' + n + ' · ' + describe(bill), { op: 'level', n })
}
export function approve(s: State, key: number, extra: (order: Order) => boolean = () => false) {
  const w = s.h.windows.at(-1),
    r = current(s),
    m = who(s)
  return confirmOnce(
    w?.route.id === 'U01' && w.route.order ? { key: w.key, command: w.route.order } : undefined,
    key,
    () => s.h.windows.pop(),
    (o) => {
      switch (o.op) {
        case 'level': {
          const n = o.n!
          if (r.page !== 8 || n !== r.goal || n <= m.lv || n > cap(m.rank)) return false
          const bill = price(m.lv, n)
          if (missing(s.g, bill).length) {
            reviewLevel(s)
            return false
          }
          credit(s.g, bill, -1)
          m.lv = n
          back(s)
          s.toast = '레벨 업 · Lv.' + n
          return true
        }
        case 'title':
          go(s, 1)
          break
        case 'home':
          go(s, 2)
          break
        case 'defaults':
          r.draft = { ...defaults }
          break
        case 'retire':
          settle(s, false, '배달 중단')
          break
        case 'restart':
          return launch(s, true)
        default:
          return extra(o)
      }
      return true
    },
  )
}
