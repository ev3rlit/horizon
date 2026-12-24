import type { HabitatId } from './habitats'
import { species, type SpeciesId } from './species'

// Field guide pictures. A plate is data: a place, perhaps an animal, and the
// marks a naturalist would draw around it. The animals are photographs taken
// from the game's own models, so a new coat needs no new picture.
type Hue = keyof typeof hues
const hues = {
  fire: '#f0641e', ice: '#36a9dd', bolt: '#5b6ff0', venom: '#7da61f', gravity: '#7a55e0', light: '#e8a81c', wind: '#2fae8c',
  dawn: '#2583e0', life: '#4d9c45', stone: '#7b7f7a', ink: '#33413a', white: '#ffffff',
}
const n = (x: number) => String(Math.round(x * 10) / 10)
const line = (d: string, c: string, w = 3, more = '') =>
  `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${more}/>`
const fill = (d: string, c: string, a = 1) => `<path d="${d}" fill="${c}" opacity="${a}"/>`
const dot = (x: number, y: number, r: number, c: string, a = 1) => `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="${c}" opacity="${a}"/>`
const ring = (x: number, y: number, r: number, c: string, w = 2.5, a = 1) =>
  `<circle cx="${n(x)}" cy="${n(y)}" r="${n(r)}" fill="none" stroke="${c}" stroke-width="${w}" opacity="${a}"/>`
const row = <T>(count: number, make: (i: number) => T) => Array.from({ length: count }, (_, i) => make(i))
const arrow = (d: string, x: number, y: number, a: number, c: string, w = 3.5) =>
  line(d, c, w) + `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(a)})">${line('M-7 -6 L0 0 L-7 6', c, w)}</g>`
/** Light with a white core, on any background. */
const ray = (d: string, c: string, w = 9) => line(d, c, w, 'opacity=".34"') + line(d, c, w * 0.55) + line(d, '#fff', w * 0.2)
const zig = (x: number, y: number, s: number, c: string) => {
  const d = `M${n(x + 5 * s)} ${n(y - 22 * s)} L${n(x - 8 * s)} ${n(y + 3 * s)} L${n(x - 1 * s)} ${n(y + 3 * s)} L${n(x - 6 * s)} ${n(y + 23 * s)} L${n(x + 9 * s)} ${n(y - 5 * s)} L${n(x + 2 * s)} ${n(y - 5 * s)} Z`
  return `<path d="${d}" fill="${c}" stroke="#fff" stroke-width="2.4" stroke-linejoin="round" paint-order="stroke"/>`
}
const heart = (x: number, y: number, s: number, c: string) =>
  `<path transform="translate(${n(x)} ${n(y)}) scale(${n(s)})" d="M0 9 C-14 0 -10 -10 -4 -9 C-1 -8.6 0 -6 0 -5 C0 -6 1 -8.6 4 -9 C10 -10 14 0 0 9Z" fill="${c}" stroke="#fff" stroke-width="2" paint-order="stroke"/>`
const flame = (x: number, y: number, s: number) =>
  `<g transform="translate(${n(x)} ${n(y)}) scale(${n(s)})"><path d="M0 14 C-13 14 -14 1 -7 -6 C-6 -1 -3 -2 -3 -6 C-3 -13 2 -17 5 -20 C5 -12 13 -8 12 3 C12 10 7 14 0 14Z" fill="#f0641e" stroke="#fff" stroke-width="2" paint-order="stroke"/><path d="M1 13 C-6 13 -6 5 -1 0 C0 4 3 2 4 -3 C8 3 9 13 1 13Z" fill="#ffd05a"/></g>`
const flake = (x: number, y: number, s: number, c: string) =>
  row(3, (i) => `<g transform="translate(${n(x)} ${n(y)}) rotate(${i * 60}) scale(${n(s)})">${line('M0 -11 V11 M-3 -8 L0 -5 L3 -8 M-3 8 L0 5 L3 8', '#fff', 4.4)}${line('M0 -11 V11 M-3 -8 L0 -5 L3 -8 M-3 8 L0 5 L3 8', c, 2.1)}</g>`).join('')
const stone = (x: number, y: number, w: number, h: number, c = '#8d8f8a') =>
  `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(w)}" ry="${n(h)}" fill="${c}"/><ellipse cx="${n(x - w * 0.16)}" cy="${n(y - h * 0.3)}" rx="${n(w * 0.66)}" ry="${n(h * 0.45)}" fill="#fff" opacity=".28"/>`
const cloud = (x: number, y: number, s: number, c: string, a = 1) =>
  `<g transform="translate(${n(x)} ${n(y)}) scale(${n(s)})" opacity="${a}"><path d="M-20 8 a9 9 0 0 1 2 -17 a13 13 0 0 1 24 -3 a10 10 0 0 1 13 20Z" fill="${c}"/></g>`
const clock = (x: number, y: number, r: number, c: string, at = 60) =>
  dot(x, y, r, '#fff', 0.94) + ring(x, y, r, c, 2.6) + line(`M${n(x)} ${n(y)} V${n(y - r * 0.62)} M${n(x)} ${n(y)} l${n(r * 0.5 * Math.sin((at * Math.PI) / 180))} ${n(-r * 0.5 * Math.cos((at * Math.PI) / 180))}`, c, 2.4)
const plus = (x: number, y: number, s: number, c: string) => line(`M${n(x - s)} ${n(y)} h${n(2 * s)} M${n(x)} ${n(y - s)} v${n(2 * s)}`, '#fff', s + 2.4) + line(`M${n(x - s)} ${n(y)} h${n(2 * s)} M${n(x)} ${n(y - s)} v${n(2 * s)}`, c, s * 0.72)
const spiral = (x: number, y: number, r: number, c: string, turns = 2.4, w = 3) =>
  line(row(46, (i) => { const t = i / 45, a = t * turns * 6.283; return (i ? 'L' : 'M') + n(x + Math.cos(a) * r * t) + ' ' + n(y + Math.sin(a) * r * t * 0.72) }).join(''), c, w)

// Everything a plate may show. Parameters come from the table below.
const marks: Record<string, (c: string, k: number) => string> = {
  beam: (c, k) => row(k, (i) => ray(`M92 ${n(58 + i * 2)} L164 ${n(k === 1 ? 30 : 8 + i * (62 / (k - 1)))}`, c, k > 1 ? 7 : 12)).join('') + dot(92, 59, 6, '#fff'),
  ball: (c, k) => dot(124, 38, 13 * k, c, 0.28) + dot(124, 38, 9 * k, c) + dot(121 - k, 35 - k, 3.4 * k, '#fff', 0.85),
  shot: (c, k) => row(k, (i) => ray(`M${n(100 + i * 6)} ${n(62 - i * 19)} l24 -8`, c, 7) + dot(126 + i * 6, 53 - i * 19, 5.5, '#fff')).join(''),
  fan: (c, k) => row(k, (i) => { const a = ((i / (k - 1)) * 1.7 - 1.15); return ray(`M${n(92 + 14 * Math.cos(a))} ${n(58 + 14 * Math.sin(a))} L${n(92 + 44 * Math.cos(a))} ${n(58 + 44 * Math.sin(a))}`, c, 5) }).join(''),
  split: (c, k) => ray('M72 30 H98', c, 8) + row(k, (i) => { const y = 8 + (i * 46) / (k - 1); return ray(`M100 30 L136 ${n(y)}`, c, 6) + dot(138, y, 5, c) }).join('') + dot(99, 30, 6, '#fff'),
  field: (c) => `<g opacity=".95"><ellipse cx="80" cy="104" rx="66" ry="15" fill="${c}" opacity=".26"/><ellipse cx="80" cy="104" rx="66" ry="15" fill="none" stroke="${c}" stroke-width="3"/><ellipse cx="80" cy="104" rx="42" ry="9" fill="none" stroke="#fff" stroke-width="2" opacity=".8"/></g>`,
  dome: (c, k) => `<circle cx="80" cy="70" r="${n(50 * k)}" fill="${c}" opacity=".16"/>` + ring(80, 70, 50 * k, c, 3) + ring(80, 70, 47 * k, '#fff', 1.6, 0.8) + line(`M${n(80 - 36 * k)} ${n(70 - 26 * k)} A${n(44 * k)} ${n(44 * k)} 0 0 1 ${n(80 - 12 * k)} ${n(70 - 41 * k)}`, '#fff', 4),
  crack: (c) => line('M112 26 L104 42 L116 52 L106 70', '#fff', 5) + line('M112 26 L104 42 L116 52 L106 70', c, 2.4) + row(4, (i) => fill(`M${124 + i * 7} ${26 + i * 13} l7 3 l-5 6Z`, c, 0.8)).join(''),
  shock: (c) => row(3, (i) => line(`M${n(112 + i * 11)} ${n(30 - i * 5)} Q${n(126 + i * 13)} 54 ${n(112 + i * 11)} ${n(78 + i * 5)}`, i % 2 ? '#fff' : c, 4 - i * 0.6)).join(''),
  bolts: (c, k) => row(k, (i) => zig(k === 1 ? 126 : 30 + (i * 100) / (k - 1), k === 1 ? 40 : 30 + (i % 2) * 14, k === 1 ? 1.15 : 0.8, c)).join(''),
  arc: (c) => ray('M30 34 L52 24 L66 38 L88 18 L104 34 L130 24', c, 6) + dot(30, 34, 6, c) + dot(130, 24, 6, c),
  link: (c) => line('M22 40 Q80 -4 138 40', '#fff', 6) + line('M22 40 Q80 -4 138 40', c, 3, 'stroke-dasharray="2 7"') + ring(22, 42, 7, c, 3) + ring(138, 42, 7, c, 3),
  fire: (_, k) => row(k, (i) => flame(k === 1 ? 126 : 34 + (i * 92) / (k - 1), k === 1 ? 40 : 92, k === 1 ? 1.35 : 0.9)).join(''),
  meteor: () => fill('M88 34 L150 -14 L160 6 L104 44Z', '#ffb35c', 0.7) + fill('M94 36 L150 0 L152 12 L104 42Z', '#ff7a2a', 0.85) + stone(94, 40, 14, 12, '#6d564b') + dot(90, 44, 4, '#ffb35c'),
  frost: (c, k) => row(k, (i) => flake(k === 1 ? 126 : 28 + (i * 104) / (k - 1), k === 1 ? 38 : 28 + (i % 2) * 16, k === 1 ? 1.5 : 0.9, c)).join(''),
  ice: (c) => fill('M14 104 Q80 88 146 104 Q120 116 80 116 Q36 116 14 104Z', '#dff2fb', 0.95) + line('M50 106 L74 101 L88 109 L112 102', c, 1.8),
  drops: (c, k) => row(k, (i) => `<path d="M${n(28 + i * (104 / Math.max(1, k - 1)))} ${n(26 + (i % 2) * 14)} c-7 9 -6 15 0 15 c6 0 7 -6 0 -15Z" fill="${c}" stroke="#fff" stroke-width="2" paint-order="stroke"/>`).join(''),
  water: (c) => row(3, (i) => `<ellipse cx="80" cy="104" rx="${26 + i * 20}" ry="${6 + i * 4}" fill="none" stroke="${i % 2 ? '#fff' : c}" stroke-width="2.6"/>`).join(''),
  pull: (c) => spiral(126, 40, 23, c) + dot(126, 40, 6, '#241c3a'),
  sun: () => dot(128, 30, 12, '#ffcf4a') + row(8, (i) => { const a = (i / 8) * 6.283; return line(`M${n(128 + Math.cos(a) * 17)} ${n(30 + Math.sin(a) * 17)} L${n(128 + Math.cos(a) * 23)} ${n(30 + Math.sin(a) * 23)}`, '#ffcf4a', 3.4) }).join(''),
  wind: (c) => ['M16 30 H84 Q98 30 96 20 Q92 12 84 18', 'M34 44 H122 Q138 44 136 32 Q131 23 122 30', 'M20 58 H60'].map((d) => line(d, '#fff', 6) + line(d, c, 3)).join(''),
  fog: () => cloud(30, 76, 1.4, '#fff', 0.8) + cloud(128, 84, 1.6, '#fff', 0.85) + cloud(78, 102, 1.8, '#fff', 0.7),
  storm: () => cloud(80, 24, 1.9, '#6d7a86') + cloud(112, 28, 1.2, '#87939d'),
  stones: () => stone(128, 102, 20, 8) + stone(127, 89, 16, 6.6, '#a3a198') + stone(129, 78, 12, 5.4) + stone(127, 69, 8.5, 4.2, '#b2aa9b'),
  heart: (c, k) => row(k, (i) => heart(126 + (i % 2) * 14 - i * 5, 32 + i * 20, 1.25 - i * 0.22, c)).join(''),
  plus: (c, k) => row(k, (i) => plus(126 + (i % 2) * 14, 28 + i * 20, 7 - i, c)).join(''),
  up: (c, k) => row(k, (i) => arrow(`M${n(118 + i * 15)} 60 V${n(26 + i * 6)}`, 118 + i * 15, 24 + i * 6, -90, c, 4.5)).join(''),
  fast: (c) => row(3, (i) => line(`M${n(108 + i * 13)} 28 l12 12 l-12 12`, c, 4.6)).join(''),
  slow: (c) => clock(126, 36, 15, c, 120),
  clock: (c) => clock(126, 36, 15, c),
  again: (c) => arrow('M141 34 A17 17 0 1 0 138 50', 139, 51, 125, c, 4),
  echo: (c) => row(3, (i) => line(`M${n(104 + i * 11)} ${n(44 - i * 8)} A${12 + i * 9} ${12 + i * 9} 0 0 1 ${n(104 + i * 11)} ${n(64 + i * 8)}`, c, 4, `opacity="${n(1 - i * 0.25)}"`)).join(''),
  curve: (c) => arrow('M26 58 Q60 2 134 26', 135, 26, 22, c, 4.5),
  seek: (c) => arrow('M20 24 C60 6 84 50 116 38', 117, 38, -12, c, 4) + ring(134, 34, 11, c, 3) + dot(134, 34, 3, c),
  bounce: (c) => line('M12 14 H148', '#fff', 5) + arrow('M18 48 L56 18 L96 50 L136 22', 137, 21, -36, c, 4.5),
  spiral: (c) => spiral(80, 32, 32, c, 3, 4),
  wave: (c) => arrow('M14 34 Q30 6 46 34 T78 34 T110 34 L132 30', 134, 30, -8, c, 4.5),
  back: (c) => arrow('M40 40 H112 A13 13 0 0 0 112 14 H62', 60, 14, 180, c, 4.5),
  through: (c) => row(3, (i) => ring(52 + i * 28, 32, 10, '#fff', 4) + ring(52 + i * 28, 32, 10, c, 2, 0.8)).join('') + arrow('M18 32 H140', 142, 32, 0, c, 4.5),
  drain: (c) => arrow('M146 20 Q112 14 100 48', 100, 50, 108, c, 4) + heart(126, 48, 0.9, c),
  lens: (c) => `<ellipse cx="122" cy="46" rx="11" ry="30" fill="${c}" opacity=".3"/><ellipse cx="122" cy="46" rx="11" ry="30" fill="none" stroke="${c}" stroke-width="3"/>` + ray('M92 50 L118 47', c, 4) + ray('M124 47 L158 40', c, 11),
  prism: () => fill('M112 70 L128 24 L144 70Z', '#fff', 0.72) + line('M112 70 L128 24 L144 70Z', '#33413a', 2.4) + ray('M92 54 L120 48', '#ffffff', 5) + ['#f0641e', '#e8a81c', '#2fae8c', '#5b6ff0'].map((c, i) => line(`M136 ${46 + i * 4} L162 ${36 + i * 13}`, c, 4)).join(''),
  mirror: (c) => line('M126 14 V80', '#fff', 8) + line('M126 14 V80', c, 3) + arrow('M156 26 L128 46 L156 66', 157, 67, 36, c, 4),
  bend: (c) => row(3, (i) => line(`M${116 + i * 9} 14 q9 16 0 32 t0 32`, i % 2 ? '#fff' : c, 3.4)).join(''),
  void: (c) => `<ellipse cx="80" cy="64" rx="64" ry="50" fill="#dfe5ee" opacity=".4"/><ellipse cx="80" cy="64" rx="64" ry="50" fill="none" stroke="${c}" stroke-width="2.4" stroke-dasharray="3 7"/>`,
  poles: (c) => row(2, (i) => line(`M${i ? 144 : 16} 20 V104`, c, 4) + dot(i ? 144 : 16, 20, 6, c)).join('') + ray('M16 34 L42 26 L62 40 L88 22 L112 38 L144 30', c, 5),
  fluff: (c) => row(12, (i) => { const a = (i / 12) * 6.283; return line(`M${n(80 + Math.cos(a) * 46)} ${n(66 + Math.sin(a) * 44)} L${n(80 + Math.cos(a) * 56)} ${n(66 + Math.sin(a) * 54)}`, c, 4) }).join(''),
  chew: (c) => row(3, (i) => dot(108 + i * 12, 58 - i * 11, 3.5 + i * 2.2, '#fff') + ring(108 + i * 12, 58 - i * 11, 3.5 + i * 2.2, c, 2)).join(''),
  still: (c) => dot(127, 36, 15, '#fff', 0.94) + ring(127, 36, 15, c, 2.6) + fill('M121 29 h4 v14 h-4Z M129 29 h4 v14 h-4Z', c),
  one: (c) => dot(127, 36, 16, c) + `<text x="127" y="43" text-anchor="middle" font-size="20" font-weight="800" fill="#fff">1</text>`,
  steps: (c) => row(4, (i) => `<ellipse cx="${n(26 + i * 34)}" cy="${n(108 - (i % 2) * 8)}" rx="6" ry="4" fill="${c}"/>`).join(''),
  dice: (c) => `<rect x="112" y="20" width="32" height="32" rx="8" fill="#fff" stroke="${c}" stroke-width="3"/>` + [[121, 29], [135, 29], [128, 36], [121, 43], [135, 43]].map(([x, y]) => dot(x, y, 2.6, c)).join(''),
  press: (c) => arrow('M154 38 H140', 139, 38, 180, c, 4) + arrow('M98 38 H112', 113, 38, 0, c, 4) + dot(126, 38, 8, c),
  tank: (c, k) => `<rect x="116" y="18" width="22" height="46" rx="7" fill="#fff" opacity=".94"/><rect x="119" y="${n(61 - 40 * k)}" width="16" height="${n(40 * k)}" rx="4" fill="${c}"/><rect x="116" y="18" width="22" height="46" rx="7" fill="none" stroke="${c}" stroke-width="2.6"/>`,
  no: (c) => ring(127, 36, 15, '#fff', 7) + ring(127, 36, 15, c, 3.6) + line('M117 46 L137 26', c, 3.6),
  cards: (c, k) => row(k, (i) => `<g transform="translate(${n(80 + (i - (k - 1) / 2) * 30)} 58) rotate(${n((i - (k - 1) / 2) * 9)})"><rect x="-19" y="-27" width="38" height="54" rx="6" fill="#fff" stroke="${c}" stroke-width="2.6"/><rect x="-13" y="-21" width="26" height="22" rx="3" fill="${c}" opacity=".35"/><path d="M-13 8 H13 M-13 15 H5" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/></g>`).join(''),
  tick: (c) => dot(116, 34, 13, c) + line('M110 34 l4.5 5 l8 -10', '#fff', 3.4),
  round: (c) => arrow('M116 30 A40 40 0 1 0 118 82', 119, 82, 130, c, 5),
}

// place · animal and coat · marks (name.hue.amount)
const table: Record<string, string> = {
  fire: 'woodland - fire.fire.3', ice: 'snowfield - frost.ice.3', bolt: 'riverside - bolts.bolt.3', venom: 'grassland - drops.venom.4',
  gravity: 'desert - spiral.gravity', light: 'farm - sun beam.light.1', wind: 'grassland - wind.wind',
  recruit: 'grassland deer0 plus.life.1',
  split: 'grassland rabbit2 split.venom.3', nova: 'desert camel0 field.gravity shot.gravity.1', recast: 'woodland llama1 beam.light.3',
  echo: 'snowfield deer1 echo.ice', twin: 'farm rabbit0 shot.wind.2', drain: 'riverside cat1 drain.fire', pierce: 'woodland deer0 through.light',
  blast: 'desert hippo2 shock.fire', chain: 'riverside sheep2 arc.bolt', power: 'farm camel2 ball.fire.1 up.fire.1', amplify: 'grassland llama3 lens.light',
  curve: 'woodland - curve.fire', seek: 'snowfield - seek.bolt', bounce: 'riverside - bounce.dawn', spiral: 'desert - spiral.wind', wave: 'riverside - wave.ice',
  rush: 'farm - wind.fire fast.fire', return: 'grassland - back.gravity',
  projectile: 'grassland rabbit1 shot.light.3', beam: 'farm llama0 beam.bolt.1', orb: 'riverside hippo0 ball.gravity.1.4', field: 'desert camel1 field.fire',
  shield: 'snowfield sheep0 dome.ice.1',
  heart: 'farm sheep1 heart.fire.2', haste: 'farm llama2 chew.life fast.life', iron: 'snowfield sheep0 frost.ice.2 plus.dawn.1', focus: 'woodland cat2 up.gravity.2',
  offer: 'grassland - cards.life.3', pick: 'farm - cards.fire.2 tick.life', reroll: 'riverside - cards.dawn.1 round.dawn',
  'skill-meteor': 'desert camel0 meteor', 'skill-aegis': 'grassland sheep0 bend.dawn', 'skill-spring': 'riverside hippo2 water.ice drops.ice.4',
  'skill-hasteAura': 'grassland rabbit3 wind.wind', 'skill-curse': 'woodland cat2 back.gravity heart.gravity.1', 'skill-bless': 'farm sheep1 sun',
  'skill-golem': 'riverside hippo0 stones', 'skill-bond': 'grassland deer2 link.life', 'skill-tether': 'desert cat1 link.bolt bolts.bolt.1',
  'skill-trap': 'snowfield rabbit1 ice.ice frost.ice.1', 'skill-weather': 'farm sheep2 storm bolts.bolt.3', 'skill-morph': 'snowfield cat3 fluff.white up.life.1',
  'skill-channel': 'grassland llama1 chew.life field.light', 'skill-well': 'desert hippo1 pull.gravity', 'skill-portal': 'woodland deer1 bend.gravity shot.gravity.1',
  'skill-mirror': 'snowfield llama0 mirror.dawn', 'skill-hush': 'desert rabbit2 void.ink', 'skill-storm': 'riverside sheep2 bend.bolt bolts.bolt.1',
  'skill-gate': 'farm llama3 lens.light', 'skill-fork': 'grassland rabbit0 prism', 'skill-reverse': 'woodland camel1 wind.wind back.wind',
  'skill-pillar': 'desert sheep1 poles.bolt', 'skill-mist': 'woodland deer0 fog', 'skill-freeze': 'snowfield cat0 frost.ice.3 still.ice',
  'skill-dome': 'farm hippo2 dome.dawn.1', 'skill-purify': 'riverside cat3 plus.life.2',
  'passive-shatter': 'snowfield sheep1 dome.ice.1 crack.ice', 'passive-recharge': 'riverside sheep0 dome.dawn.0.9 again.dawn', 'passive-guardian': 'grassland camel2 dome.light.1',
  'passive-rewind': 'woodland deer2 clock.gravity', 'passive-spite': 'farm cat0 fluff.bolt bolts.bolt.1', 'passive-mercy': 'farm sheep2 heart.light.2',
  'passive-battery': 'riverside rabbit0 tank.life.0.8 plus.life.1', 'passive-counter': 'desert deer0 echo.fire no.fire', 'passive-shelter': 'snowfield rabbit3 dome.light.0.9',
  'passive-theft': 'woodland cat1 drain.light', 'passive-reflect': 'riverside hippo1 mirror.wind', 'passive-bloom': 'grassland llama3 heart.life.2',
  'passive-copy': 'farm rabbit2 shot.bolt.2 echo.bolt', 'passive-cleanse': 'grassland sheep0 drops.ice.3 fluff.white',
  'pact-grand': 'farm llama0 beam.fire.1 slow.fire', 'pact-quick': 'grassland rabbit3 fast.fire', 'pact-surge': 'riverside camel0 tank.bolt.1 bolts.bolt.3',
  'pact-double': 'woodland rabbit1 shot.gravity.2 clock.gravity', 'pact-stride': 'grassland llama1 steps.life', 'pact-focusLock': 'desert hippo0 still.fire',
  'pact-fuse': 'desert cat1 ball.fire.1.2 clock.fire', 'pact-finale': 'snowfield deer0 one.fire', 'pact-blood': 'woodland sheep2 heart.fire.1 back.fire',
  'pact-glass': 'snowfield rabbit0 crack.ice', 'pact-immortal': 'grassland camel1 heart.life.1 again.life', 'pact-armor': 'riverside sheep1 tank.dawn.0.9 dome.dawn.1',
  'pact-burn': 'woodland hippo2 fire.fire.3', 'pact-void': 'desert camel2 tank.gravity.1', 'pact-frenzy': 'farm cat3 fast.fire fluff.fire',
  'pact-fractal': 'snowfield rabbit2 split.ice.4', 'pact-giant': 'riverside hippo1 ball.light.2', 'pact-scatter': 'woodland deer1 fan.light.7',
  'pact-pure': 'snowfield sheep0 one.dawn', 'pact-chaos': 'farm cat2 dice.gravity', 'pact-compress': 'desert llama2 press.gravity',
  'pact-resonance': 'riverside deer2 echo.dawn slow.dawn', 'pact-mono': 'woodland llama3 ball.fire.1.3 one.fire',
}
export const plateIds = Object.keys(table)

/** Sky, distance and ground of the six places, simplified to flat shapes. */
const scenes: Record<HabitatId, readonly [sky: string, far: string, near: string, more: string]> = {
  grassland: ['#cfe6ee', '#a8c48a', '#86ab57', row(9, (i) => dot(8 + i * 18, 108 + (i % 3) * 4, 1.8, i % 2 ? '#fff' : '#e2574a')).join('')],
  desert: ['#f3e3c6', '#e6bd84', '#d9a35f', line('M0 100 Q40 92 80 101 T160 98', '#c98f4d', 2)],
  snowfield: ['#dbe7f0', '#c5d6e3', '#f2f6f9', fill('M14 86 l8 -24 l8 24Z M24 88 l7 -20 l7 20Z M132 86 l9 -27 l9 27Z', '#7f9c98')],
  woodland: ['#f0e2cd', '#d28a4a', '#a9753f', row(6, (i) => dot(6 + i * 30, 70, 15, ['#cf6a2f', '#dd9a3b', '#b9512c'][i % 3])).join('') + fill('M0 80 H160 V120 H0Z', '#a9753f')],
  farm: ['#dcebf0', '#b9c98a', '#93ab58', line('M0 78 H160 M0 86 H160 M14 72 V96 M54 72 V96 M106 72 V96 M146 72 V96', '#f7f4ec', 3)],
  riverside: ['#d2e5e8', '#9dbb95', '#7fa3a4', line('M0 98 Q26 93 50 98 T100 98 T160 97 M20 109 Q50 105 80 109 T150 108', '#dcebee', 2.2)],
}
type Photograph = (kind: SpeciesId, coat: number) => string
let photo: Photograph | undefined
/** The view lends its camera once the models are ready. */
export const develop = (camera: Photograph) => {
  photo = camera
}
const drawn = new Map<string, string>()
export function illustration(id: string) {
  const known = drawn.get(id)
  if (known) return known
  const recipe = table[id]
  if (!recipe) throw Error('No illustration for ' + id)
  const [place, who, ...items] = recipe.split(' ')
  const [sky, far, near, more] = scenes[place as HabitatId]
  const backdrop = `<rect width="160" height="120" fill="${sky}"/>${fill('M0 74 Q40 58 84 70 T160 62 V120 H0Z', far)}${fill('M0 88 Q50 78 96 87 T160 82 V120 H0Z', near)}${more}`
  const art = items
    .map((item) => {
      const [name, hue = 'ink', ...amount] = item.split('.')
      return marks[name](hues[hue as Hue], Number(amount.join('.') || 1))
    })
    .join('')
  const svg = (inner: string) => `<svg viewBox="0 0 160 120" preserveAspectRatio="xMidYMid slice">${inner}</svg>`
  const kind = who.slice(0, -1) as SpeciesId
  const animal = who === '-' ? '' : `<img alt="" src="${photo?.(kind, Number(who.at(-1)) % species[kind].coats.length) ?? ''}">`
  const plate = `<span class="plate ${animal ? 'living' : ''}" aria-hidden="true">${svg(backdrop)}${animal}${svg(art)}</span>`
  if (photo || !animal) drawn.set(id, plate)
  return plate
}
/** A recruit is shown as the very animal that would join. */
export function specimen(kind: SpeciesId, coat: number) {
  const [sky, far, near, more] = scenes.grassland
  return `<span class="plate living" aria-hidden="true"><svg viewBox="0 0 160 120" preserveAspectRatio="xMidYMid slice"><rect width="160" height="120" fill="${sky}"/>${fill('M0 74 Q40 58 84 70 T160 62 V120 H0Z', far)}${fill('M0 88 Q50 78 96 87 T160 82 V120 H0Z', near)}${more}</svg><img alt="" src="${photo?.(kind, coat) ?? ''}"></span>`
}
export const face = (kind: SpeciesId, coat: number) => photo?.(kind, coat) ?? ''
