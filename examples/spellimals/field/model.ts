// All anchors are positions of the visitor's feet, in metres. Collision and
// interaction use the same plan, including on the headless command path.
import {
  block,
  compileController,
  controller,
  enclosure,
  point,
  space,
  stop,
} from 'everlight-engine/physics'
import { quantity } from 'everlight-engine/units'
import type { Place, Travel } from '../campaign/types'
import { reported } from '../content/quests'
import { springs } from '../content/springs'
import { wildlife } from '../content/wild'
import type { HabitatId } from '../habitats'
import { bounds, centers, insideTile, locate, ponds, regions, toWorld } from './world'

export type GroundPoint = { x: number; z: number }
export type Spot = GroundPoint & { id: string; name: string; verb: string }
const spot = (id: string, name: string, x: number, z: number, verb = '살피기'): Spot => ({
  id,
  name,
  x,
  z,
  verb,
})
const sign = () => spot('sign', '이정표', -8, 1, '방울 울리기')
const exit = (name: string) => spot('exit', name, 10, 0, '길 떠나기')
const raid = (id: string, name: string, x: number, z: number) => spot(id, name, x, z, '출전 준비')
export const places: Record<HabitatId, Spot[]> = {
  farm: [
    spot('sodam', '목장 종', -7, 1, '울리기'),
    spot('pen', '빈 우리', -5, -1),
    spot('mud', '진흙 발자국', 3, -3),
    spot('driver', '수레', 3, 3),
    raid('mill', '방앗간', 6, 0),
    spot('wheel', '물레', 7.4, 0),
    spot('shop', '수선집', -6, 4, '구경하기'),
    spot('practice', '연습장', -5, -4, '연습하기'),
    spot('tower', '마을 종탑', -9, -3, '기록 열기'),
    spot('sign', '목장 이정표', -9, 2, '지도 열기'),
    spot('exit', '목장 나들목', -2, 5, '길 떠나기'),
    spot('gap', '울타리 틈', -1, 0),
    spot('dirt1', '첫 발도장', -2, -2.6),
    spot('dirt2', '둘째 발도장', 0, -3.6),
    spot('dirt3', '셋째 발도장', 1.3, -1.4),
    spot('bead', '목장 방울', -3, 2, '구슬 끼우기'),
  ],
  grassland: [
    sign(),
    spot('fence', '그을린 울타리', -4, -2),
    spot('scarecrow', '건초 더미', -4, 1),
    spot('tracks', '새끼 발자국', 1, 2),
    raid('R1', '낮은 종탑', 6, 0),
    spot('chime', '찐빵의 방울', 8, -1),
    exit('강변 산길'),
  ],
  riverside: [
    sign(),
    spot('knots', '나루 매듭', -5, 0, '풀기'),
    spot('left', '왼쪽 종', -3, -2, '울리기'),
    spot('right', '오른쪽 종', 1, 1, '울리기'),
    raid('R2', '갈대섬', 7, -1),
    spot('rack', '건조대', 4, 2, '악보 말리기'),
    spot('line', '빨랫줄', -5, 3),
    spot('near', '가까운 줄', -3, 3, '건지기'),
    spot('far', '먼 줄', 2, 4, '건지기'),
    spot('middle', '가운데 줄', -1, 3, '건지기'),
    spot('arrow1', '물결 속 화살표', 0, -2),
    spot('arrow2', '나루 샛길', 2, -2),
    exit('단풍 숲길'),
  ],
  woodland: [
    sign(),
    spot('post', '낙엽 우체국', -5, 1, '편지 비교'),
    spot('dry', '마른 잎 우편함', 0, -2),
    spot('red', '붉은 흙 우편함', 1, 2),
    raid('R3', '속 빈 나무', 6, 1),
    spot('tree', '경보 문양', 8, 1, '본뜨기'),
    spot('house', '봉인과 같은 집', 3, 3, '편지 전하기'),
    exit('상단의 길'),
  ],
  desert: [
    sign(),
    spot('well', '그늘 우물', -5, 0),
    spot('panel1', '첫 반사판', -2, -2, '돌리기'),
    spot('panel2', '둘째 반사판', 1, 2, '돌리기'),
    spot('panel3', '셋째 반사판', 4, -1, '돌리기'),
    raid('R4', '모래 신호탑', 7, 0),
    spot('mirror', '북쪽 관측대', 7, -3),
    spot('cart', '짐수레', -3, 4, '끌기'),
    exit('설원 고갯길'),
  ],
  snowfield: [
    spot('shelter', '대피소', -6, 0, '명부 읽기'),
    spot('print1', '작은 발자국', -3, 2),
    spot('print2', '다른 발자국', 0, -1),
    spot('print3', '갈라진 발굽', 3, 2),
    raid('R5', '설산 정상', 6, 0),
    spot('rescue', '구조할 동물들', 8, 0, '불러 모으기'),
    spot('wind', '바람막이', 3, 2, '모이기'),
    spot('marker', '표지목', -1, -1, '모이기'),
    spot('summit', '정상의 큰 종', 8, 0, '문양 맞추기'),
  ],
}
export const completed = (t: Travel, id: number) =>
  t.stories.some((s) => s.id === id && s.step === 'done')
export function spotsFor(t: Travel, region = t.position.region): Spot[] {
  const points = [
    ...places[region],
    ...springs.filter((s) => s.region === region),
    ...wildlife.filter((w) => w.region === region),
  ]
  if (region === 'grassland' && completed(t, 3))
    return points.map((p) => (p.id === 'fence' ? { ...p, name: '네 마리 그림' } : p))
  if (region !== 'snowfield') return points
  const escort = t.quest === 'Q10' && t.step === 'after'
  return points.filter((p) => {
    if (p.id === 'wind' || p.id === 'marker' || p.id === 'rescue') return escort
    if (p.id === 'print3') return !escort
    if (p.id === 'summit') return reported(t, 'Q10')
    return true
  })
}

type Wall = [id: string, x1: number, z1: number, x2: number, z2: number]
const building = (name: string, x: number, z: number, w: number, d: number): Wall => [
  name,
  x,
  z - d,
  x + w,
  z,
]
const walls: Record<HabitatId, Wall[]> = {
  farm: [
    ['wheel', 8.2, -0.7, 8.2, 0.7],
    building('mill', 8.4, -0.1, 2.56, 2),
    ['pen', -6, -1.9, -4, -1.9],
    ['pen-west', -6, -3.3, -6, -1.9],
    ['pen-east', -4, -3.3, -4, -1.9],
    ['shop', -7, 4.9, -5, 4.9],
    ['sodam', -7.08, 0.34, -6.78, 0.34],
    ['wagon', 2.39, 2.21, 3.62, 2.21],
    ['gate-left', -3.1, 5.19, -3.1, 5.48],
    ['gate-right', -0.9, 5.19, -0.9, 5.48],
    ['tower', -9.55, -4, -8.45, -4],
    ['dummy', -5.7, -4.9, -4.3, -4.9],
  ],
  grassland: [
    ['dummy', -4.18, 0.26, -3.82, 0.26],
    ['fence', -5.4, -2.8, -2.6, -2.8],
    ['tower', 5.3, -1.2, 6.7, -1.2],
  ],
  riverside: [
    ['rack', 3.2, 1.2, 4.8, 1.2],
    ['boat', -6, -1, -4, -1],
    ['line', -4.5, 4.52, 1.26, 4.52],
    ['left', -3.4, -2.6, -2.6, -2.6],
    ['right', 0.62, 0.34, 1.38, 0.34],
  ],
  woodland: [
    building('post', -6, -0.1, 2, 1.4),
    building('tree', 5.9, -0.22, 2.2, 1.8),
    building('house', 2.1, 2.1, 1.8, 1.31),
  ],
  desert: [
    ['well', -5.6, -1, -4.4, -1],
    ['tower', 6.4, -1.4, 7.6, -1.4],
  ],
  snowfield: [
    building('shelter', -7.25, -1.1, 2.5, 1.68),
    ['wind', 1.88, 1.31, 4.12, 1.31],
    ['bell', 7.2, -1.2, 8.8, -1.2],
  ],
}
export const barriers = (region: HabitatId, shortcut: boolean): Wall[] =>
  region !== 'farm'
    ? walls[region]
    : [
        ...walls.farm,
        ...(shortcut
          ? ([
              ['north', 0, -2, 0, -0.8],
              ['south', 0, 0.8, 0, 2],
            ] as Wall[])
          : ([['fence', 0, -2, 0, 2]] as Wall[])),
      ]
const area = space('Meadow', 'm')
const at = (x: number, z: number) => point(area, x, z)
export const distance = (a: GroundPoint, b: GroundPoint) => Math.hypot(a.x - b.x, a.z - b.z)
function terrain(shortcut: boolean) {
  // There is only one enclosure. Tile boundaries have no colliders.
  const segments: Wall[] = regions.flatMap((region) => {
    const c = centers[region]
    return barriers(region, shortcut).map(([id, x, z, x2, z2]): Wall => [
      region + '-' + id,
      c.x + x,
      c.z + z,
      c.x + x2,
      c.z + z2,
    ])
  })
  for (const [i, p] of ponds.entries()) segments.push(['pond-' + i, p.x1, p.z1, p.x2, p.z2])
  // Translating a v1/v2 contact into world metres can round it a few ULPs
  // into a wall. Leave that margin so old edge positions remain walkable.
  const radius = 0.35 - 2 * Number.EPSILON * bounds.x
  const plan = compileController(
    controller(
      'Leader',
      area,
      quantity('m', radius),
      stop(),
      enclosure('rim', at(-bounds.x, -bounds.z), at(bounds.x, bounds.z)),
      segments.map(([key, x, z, x2, z2]) => block(key, at(x, z), at(x2, z2))),
    ),
  )
  const open = (p: GroundPoint) => {
    const result = plan.open(at(p.x, p.z))
    return result.ok && result.value
  }
  const clear = (a: GroundPoint, b: GroundPoint) => {
    const result = plan.cast(at(a.x, a.z), at(b.x, b.z))
    return result.ok && !result.value
  }
  const move = (a: GroundPoint, b: GroundPoint) => {
    const result = plan.move(at(a.x, a.z), at(b.x, b.z))
    return result.ok ? { x: result.value.position.x, z: result.value.position.z } : { x: a.x, z: a.z }
  }
  // Visibility graph around posts, built once per layout on first tap.
  // Every segment, even the final approach, uses the same swept disk as walking.
  const corners = segments
    .flatMap(([, x, z, x2, z2]) => [
      { x: Math.min(x, x2) - 0.47, z: Math.min(z, z2) - 0.47 },
      { x: Math.max(x, x2) + 0.47, z: Math.min(z, z2) - 0.47 },
      { x: Math.min(x, x2) - 0.47, z: Math.max(z, z2) + 0.47 },
      { x: Math.max(x, x2) + 0.47, z: Math.max(z, z2) + 0.47 },
    ])
    .filter(open)
  // A* tests only promising edges. Cache each static visibility query in
  // both directions so a first local tap need not build the whole world graph.
  const links = corners.map(() => new Map<number, boolean>())
  function connected(i: number, j: number) {
    let passable = links[i].get(j)
    if (passable === undefined) {
      passable = clear(corners[i], corners[j])
      links[i].set(j, passable)
      links[j].set(i, passable)
    }
    return passable
  }
  function route(a: GroundPoint, b: GroundPoint): GroundPoint[] {
    if (!open(a) || !open(b)) return []
    if (clear(a, b)) return [b]
    const remaining = corners.map((p) => distance(p, b))
    const chain: number[] = corners.map(() => -1)
    const costs = corners.map((p) => (clear(a, p) ? distance(a, p) : Infinity))
    const done = new Set<number>()
    let best = Infinity,
      end = -1
    for (;;) {
      let k = -1
      let estimate = best
      for (let j = 0; j < costs.length; j++) {
        const cost = costs[j] + remaining[j]
        if (!done.has(j) && cost < estimate) {
          k = j
          estimate = cost
        }
      }
      if (k === -1) break
      done.add(k)
      const direct = costs[k] + remaining[k]
      if (direct < best && clear(corners[k], b)) {
        best = direct
        end = k
      }
      for (let j = 0; j < costs.length; j++) {
        const next = costs[k] + distance(corners[k], corners[j])
        if (!done.has(j) && next < costs[j] && next + remaining[j] < best && connected(k, j)) {
          costs[j] = next
          chain[j] = k
        }
      }
    }
    if (end < 0) return []
    const path = [b]
    for (let i = end; i >= 0; i = chain[i]) path.unshift(corners[i])
    return path
  }
  // A click can land outside the enclosure or right on a wall. Approach
  // the reachable edge, keeping exact targets for landmarks and interactions.
  function approach(from: GroundPoint, clicked: GroundPoint) {
    if (!Number.isFinite(clicked.x + clicked.z)) return []
    const inset = radius + 0.001
    const point = {
      x: Math.max(-bounds.x + inset, Math.min(bounds.x - inset, clicked.x)),
      z: Math.max(-bounds.z + inset, Math.min(bounds.z - inset, clicked.z)),
    }
    const path = route(from, point)
    if (path.length) return path
    const edge = move(from, point)
    return distance(from, edge) > 1e-5 ? [edge] : []
  }
  return { move, clear, open, route, approach }
}
const plans = new Map<boolean, ReturnType<typeof terrain>>()
export function worldGround(shortcut = false) {
  if (!plans.has(shortcut)) plans.set(shortcut, terrain(shortcut))
  return plans.get(shortcut)!
}

// Existing quests and props are authored in local metres. Convert only at
// their API boundary, using the very same controller as the global walker.
export function ground(region: HabitatId, shortcut = false) {
  const world = worldGround(shortcut)
  const c = centers[region]
  const project = (p: GroundPoint) => toWorld(region, p)
  const local = (p: GroundPoint) => ({ x: p.x - c.x, z: p.z - c.z })
  return {
    open: (p: GroundPoint) => insideTile(p) && world.open(project(p)),
    clear: (a: GroundPoint, b: GroundPoint) => world.clear(project(a), project(b)),
    move: (a: GroundPoint, b: GroundPoint) => local(world.move(project(a), project(b))),
    route: (a: GroundPoint, b: GroundPoint) => world.route(project(a), project(b)).map(local),
    approach: (a: GroundPoint, b: GroundPoint) => world.approach(project(a), project(b)).map(local),
  }
}

export function validPosition(p: Place, shortcut: boolean) {
  if (!Object.hasOwn(centers, p.region) || !insideTile(p) || !Number.isFinite(p.facing)) return false
  const point = toWorld(p.region, p)
  return locate(point.x, point.z).region === p.region && worldGround(shortcut).open(point)
}
export function canReach(t: Travel, spot: Spot) {
  return (
    distance(t.position, spot) <= 1.2 + 1e-8 &&
    ground(t.position.region, completed(t, 0)).clear(t.position, spot)
  )
}

// A checkpoint and the leader's current position are enough to reconstruct the
// snowbound group after loading. Trace the last stretch around windbreaks,
// rather than placing rescued animals across a wall from their escort.
export function rescueParty(t: Travel, leader = t.position) {
  if (t.quest !== 'Q10' || t.step !== 'after' || leader.region !== 'snowfield') return []
  const checkpoint = t.puzzle?.values.at(-1)
  const anchor = places.snowfield.find((s) => s.id === (checkpoint ?? 'rescue'))!
  const map = ground('snowfield')
  const head = checkpoint ? leader : anchor
  const path = map.route(head, anchor)
  return [
    [0.35, 0.74],
    [0.8, -0.72],
    [1.32, 0.68],
  ].map(([gap, side]) => {
    let foot: GroundPoint = head,
      facing = checkpoint ? leader.facing : -1.07
    for (const p of path) {
      const d = distance(p, foot)
      if (d < 1e-6) continue
      facing = Math.atan2(foot.x - p.x, foot.z - p.z)
      if (d >= gap) break
      foot = p
      gap -= d
    }
    const x = foot.x - Math.sin(facing) * gap + Math.cos(facing) * side
    const z = foot.z - Math.cos(facing) * gap - Math.sin(facing) * side
    return { ...map.move(foot, { x, z }), facing }
  })
}
export function escorted(t: Travel, spot: Spot) {
  const group = rescueParty(t)
  return group.length === 3 && group.every((p) => distance(p, spot) <= 2)
}
