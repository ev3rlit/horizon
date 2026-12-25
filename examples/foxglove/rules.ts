import { field as formation, forestRules, forestOptions } from './combat'
import { flights } from './missiles'
import { signal, expose } from '../../packages/engine/src/signals'
import { range } from '../../packages/engine/src/units'
import { ability, damage, spend } from '../../packages/engine/src/gameplay/ability'
import { behavior, consider, perform, selector, compileBehavior } from '../../packages/engine/src/ai'
import { compileDomain, domain, command } from '../../packages/engine/src/domains'
import { EngineFault } from '../../packages/engine/src/result'
import {
  above,
  add,
  and,
  at,
  below,
  divide,
  equals,
  frequency,
  seconds,
  sequence,
  atLeast,
  bounds,
  field,
  integerInput,
  numberInput,
  magnitude,
  parallel,
  local,
  withValue,
  or,
  component,
  compose,
  derive,
  entity,
  event,
  guard,
  increment,
  maximum,
  minimum,
  multiply,
  payload,
  ref,
  set,
  when,
} from '../../packages/engine/src/composition/index'

export const meadow = { x: 39, z: 28 }
export const shrines = [
  { x: -10.1, z: -5.8 },
  { x: 10.65, z: -5.12 },
  { x: -21, z: 10 },
  { x: 19, z: 13 },
  { x: 2, z: -20 },
  { x: -3, z: 21 },
  { x: 31, z: -4 },
  { x: -30, z: -8 },
]
export const hz = 60
export const tick = 1 / hz
export const dashCooldown = 2.4
export const creatures = {
  imp: { hp: 10, speed: 1.48, radius: 0.39, damage: 10, xp: 1 },
  cap: { hp: 25, speed: 1.05, radius: 0.53, damage: 15, xp: 2 },
  bat: { hp: 8, speed: 2.65, radius: 0.35, damage: 8, xp: 1 },
  bud: { hp: 36, speed: 1.84, radius: 0.47, damage: 13, xp: 2 },
  elder: { hp: 1400, speed: 1.22, radius: 1.06, damage: 22, xp: 8 },
}
export type Species = keyof typeof creatures
export const waves = [
  { at: 0, interval: 0.78, pack: ['imp', 'imp', 'cap', 'imp'] },
  { at: 24, interval: 0.58, pack: ['imp', 'bat', 'cap', 'bud', 'bat', 'imp', 'imp'] },
  { at: 48, interval: 0.43, pack: ['cap', 'imp', 'bud', 'bat', 'imp', 'cap'] },
  { at: 72, interval: 0.31, pack: ['imp', 'bat', 'cap', 'bud', 'bat', 'imp', 'imp', 'bud'] },
  { at: 96, interval: 0.46, pack: ['bat', 'cap', 'bud', 'imp', 'imp'] },
] as const
export const upgrades = {
  bolt: { title: '별빛 화살', text: '한 번에 쏘는 마법 화살 +1', max: 5, color: '#66eaff' },
  wisp: { title: '여우불', text: '주위를 도는 불꽃 +1', max: 4, color: '#ff9950' },
  nova: { title: '달빛 파동', text: '주변 타격 및 밀치기 · 레벨마다 피해 +6', max: 4, color: '#d0a1ff' },
  chain: {
    title: '가지 번개',
    text: '번개가 최대 3명에게 연쇄 · 레벨마다 대상 +1',
    max: 4,
    color: '#ffe876',
  },
  ice: {
    title: '겨울 샘',
    text: '둔화 장판 생성 · 레벨마다 범위와 피해 증가',
    max: 4,
    color: '#8bdfff',
  },
  shell: {
    title: '나무 방패',
    text: '11초마다 한 번 방어 · 레벨마다 대기 시간 −2초',
    max: 3,
    color: '#b3f492',
  },
  comet: { title: '유성우', text: '폭발하는 운석 소환 · 레벨마다 피해 +12', max: 4, color: '#ff975b' },
  thorn: { title: '가시 돌진', text: '돌진 경로 타격 · 레벨마다 피해 +22', max: 3, color: '#ff93d4' },
  power: { title: '태양의 축복', text: '모든 공격의 기본 피해량 +35%', max: 5, color: '#ffcf54' },
  haste: { title: '바람 깃털', text: '자동 주문의 기본 시전 속도 +25%', max: 4, color: '#aeeaff' },
  heart: { title: '숲의 열매', text: '최대 체력 +20 · 체력 40 회복', max: 4, color: '#ff8178' },
  magnet: { title: '이슬 부적', text: '수집 거리 +1.5m · 이동 속도 +10%', max: 3, color: '#7cf9bc' },
}
export type Skill = keyof typeof upgrades
export const skills = Object.keys(upgrades) as Skill[]
export const bonds = [
  { a: 'chain', b: 'ice', name: '뇌설', text: '빙결된 적에게 번개 피해 2배' },
  { a: 'thorn', b: 'wisp', name: '불꽃 질주', text: '돌진 재사용 시간 40% 감소' },
  { a: 'nova', b: 'comet', name: '월식', text: '달빛 파동이 운석을 즉시 준비' },
] as const
const health = compose(
  component('hp', 100),
  derive('capacity', add(100, multiply(20, ref('heart')))),
  when(
    event('hurt'),
    guard(and(above(ref('hp'), 0), above(payload(), 0)), damage(ref('hp'), payload())),
  ),
  when(event('heal'), set('hp', minimum(ref('capacity'), add(ref('hp'), payload())))),
)
const progression = compose(
  component('level', 1),
  component('kills', 0),
  component('xp', 0),
  derive('cost', add(2, multiply(2, ref('level')))),
  when(event('defeat'), increment('kills', 1)),
  when(event('collect'), increment('xp', payload())),
  ...skills.map((k) =>
    compose(
      component(k, k === 'bolt' ? 1 : 0, bounds(0, upgrades[k].max)),
      when(
        event('learn' + k),
        guard(
          and(atLeast(ref('xp'), ref('cost')), below(ref(k), upgrades[k].max)),
          ability(
            spend(ref('xp'), ref('cost')),
            increment('level', 1),
            increment(k, 1),
            set('hp', minimum(ref('capacity'), add(ref('hp'), k === 'heart' ? 40 : 3))),
            set('immune', maximum(ref('immune'), 0.55)),
          ),
        ),
      ),
    ),
  ),
)
// Match the authored order of a tick. A spell learned mid-run starts ready,
// even if its timer would otherwise have been dormant since frame zero.
const timers = {
  cooldown: 0,
  immune: 0,
  dash: 0,
  streakTime: 0,
  fire: 0,
  pulse: 1,
  frost: 0,
  meteor: 0,
  shock: 0,
  ward: 0,
}
type Timer = keyof typeof timers
const timerIds = Object.keys(timers) as Timer[]
const countdown = (key: Timer) => set(key, maximum(0, add(ref(key), -tick)))
const clock = compose(
  component('frame', 0),
  component('wave', 0),
  component('streak', 0),
  component('blocked', 0),
  component('vacuum', 0),
  component('rerolls', 1),
  component('round', 0),
  ...timerIds.map((k) => component(k, timers[k])),
  when(
    frequency(hz),
    sequence(
      increment('frame', 1),
      ...timerIds.map(countdown),
      guard(equals(ref('streakTime'), 0), set('streak', 0)),
      guard(and(above(ref('shell'), 0), equals(ref('ward'), 0)), set('blocked', 1)),
    ),
  ),
  ...waves.slice(1).map((w, i) => when(at(seconds(w.at)), set('wave', i + 1))),
  when(event('defeat'), increment('streak', 1), set('streakTime', 2.2)),
  when(event('elite'), set('vacuum', 3)),
  when(
    event('shrine'),
    increment('rerolls', 1),
    set('vacuum', 4),
    set('xp', maximum(ref('xp'), ref('cost'))),
  ),
  when(event('gather'), set('vacuum', maximum(0, add(ref('vacuum'), -tick)))),
  when(
    event('reroll'),
    guard(above(ref('rerolls'), 0), increment('rerolls', -1), increment('round', 1)),
  ),
)
const bonus = (k: Skill, perLevel: number, base = 1) => add(base, multiply(ref(k), perLevel))
const casting = compose(
  derive('damageScale', bonus('power', 0.35)),
  derive('speed', multiply(4.65, bonus('magnet', 0.1))),
  derive('reach', bonus('magnet', 1.5, 2.3)),
  derive(
    'dashDelay',
    multiply(dashCooldown, add(1, multiply(-0.4, minimum(1, minimum(ref('wisp'), ref('thorn')))))),
  ),
  component('rate', 1),
  when(
    event('cast'),
    set(
      'rate',
      multiply(
        bonus('haste', 0.25),
        add(1, multiply(0.4, minimum(1, maximum(0, add(ref('streak'), -9))))),
      ),
    ),
  ),
  derive('novaRadius', bonus('nova', 0.55, 3.1)),
  derive('novaDamage', bonus('nova', 6, 10)),
  derive('iceRadius', bonus('ice', 0.42, 2.4)),
  derive('cometRadius', bonus('comet', 0.36, 2)),
  derive('cometDamage', bonus('comet', 12, 23)),
  derive('chainDamage', bonus('chain', 3, 8)),
  when(
    event('dash'),
    guard(
      equals(ref('cooldown'), 0),
      set('cooldown', ref('dashDelay')),
      set('dash', 0.16),
      set('immune', 0.32),
    ),
  ),
  when(event('block'), set('blocked', 0), set('ward', bonus('shell', -2, 13)), set('immune', 0.65)),
  when(event('hurt'), set('immune', 0.72)),
  when(event('nova'), set('pulse', divide(3.5, ref('rate'))), set('meteor', 0)),
  ...(
    [
      ['bolt', 'fire', 0.52],
      ['ice', 'frost', 5.5],
      ['comet', 'meteor', 3.9],
      ['chain', 'shock', 2.15],
    ] as const
  ).map(([spell, timer, delay]) => when(event(spell), set(timer, divide(delay, ref('rate'))))),
  derive('healthRatio', divide(ref('hp'), ref('capacity'))),
  derive('progress', divide(ref('xp'), ref('cost'))),
)

export const modes = ['ready', 'play', 'pause', 'choose', 'victory', 'loss'] as const
export type Mode = (typeof modes)[number]
const transition = (to: Mode, ...from: Mode[]) =>
  when(
    event('enter' + to),
    guard(or(...from.map((v) => equals(ref('mode'), modes.indexOf(v)))), set('mode', modes.indexOf(to))),
  )
const session = compose(
  component('mode', 0, bounds(0, modes.length - 1)),
  transition('play', 'ready', 'pause', 'choose'),
  transition('ready', 'pause'),
  transition('pause', 'ready', 'play'),
  transition('choose', 'play'),
  transition('victory', 'play'),
  transition('loss', 'play'),
)
const direction = (name: string) => field(name, numberInput(-1, 1))
const extent = maximum(1, magnitude(divide(ref('x'), meadow.x), divide(ref('z'), meadow.z)))
const integrate = (axis: 'x' | 'z') =>
  increment(axis, multiply(multiply(payload(axis), ref('stride')), tick))
const movement = compose(
  component('x', 0),
  component('z', 0),
  component('stride', 0),
  component('heading', 0.34),
  component('walking', 0, bounds(0, 1)),
  when(
    event(
      'place',
      field('x', numberInput(-meadow.x, meadow.x)),
      field('z', numberInput(-meadow.z, meadow.z)),
    ),
    set('x', payload('x')),
    set('z', payload('z')),
  ),
  when(
    event(
      'move',
      field('heading', numberInput(-Math.PI, Math.PI)),
      direction('x'),
      direction('z'),
      field('walking', integerInput(0, 1)),
    ),
    sequence(
      set('heading', payload('heading')),
      set('walking', payload('walking')),
      set('stride', multiply(payload('walking'), ref('speed'))),
      guard(above(ref('dash'), 0), set('stride', 21)),
      parallel(integrate('x'), integrate('z')),
      withValue(
        'scale',
        extent,
        parallel(set('x', divide(ref('x'), local('scale'))), set('z', divide(ref('z'), local('scale')))),
      ),
    ),
  ),
)
// Ranged attackers share one decision port. Only the current shot's observations
// cross it. Spatial placement and each enemy's reload remain in the encounter.
const archer = entity(
  'Archer',
  component('boss', 0),
  component('life', 0),
  component('count', 0),
  component('velocity', 0),
  component('reload', 0),
  when(
    event('aim', field('boss', integerInput(0, 1)), field('life', numberInput(0, 1e6))),
    set('boss', payload('boss')),
    set('life', payload('life')),
  ),
  when(event('single'), set('count', 1), set('velocity', 6.3), set('reload', 3.4)),
  when(event('fan'), set('count', payload()), set('velocity', 5.7), set('reload', 1.87)),
)
export const foxX = signal(ref('Fox', 'x'), range('m', -40, 40), 'simulation')
export const foxZ = signal(ref('Fox', 'z'), range('m', -30, 30), 'simulation')
export const heading = signal(ref('Fox', 'heading'), range('rad', -Math.PI, Math.PI), 'simulation')
export const foxOptions = forestOptions
export const encounter = compileDomain(
  domain(
    expose(entity('Fox', session, health, progression, clock, casting, movement), foxX, foxZ, heading),
    archer,
    ...flights(tick),
    forestRules,
    formation(shrines),
    command('aimed', 'single', 'Archer'),
    command('radial', 'fan', 'Archer', 10),
    command('enraged', 'fan', 'Archer', 16),
  ),
  foxOptions,
)
export const plan = encounter.game
export const volleyAI = compileBehavior(
  behavior(
    'Archer',
    selector(
      consider(equals(ref('boss'), 0), perform('aimed')),
      consider(below(ref('life'), creatures.elder.hp / 2), perform('enraged')),
      perform('radial'),
    ),
  ),
  encounter,
)
type Stat =
  | 'mode'
  | 'heading'
  | 'walking'
  | 'x'
  | 'z'
  | Skill
  | Timer
  | 'hp'
  | 'capacity'
  | 'xp'
  | 'level'
  | 'kills'
  | 'cost'
  | 'frame'
  | 'wave'
  | 'streak'
  | 'blocked'
  | 'vacuum'
  | 'rerolls'
  | 'round'
  | 'damageScale'
  | 'speed'
  | 'reach'
  | 'dashDelay'
  | 'rate'
  | 'novaRadius'
  | 'novaDamage'
  | 'iceRadius'
  | 'cometRadius'
  | 'cometDamage'
  | 'chainDamage'
type Command =
  | 'cast'
  | 'hurt'
  | 'heal'
  | 'defeat'
  | 'collect'
  | 'elite'
  | 'shrine'
  | 'gather'
  | 'reroll'
  | 'dash'
  | 'block'
  | 'nova'
  | 'bolt'
  | 'ice'
  | 'comet'
  | 'chain'
  | `learn${Skill}`
export function heroStats(run = plan.create()) {
  const brain = volleyAI.connect(run)
  const columns = new Map<Stat, () => number>()
  const read = (key: Stat) => {
    let reader = columns.get(key)
    if (!reader) {
      reader = run.reader(ref('Fox', key))
      columns.set(key, reader)
    }
    return reader()
  }
  return {
    run,
    read,
    enter: (mode: Mode) => run.send('enter' + mode),
    place: (x: number, z: number) => run.send('place', { x, z }),
    move: (angle: number, walking: boolean) =>
      run.send('move', {
        heading: angle,
        x: Math.sin(angle),
        z: Math.cos(angle),
        walking: Number(walking),
      }),
    aim: (kind: Species, life: number) => {
      run.send('aim', { boss: Number(kind === 'elder'), life })
      const decision = brain.step()
      if (!decision.ok) throw new EngineFault(decision.error)
      return {
        count: run.read(ref('Archer', 'count')),
        speed: run.read(ref('Archer', 'velocity')),
        reload: run.read(ref('Archer', 'reload')),
      }
    },
    advance: (frame: number) => run.advanceToTick(Math.round((frame * 1e6) / hz)),
    send: (key: Command, amount = 1) => run.send(key, amount),
  }
}
