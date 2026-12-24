import { clamp } from './flight'
import { stream } from './spell'

// Six quiet places. Everything the ground, plants, light, air and sound need
// is a value here; the renderers only know these fields, never a place name.
export type HabitatId = 'grassland' | 'desert' | 'snowfield' | 'woodland' | 'farm' | 'riverside'
export type PropId =
  | 'tree_autumn' | 'tree_amber' | 'tree_green' | 'conifer' | 'rock' | 'rock_flat' | 'pebble'
  | 'daisy' | 'poppy' | 'cornflower' | 'reeds' | 'shrub' | 'bale' | 'fence' | 'barn' | 'log' | 'fern'
/** `field` is the combat ground: only things lower than a hoof may stand there. */
type Area = 'field' | 'rim' | 'far' | 'bank'
type Scatter = { prop: PropId; count: number; area: Area; scale: readonly [number, number]; sink?: number }
type Fixed = { prop: PropId; x: number; z: number; turn: number; scale: number }
type Hue = string
export type Habitat = {
  name: string
  note: string
  ground: { low: Hue; high: Hue; patch: Hue; mud: Hue; rough: number; grain: number; stones: number; ripples: number; sparkle: number }
  relief: number
  grass: { density: number; height: number; width: number; root: Hue; tip: Hue; dry: Hue; clumps: number }
  scatter: readonly Scatter[]
  fixed: readonly Fixed[]
  water?: { near: number; far: number; shallow: Hue; deep: Hue }
  light: { sun: Hue; power: number; height: number; angle: number; sky: Hue; bounce: Hue; ambient: number; exposure: number }
  air: { haze: Hue; near: number; far: number }
  drift: { kind: 'pollen' | 'dust' | 'snow' | 'leaves' | 'straw' | 'mist'; count: number; hue: Hue }
  wind: number
  /** How much of each trace this surface can take. */
  surface: { burn: number; frost: number; wet: number; press: number; dust: Hue }
  sound: { wind: number; water: number; birds: number; insects: number; step: 'grass' | 'sand' | 'snow' | 'leaves' | 'water' }
}
export const habitats: Record<HabitatId, Habitat> = {
  grassland: {
    name: '초원', note: '짧은 풀과 들꽃, 완만한 언덕',
    ground: { low: '#4f632f', high: '#7b8a48', patch: '#8c9256', mud: '#6f5b3c', rough: 0.95, grain: 0.5, stones: 0.06, ripples: 0, sparkle: 0 },
    relief: 1.5,
    grass: { density: 1, height: 0.27, width: 0.03, root: '#46592a', tip: '#94a659', dry: '#c0b173', clumps: 0.5 },
    scatter: [
      { prop: 'daisy', count: 46, area: 'field', scale: [0.7, 1] },
      { prop: 'cornflower', count: 24, area: 'field', scale: [0.7, 0.95] },
      { prop: 'daisy', count: 40, area: 'rim', scale: [0.9, 1.3] },
      { prop: 'poppy', count: 34, area: 'rim', scale: [0.9, 1.25] },
      { prop: 'cornflower', count: 30, area: 'rim', scale: [0.9, 1.3] },
      { prop: 'pebble', count: 34, area: 'field', scale: [0.6, 1.4] },
      { prop: 'rock', count: 7, area: 'rim', scale: [0.5, 1.2], sink: 0.1 },
      { prop: 'tree_green', count: 9, area: 'far', scale: [1.2, 1.7] },
    ],
    fixed: [],
    light: { sun: '#fff0d2', power: 3.5, height: 0.9, angle: -0.8, sky: '#bfdcff', bounce: '#8d9a58', ambient: 1.25, exposure: 1 },
    air: { haze: '#cfe2e6', near: 34, far: 120 },
    drift: { kind: 'pollen', count: 60, hue: '#fffbe2' },
    wind: 1,
    surface: { burn: 1, frost: 0.9, wet: 0.7, press: 1, dust: '#a4977a' },
    sound: { wind: 0.5, water: 0, birds: 1, insects: 0.7, step: 'grass' },
  },
  desert: {
    name: '사막', note: '모래 물결과 마른 덤불',
    ground: { low: '#cba674', high: '#e8cd9f', patch: '#dcb988', mud: '#bb935f', rough: 0.9, grain: 0.75, stones: 0.05, ripples: 1, sparkle: 0.25 },
    relief: 2.5,
    grass: { density: 0.035, height: 0.34, width: 0.022, root: '#8c7443', tip: '#d6bd7c', dry: '#c9a868', clumps: 1 },
    scatter: [
      { prop: 'shrub', count: 6, area: 'field', scale: [0.3, 0.42] },
      { prop: 'shrub', count: 26, area: 'rim', scale: [0.7, 1.35] },
      { prop: 'rock_flat', count: 12, area: 'rim', scale: [0.6, 1.5], sink: 0.12 },
      { prop: 'rock', count: 6, area: 'rim', scale: [0.6, 1.3], sink: 0.2 },
      { prop: 'pebble', count: 44, area: 'field', scale: [0.5, 1.2] },
    ],
    fixed: [],
    light: { sun: '#ffe2b4', power: 4, height: 0.74, angle: -0.95, sky: '#b9d6f5', bounce: '#d8a86c', ambient: 1.05, exposure: 0.92 },
    air: { haze: '#efd9b4', near: 26, far: 84 },
    drift: { kind: 'dust', count: 70, hue: '#f0d5a5' },
    wind: 1.25,
    surface: { burn: 0.55, frost: 0.7, wet: 0.9, press: 0.9, dust: '#e2bf8b' },
    sound: { wind: 0.9, water: 0, birds: 0, insects: 0.25, step: 'sand' },
  },
  snowfield: {
    name: '설원', note: '부드러운 눈과 차가운 빛',
    ground: { low: '#cdd9e8', high: '#f4f7fb', patch: '#e2eaf3', mud: '#bcc9d8', rough: 0.72, grain: 0.35, stones: 0.02, ripples: 0.3, sparkle: 1 },
    relief: 1.9,
    grass: { density: 0.03, height: 0.3, width: 0.022, root: '#a39a7c', tip: '#ddd6bf', dry: '#c7bd9c', clumps: 1 },
    scatter: [
      { prop: 'conifer', count: 22, area: 'far', scale: [0.9, 1.5] },
      { prop: 'conifer', count: 6, area: 'rim', scale: [0.4, 0.7] },
      { prop: 'rock', count: 9, area: 'rim', scale: [0.5, 1.1], sink: 0.3 },
      { prop: 'shrub', count: 8, area: 'rim', scale: [0.5, 0.8] },
    ],
    fixed: [],
    light: { sun: '#ffe9cf', power: 2.9, height: 0.55, angle: -0.95, sky: '#a9c8f2', bounce: '#c3d6ee', ambient: 1.35, exposure: 0.86 },
    air: { haze: '#dbe7f3', near: 22, far: 74 },
    drift: { kind: 'snow', count: 240, hue: '#ffffff' },
    wind: 0.7,
    surface: { burn: 0.5, frost: 1, wet: 0.55, press: 1, dust: '#f3f7fc' },
    sound: { wind: 0.8, water: 0, birds: 0.12, insects: 0, step: 'snow' },
  },
  woodland: {
    name: '가을 숲', note: '낙엽 위로 드는 늦은 오후의 햇빛',
    ground: { low: '#6a5238', high: '#94764d', patch: '#a4804a', mud: '#5b4430', rough: 0.95, grain: 0.7, stones: 0.05, ripples: 0, sparkle: 0 },
    relief: 1.2,
    grass: { density: 0.3, height: 0.2, width: 0.028, root: '#5d5a28', tip: '#b19a48', dry: '#c58a3c', clumps: 1 },
    scatter: [
      { prop: 'tree_autumn', count: 13, area: 'far', scale: [1.05, 1.6] },
      { prop: 'tree_amber', count: 11, area: 'far', scale: [1, 1.5] },
      { prop: 'fern', count: 16, area: 'rim', scale: [0.6, 1.1] },
      { prop: 'log', count: 3, area: 'rim', scale: [0.8, 1.3] },
      { prop: 'rock', count: 6, area: 'rim', scale: [0.4, 0.8], sink: 0.12 },
      { prop: 'pebble', count: 20, area: 'field', scale: [0.6, 1.3] },
    ],
    fixed: [],
    light: { sun: '#ffd29a', power: 4, height: 0.6, angle: -1.05, sky: '#c4d2ea', bounce: '#b98a52', ambient: 1.05, exposure: 1 },
    air: { haze: '#ecd3ab', near: 28, far: 90 },
    drift: { kind: 'leaves', count: 70, hue: '#cf7a2c' },
    wind: 0.8,
    surface: { burn: 1, frost: 0.8, wet: 0.8, press: 0.8, dust: '#a98556' },
    sound: { wind: 0.65, water: 0, birds: 0.7, insects: 0.2, step: 'leaves' },
  },
  farm: {
    name: '목장', note: '나무 울타리와 건초, 작은 헛간',
    ground: { low: '#5b7233', high: '#93a04a', patch: '#a88a55', mud: '#8b6c47', rough: 0.95, grain: 0.6, stones: 0.04, ripples: 0, sparkle: 0 },
    relief: 0.7,
    grass: { density: 0.8, height: 0.2, width: 0.03, root: '#48622a', tip: '#a8b758', dry: '#cdb56a', clumps: 0.7 },
    scatter: [
      { prop: 'bale', count: 6, area: 'rim', scale: [0.85, 1.05] },
      { prop: 'daisy', count: 36, area: 'rim', scale: [0.8, 1.2] },
      { prop: 'poppy', count: 14, area: 'rim', scale: [0.8, 1.1] },
      { prop: 'daisy', count: 18, area: 'field', scale: [0.6, 0.85] },
      { prop: 'pebble', count: 24, area: 'field', scale: [0.6, 1.2] },
      { prop: 'tree_green', count: 7, area: 'far', scale: [1.2, 1.6] },
    ],
    fixed: [
      { prop: 'barn', x: -9.5, z: -12.6, turn: 0.42, scale: 1.55 },
      ...Array.from({ length: 13 }, (_, i) => ({ prop: 'fence' as const, x: -15.6 + i * 2.4 + 1.2, z: -8.3, turn: 0, scale: 1 })),
      ...Array.from({ length: 5 }, (_, i) => ({ prop: 'fence' as const, x: -15.6, z: -7.1 + i * 2.4, turn: Math.PI / 2, scale: 1 })),
    ],
    light: { sun: '#ffe9c2', power: 3.7, height: 0.8, angle: -0.9, sky: '#bcd9fb', bounce: '#9a9458', ambient: 1.2, exposure: 1 },
    air: { haze: '#d8e4df', near: 34, far: 120 },
    drift: { kind: 'straw', count: 46, hue: '#e6c778' },
    wind: 0.9,
    surface: { burn: 1, frost: 0.9, wet: 0.8, press: 1, dust: '#b69a6c' },
    sound: { wind: 0.4, water: 0, birds: 0.9, insects: 0.5, step: 'grass' },
  },
  riverside: {
    name: '강변', note: '얕은 물과 자갈, 갈대',
    ground: { low: '#6d7a45', high: '#9aa05d', patch: '#a89b7c', mud: '#8a7c60', rough: 0.86, grain: 0.5, stones: 0.9, ripples: 0, sparkle: 0 },
    relief: 1.1,
    grass: { density: 0.55, height: 0.24, width: 0.03, root: '#46602c', tip: '#9db35a', dry: '#b8ae6a', clumps: 1 },
    scatter: [
      { prop: 'reeds', count: 34, area: 'bank', scale: [0.8, 1.25] },
      { prop: 'rock_flat', count: 14, area: 'bank', scale: [0.5, 1.1], sink: 0.08 },
      { prop: 'pebble', count: 110, area: 'field', scale: [0.6, 1.9] },
      { prop: 'cornflower', count: 20, area: 'rim', scale: [0.9, 1.2] },
      { prop: 'tree_green', count: 8, area: 'far', scale: [1.1, 1.6] },
      { prop: 'rock', count: 6, area: 'rim', scale: [0.5, 1], sink: 0.14 },
    ],
    fixed: [],
    water: { near: -3.7, far: -10.4, shallow: '#8fb7a4', deep: '#3f7f86' },
    light: { sun: '#fff2dc', power: 3.4, height: 0.84, angle: -0.85, sky: '#b8d8f6', bounce: '#8e9a70', ambient: 1.25, exposure: 1 },
    air: { haze: '#d3e4e8', near: 30, far: 104 },
    drift: { kind: 'mist', count: 34, hue: '#ffffff' },
    wind: 0.75,
    surface: { burn: 0.75, frost: 1, wet: 1, press: 0.8, dust: '#b8ad92' },
    sound: { wind: 0.35, water: 1, birds: 0.8, insects: 0.4, step: 'water' },
  },
}
export const places = Object.keys(habitats) as HabitatId[]
export const stay = 3
/** The herds move on every few rounds. A preference pins one place. */
export const habitatFor = (round: number, chosen?: HabitatId) =>
  chosen ?? places[Math.floor((round - 1) / stay) % places.length]

const fract = (x: number) => x - Math.floor(x)
const lattice = (x: number, z: number) => fract(Math.sin(x * 127.1 + z * 311.7) * 43758.5453)
export function noise(x: number, z: number) {
  const i = Math.floor(x), j = Math.floor(z)
  const u = x - i, v = z - j
  const a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v)
  const top = lattice(i, j) * (1 - a) + lattice(i + 1, j) * a
  return top * (1 - b) + (lattice(i, j + 1) * (1 - a) + lattice(i + 1, j + 1) * a) * b
}
const ease = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
/** 0 on the combat ground, 1 well outside it. */
export const outside = (x: number, z: number) => ease(0, 9, Math.max(Math.abs(x) - 11.6, Math.abs(z) - 6.4))
export const shore = (x: number) => 0.55 * Math.sin(x * 0.31) + 0.3 * Math.sin(x * 0.83 + 1)
export function height({ relief, water }: Habitat, x: number, z: number) {
  const hills = noise(x * 0.075 + 4, z * 0.075) * 0.75 + noise(x * 0.17, z * 0.17 + 9) * 0.25
  let y = outside(x, z) * relief * (0.12 + hills * 1.5) * (1 + Math.max(0, -z - 6) * 0.045)
  if (water) {
    const edge = water.near + shore(x)
    const away = water.far + shore(x + 7) * 1.4
    const wet = ease(edge + 0.5, edge - 1.4, z) * ease(away - 0.8, away + 1.6, z)
    y = y * (1 - ease(edge + 3, edge, z) * ease(away - 5, away, z)) - wet * (0.05 + 0.42 * ease(edge - 1.2, edge - 4, z))
  }
  return y
}
export const waterLevel = -0.012

export type Placement = { prop: PropId; x: number; y: number; z: number; turn: number; scale: number }
const tall = new Set<PropId>(['tree_autumn', 'tree_amber', 'tree_green', 'conifer', 'barn', 'bale', 'reeds', 'fence', 'shrub', 'rock'])
/** Where each thing stands. Tall ones never come between the camera and the herds. */
export function layout(id: HabitatId, share = 1): Placement[] {
  const place = habitats[id]
  const out: Placement[] = []
  const add = (prop: PropId, x: number, z: number, turn: number, scale: number, sink = 0) =>
    out.push({ prop, x, z, y: height(place, x, z) - sink * scale, turn, scale })
  for (const f of place.fixed) add(f.prop, f.x, f.z, f.turn, f.scale)
  for (const [index, rule] of place.scatter.entries()) {
    const dice = stream(41, id, rule.prop, index)
    const roll = (a: number, b: number) => a + ((b - a) * dice.integer(4096)) / 4095
    const wanted = Math.max(1, Math.round(rule.count * (rule.area === 'far' ? 1 : share)))
    for (let made = 0, tries = 0; made < wanted && tries < wanted * 30; tries++) {
      let x = 0, z = 0
      if (rule.area === 'field') [x, z] = [roll(-11.4, 11.4), roll(-6, 6.2)]
      else if (rule.area === 'rim') [x, z] = [roll(-17, 17), roll(-13, 10)]
      else if (rule.area === 'far') [x, z] = [roll(-30, 26), roll(-27, 3)]
      else {
        x = roll(-17, 17)
        const far = place.water!.far + shore(x + 7) * 1.4
        z = dice.integer(3) ? far + roll(-1.4, 0.7) : place.water!.near + shore(x) + roll(-0.7, 0.2)
        if (Math.abs(x) < 11.8 && z > -5.6) continue
      }
      const free = rule.area === 'rim' ? Math.max(Math.abs(x) - 12, Math.abs(z) - 6.7) : 1
      if (free < 0) continue
      if (rule.area === 'far' && Math.max(Math.abs(x) - 14, Math.abs(z) - 9.8) < 0) continue
      // The camera looks from the near right corner.
      if (tall.has(rule.prop) && rule.area !== 'field' && x * 0.36 + z * 0.93 > 5) continue
      if (place.water && rule.area !== 'bank') {
        const edge = place.water.near + shore(x)
        if (z < edge + 0.3 && z > place.water.far + shore(x + 7) * 1.4 - 1) continue
      }
      const scale = roll(...rule.scale)
      const gap = tall.has(rule.prop) && rule.area !== 'bank' ? 1.5 : 0.28
      if (out.some((p) => Math.hypot(p.x - x, p.z - z) < (tall.has(p.prop) ? gap * p.scale : 0.25))) continue
      add(rule.prop, x, z, roll(0, 6.283), scale, rule.sink)
      made++
    }
  }
  return out
}
