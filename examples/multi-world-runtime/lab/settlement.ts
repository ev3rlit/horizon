// Tile coordinates are shared by pathfinding, picking and both levels of detail.
export const hz = 4
export const width = 15,
  depth = 11
export const tile = (x: number, z: number) => (z + 5) * width + x + 7
export const X = (n: number) => (n % width) - 7
export const Z = (n: number) => Math.floor(n / width) - 5
export const depot = tile(1, 0)
export const names = ['로완', '엘라', '핀', '루나', '오웬', '메이', '테오', '린']
export const colors = [
  '#ffb322',
  '#44b7b9',
  '#cd4530',
  '#8c64ce',
  '#80a33d',
  '#e46a8c',
  '#4e84cd',
  '#ea8130',
]
export const jobs = ['대기', '벌목', '석재 채집', '열매 채집', '운반', '건축', '도로 건설']
export const goods = ['없음', '목재', '석재', '식량']
export const phase = ['빈 부지', '기초', '골조', '완공']
export const sites = [
  { door: tile(4, 1), lot: tile(4, 2) },
  { door: tile(6, 0), lot: tile(6, -1) },
  { door: tile(0, 3), lot: tile(0, 4) },
  { door: tile(2, -3), lot: tile(2, -4) },
]
export const trees = [
  tile(-4, 1),
  tile(-5, -1),
  tile(-6, 2),
  tile(-4, -3),
  tile(-6, -3),
  tile(-5, 4),
  tile(-7, 0),
  tile(-7, 4),
]
export const sources = [
  ...trees.map((at) => ({ at, kind: 1 })),
  ...[tile(5, -4), tile(6, -3), tile(4, -5)].map((at) => ({ at, kind: 2 })),
  ...[tile(3, 4), tile(6, 3), tile(5, 5)].map((at) => ({ at, kind: 3 })),
]
const houses = [tile(1, -1), tile(4, -3), ...sites.map((s) => s.lot)]
export const ford = (n: number) => X(n) === -2
const open = (n: number) => !houses.includes(n) && (!ford(n) || Z(n) === 0)
const nodes = Array.from({ length: width * depth }, (_, n) => n)
const edges = nodes.map((i) =>
  [i - 1, i + 1, i - width, i + width].filter(
    (j) => j >= 0 && j < nodes.length && Math.abs(X(i) - X(j)) <= 1 && open(j),
  ),
)
const service = new Set([depot, ...sources.map((s) => s.at), ...sites.map((s) => s.door)])
const start = [
  tile(-3, 0),
  tile(3, 2),
  tile(-4, -1),
  tile(2, 0),
  tile(4, -2),
  tile(0, 1),
  tile(1, 2),
  tile(2, -2),
]
function resident(at: number) {
  return {
    at,
    next: at,
    from: 0,
    until: 0,
    job: 0,
    target: at,
    goal: at,
    cargo: 0,
    amount: 0,
    serial: 0,
    options: 0,
    work: 0,
  }
}
export type Person = ReturnType<typeof resident>
export function initial() {
  return {
    store: {
      key: 0,
      seed: 731,
      wood: 6,
      stone: 5,
      food: 6,
      logged: 0,
      mined: 0,
      picked: 0,
      eaten: 0,
      burned: 0,
      unmet: 0,
    },
    people: start.map(resident),
    patches: sources.map(() => ({ ready: 0, pile: 0 })),
    plots: sites.map((_, i) => ({ stage: i === 0 ? 1 : 0 })),
    // A mask records distinct visitors. A negative value denotes a finished road.
    traffic: nodes.map(() => ({ mask: 0 })),
  }
}
export type Village = ReturnType<typeof initial>
export type Decision = { tick: number; who: number; job: number; at: number; choices: string[] }
export const stock = (s: Village) => [0, s.store.wood, s.store.stone, s.store.food]
export const roads = (s: Village) => s.traffic.filter((t) => t.mask < 0).length
export const complete = (s: Village) => 1 + s.plots.filter((p) => p.stage === 3).length
export const destination = (n: number) =>
  n === depot
    ? '자재 보관소'
    : sites.some((s) => s.door === n)
      ? '건축 현장'
      : (sources.some((s) => s.at === n)
          ? ['', '숲', '채석장', '열매 덤불'][sources.find((s) => s.at === n)!.kind]
          : '길') +
        ' (' +
        X(n) +
        ', ' +
        Z(n) +
        ')'
export function cargo(p: Person) {
  return p.cargo ? goods[p.cargo] + ' × ' + p.amount : '빈손'
}
export function reason(p: Person) {
  return [
    '다음 일 탐색',
    '건축용 목재 확보',
    '기초와 포장용 석재 확보',
    '식량 비축',
    '수확물 보관',
    '주거 공간 확보',
    '반복 통행 구간 단축',
  ][p.job]
}
function stockpile(v: Village, kind: number, delta: number) {
  if (kind === 1) v.store.wood += delta
  if (kind === 2) v.store.stone += delta
  if (kind === 3) v.store.food += delta
}

// Integer shortest paths. Resolve exact ties in fixed neighbour order.
// Re-evaluate at tile boundaries so a newly paved road becomes useful immediately.
function routes(v: Village, from: number, stop = -1) {
  const dist = new Int16Array(nodes.length).fill(32767),
    first = new Int16Array(nodes.length).fill(-1)
  dist[from] = 0
  first[from] = from
  const buckets: number[][] = [[from]]
  for (let t = 0; t < buckets.length; t++) {
    if (!buckets[t]) continue
    for (const i of buckets[t]) {
      if (t !== dist[i]) continue
      if (i === stop) return { dist, first }
      for (const j of edges[i]) {
        const cost = t + (v.traffic[j].mask < 0 ? 2 : 3)
        if (cost >= dist[j]) continue
        dist[j] = cost
        first[j] = i === from ? j : first[i]
        ;(buckets[cost] ??= []).push(j)
      }
    }
  }
  return { dist, first }
}
const visitors = (mask: number) => {
  let count = 0
  while (mask > 0) {
    mask &= mask - 1
    count++
  }
  return count
}
type Candidate = { job: number; target: number; priority: number; kind: number; count: number }
function candidates(v: Village, p: Person) {
  const { dist } = routes(v, p.at)
  const list: Candidate[] = []
  const busy = new Set(v.people.filter((w) => w.job).map((w) => w.target))
  const offer = (job: number, target: number, value: number, kind = 0, count = 0) => {
    if (busy.has(target)) return
    const cost = kind
      ? dist[depot] + Math.abs(X(target) - X(depot)) * 3 + Math.abs(Z(target)) * 3
      : dist[target]
    list.push({ job, target, priority: value - cost, kind, count })
  }
  const have = stock(v)
  const demand = [
    0,
    Math.max(0, 10 - v.store.wood),
    Math.max(0, 12 - v.store.stone),
    Math.max(0, 16 - v.store.food),
  ]
  const assigned = [0, 0, 0, 0]
  for (const w of v.people) {
    if (w.job >= 1 && w.job <= 3) assigned[w.job]++
    if (w.job === 4) assigned[w.cargo || sources.find((s) => s.at === w.target)!.kind]++
  }
  v.patches.forEach((r, i) => {
    const { at, kind } = sources[i]
    if (r.pile) offer(4, at, 97 + 2 * demand[kind])
    else if (!r.ready && demand[kind] > 0) offer(kind, at, 68 + 3 * demand[kind] - 17 * assigned[kind])
  })
  // Each home has two beds. Count reserved foundations too.
  const homes = 1 + v.plots.filter(({ stage }, i) => stage > 0 || busy.has(sites[i].door)).length
  v.plots.forEach(({ stage }, i) => {
    if (stage === 3 || (!stage && 2 * homes >= v.people.length)) return
    const k = stage === 0 ? 2 : 1
    if (have[k] >= 2) offer(5, sites[i].door, stage === 0 ? 82 : 101, k, 2)
  })
  if (have[2])
    v.traffic.forEach(({ mask }, i) => {
      if (mask <= 0 || service.has(i) || ford(i)) return
      const n = visitors(mask)
      if (n >= 3) offer(6, i, 72 + n * 5, 2, 1)
    })
  return list.sort((a, b) => b.priority - a.priority || a.target - b.target)
}
function pick(seed: number, key: number, who: number, serial: number) {
  // Stateless choice: scheduling a different world never consumes this draw.
  let n = seed + Math.imul(key, 0x9e3779b1) + Math.imul(who, 0x85ebca6b) + Math.imul(serial, 0x27d4eb2d)
  n = Math.imul(n ^ (n >>> 16), 0x7feb352d)
  return (n ^ (n >>> 15)) >>> 0
}
function assign(v: Village, p: Person, who: number, tick: number, log: Decision[]) {
  const offers = candidates(v, p)
  if (!offers.length) {
    p.until = tick + hz
    return
  }
  const near = offers.filter((o) => offers[0].priority - o.priority <= 8)
  const { job, target, kind, count } =
    near[pick(v.store.seed, v.store.key, who, ++p.serial) % near.length]
  p.job = job
  p.options = near.length
  p.target = target
  p.goal = kind ? depot : target
  if (kind) stockpile(v, kind, -count)
  log.push({
    tick,
    who,
    job,
    at: target,
    choices: near.map((o) => jobs[o.job] + ' · ' + destination(o.target) + ' [' + o.priority + ']'),
  })
}
// Materials are reserved at assignment and picked up only at the depot.
export function reservation(v: Village, p: Person) {
  if (p.cargo || p.job < 5) return [0, 0]
  if (p.job === 6) return [2, 1]
  return [v.plots[sites.findIndex((s) => s.door === p.target)].stage ? 1 : 2, 2]
}
function finish(v: Village, p: Person, tick: number) {
  if (p.job <= 3) {
    const i = sources.findIndex((s) => s.at === p.target)
    const r = v.patches[i],
      amount = p.job === 3 ? 5 : 3
    r.pile = amount
    r.ready = tick + hz * (p.job === 1 ? 55 : 19)
    if (p.job === 1) v.store.logged += amount
    if (p.job === 2) v.store.mined += amount
    if (p.job === 3) v.store.picked += amount
  } else if (p.job === 4) stockpile(v, p.cargo, p.amount)
  else if (p.job === 5) v.plots[sites.findIndex((s) => s.door === p.target)].stage++
  else v.traffic[p.target].mask = -1
  p.job = p.cargo = p.amount = p.work = 0
}
function act(v: Village, p: Person, who: number, tick: number, log: Decision[]) {
  if (p.until > tick) return
  if (p.next !== p.at) {
    p.at = p.next
    const road = v.traffic[p.at]
    if (road.mask >= 0) road.mask |= 1 << who
  }
  if (p.work) finish(v, p, tick)
  if (!p.job) assign(v, p, who, tick, log)
  if (!p.job) return
  if (p.at === p.goal && !p.cargo) {
    if (p.job === 4) {
      const i = sources.findIndex((s) => s.at === p.target)
      p.cargo = sources[i].kind
      p.amount = v.patches[i].pile
      v.patches[i].pile = 0
      p.goal = depot
    } else if (p.job >= 5) {
      const [kind, count] = reservation(v, p)
      p.cargo = kind
      p.amount = count
      p.goal = p.target
    }
  }
  p.from = tick
  if (p.at === p.goal) {
    p.work = 1
    p.until = tick + [0, 12, 10, 8, 2, 14, 8][p.job]
  } else {
    p.next = routes(v, p.at, p.goal).first[p.goal]
    if (p.next < 0) throw Error('unreachable ' + p.goal)
    p.until = tick + (v.traffic[p.next].mask < 0 ? 2 : 3)
  }
}
export function decide(v: Village, tick: number, log: Decision[]) {
  if (tick % (hz * 16) === 0) {
    const fuel = Math.min(v.store.wood, complete(v))
    v.store.wood -= fuel
    v.store.burned += fuel
  }
  if (tick % (hz * 8) === 0) {
    const eaten = Math.min(v.store.food, 4)
    v.store.eaten += eaten
    v.store.unmet += 4 - eaten
    v.store.food -= eaten
  }
  for (const r of v.patches) if (r.ready && r.ready <= tick && !r.pile) r.ready = 0
  v.people.forEach((p, i) => act(v, p, i, tick, log))
}
