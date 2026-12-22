import {
  defense,
  open,
  forecast,
  type Defense,
  type Forecast,
  type Order as Command,
  type Pulse as Notice,
} from '@everlight/compose/defense'
import { loadout } from './abilities'
import {
  beacon,
  channels,
  reefs,
  hulls,
  emplacements,
  watches,
  horizon,
  stepSeconds,
  returnSeconds,
} from './content'
export { Return, Ring } from './abilities'

const config = {
  id: 'Harbor',
  seed: 73,
  interval: Math.round(stepSeconds * 1e6),
  limits: { seed: 999999, units: 256 },
  keys: {
    units: 'fleet',
    species: 'hull',
    wave: 'watch',
    uses: 'bells',
    running: 'sailing',
    cast: 'ring',
  } as const,
  events: { start: 'launch', warning: 'brace', defeat: 'sink', breach: 'arrival', reward: 'harvest' },
  base: { id: 'Beacon', attributes: 'Lantern', health: 8, position: beacon },
  routes: channels,
  sites: reefs,
  units: hulls,
  towers: emplacements,
  waves: watches,
  attributes: {
    route: 'Current',
    unit: 'Hull',
    armor: 'Plate',
    velocity: 'Flow',
    auraTag: 'Lens.Active',
  },
  economy: {
    currency: 'Silver',
    balance: 98,
    energy: 'Echo',
    initial: 3,
    capacity: 6,
    refund: 0.65,
    receipt: 'Harbor.Paid',
  },
  combat: { warning: 0.82, minDamage: 1 },
  schedule: {
    scales: [0.9, 1, 1.1],
    swap: { pair: ['north', 'south'], seedFactor: 11, waveFactor: 7, modulus: 5, threshold: 3 },
  },
  rewards: { everyKills: 5, waveFunds: 18, waveEnergy: 1 },
  labels: {
    invalid: '명령 형식이 올바르지 않습니다',
    terminal: '이미 끝난 항해입니다',
    waiting: '함대가 진입하면 종을 울릴 수 있어요',
    empty: '이 물길에는 배가 없어요',
    locked: '종이 아직 울리고 있어요',
    blocked: '종을 울릴 수 없어요',
    occupied: '이미 건물이 있어요',
    missing: '이미 사라진 건물입니다',
    maxed: '최고 단계입니다',
    passive: '집광경은 포대를 지원합니다',
    denied: '구매할 수 없어요',
    energy: ['종소리 ', '개가 필요해요'],
    funds: ['은화 ', '개 부족'],
  },
} satisfies Defense

export const game = defense(config, loadout)
export const { book, options, plan, abilities, rules, program, compile: compileHarbor } = game
export type Order = Command<typeof config>
export type Pulse = Notice<typeof config>

export function harbor(snapshot?: unknown, seed = config.seed, compiled = plan) {
  const h = open(game, upgradeSave(snapshot), seed, compiled)
  return Object.assign(h, { light: h.base, ring: h.cast })
}
export type Harbor = ReturnType<typeof harbor>
export type Projection = Omit<Forecast, 'paths' | 'energy'> & {
  landfalls?: Forecast['paths']
  echo?: number
}
export function preview(h: Harbor, o: Order): Projection {
  const { paths, energy, ...rest } = forecast(h, o, horizon * returnSeconds)
  return paths ? { ...rest, landfalls: paths, echo: energy } : rest
}

// Recognize the exact serialized release of the old static rules (f9e4aa14).
// This is a format discriminator. The engine still validates the run and GAS.
function previousProgram(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('data' in value) ||
    !value.data ||
    typeof value.data !== 'object' ||
    !('hulls' in value.data)
  )
    return false
  const text = JSON.stringify(value)
  if (text?.length !== 68671) return false
  let a = 0,
    b = 0
  for (let i = 0; i < text.length; i++) {
    a = (Math.imul(31, a) + text.charCodeAt(i)) >>> 0
    b = (Math.imul(131, b) + text.charCodeAt(i)) >>> 0
  }
  return a === 2967248721 && b === 3849537109
}

export function upgradeSave(snapshot: unknown): unknown {
  if (!snapshot || typeof snapshot !== 'object' || !('game' in snapshot)) return snapshot
  const game = snapshot.game
  if (!game || typeof game !== 'object' || !('processors' in game) || !Array.isArray(game.processors))
    return snapshot
  const saved = game.processors.find((p) => p?.id === book.id)
  const params = saved?.parameters
  if (!params) return snapshot
  const legacy = Object.hasOwn(params, 'phase')
  if (!legacy && !previousProgram(params.program)) return snapshot
  const processors = game.processors.map((p) =>
    p === saved
      ? { ...p, parameters: legacy ? { initial: params, program } : { ...params, program } }
      : p,
  )
  return { ...snapshot, game: { ...game, processors } }
}
