import { z } from 'zod'
import { records } from '../../src/engine/composition/index'
import { field as formation, forestRules, forestOptions } from './combat'
import {
  add,
  atLeast,
  bounds,
  compileGame,
  component,
  compose,
  derive,
  entity,
  event,
  game,
  guard,
  increment,
  maximum,
  minimum,
  multiply,
  payload,
  ref,
  set,
  when,
} from '../../src/engine/composition/index'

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
export const tick = 1 / 60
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
  when(event('hurt'), set('hp', maximum(0, add(ref('hp'), multiply(-1, payload()))))),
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
          atLeast(ref('xp'), ref('cost')),
          increment('xp', multiply(-1, ref('cost'))),
          increment('level', 1),
          increment(k, 1),
        ),
      ),
    ),
  ),
)
const gauge = z.number()
export const guardian = records(
  'Guardian',
  1,
  z.strictObject({
    hero: z.strictObject({
      x: gauge,
      z: gauge,
      angle: gauge,
      walking: z.boolean(),
      immune: gauge,
      dash: gauge,
      cooldown: gauge,
    }),
    mode: z.enum(['ready', 'play', 'pause', 'choose', 'victory', 'loss']),
    frame: z.int().nonnegative(),
    rerolls: gauge,
    round: gauge,
    vacuum: gauge,
    shock: gauge,
    frost: gauge,
    meteor: gauge,
    ward: gauge,
    blocked: z.boolean(),
    streak: gauge,
    streakTime: gauge,
    fire: gauge,
    pulse: gauge,
  }),
)
const initial = guardian.declare({
  hero: { x: 0, z: 0, angle: 0.34, walking: false, immune: 0, dash: 0, cooldown: 0 },
  mode: 'ready',
  frame: 0,
  rerolls: 1,
  round: 0,
  vacuum: 0,
  shock: 0,
  frost: 0,
  meteor: 0,
  ward: 0,
  blocked: false,
  streak: 0,
  streakTime: 0,
  fire: 0,
  pulse: 1,
})
export const foxOptions = { processors: [...forestOptions.processors, guardian] }
export const plan = compileGame(
  game(entity('Fox', health, progression), forestRules, formation(shrines), initial),
  foxOptions,
)
export function heroStats(run = plan.create()) {
  const read = (key: Skill | 'hp' | 'capacity' | 'xp' | 'level' | 'kills' | 'cost') =>
    run.read(ref('Fox', key))
  return {
    run,
    read,
    send: (key: 'hurt' | 'heal' | 'defeat' | 'collect' | `learn${Skill}`, amount = 1) =>
      run.send(key, amount),
  }
}
