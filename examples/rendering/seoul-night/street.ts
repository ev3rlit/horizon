import { powerGrid } from './power'
import { masses } from './architecture'
import { district, lane, lengthM, random } from './district'
import {
  type Plates,
  rect,
  poly,
  fade,
  line,
  rgb,
  star,
  halo,
  plates,
  hills,
  paper,
  pixels,
} from './paint'
import { building, neighbors } from './blocks'

function grove(
  { light, mask, optics, feed }: Plates,
  x: number,
  y: number,
  r: number,
  rand: () => number,
  lit = false,
) {
  const n = Math.round(r * 1.45)
  for (let i = 0; i < n; i++) {
    const a = rand() * 6.283,
      d = r * Math.sqrt(rand())
    const cx = x + d * Math.sin(a),
      cy = y + d * 0.84 * Math.cos(a)
    const z = rand() * r * 0.36 + 1
    const value = rand() * (lit ? 75 : 16)
    for (const ctx of [light, mask, optics, feed]) {
      ctx.fillStyle = ctx === light ? rgb(7 + value, 16 + value * 1.08, 19 + value * 0.36) : '#000'
      ctx.beginPath()
      ctx.arc(cx, cy, z, 0, Math.PI * 2)
      ctx.fill()
    }
    for (let j = 0; j < 8; j++)
      rect(
        light,
        cx + (rand() - 0.5) * z * 2,
        cy - rand() * z,
        rand() * 2,
        rand() * 2,
        rgb(180, 178, 85, rand() * (lit ? 0.46 : 0.13)),
      )
  }
}

function avenue(plates: Plates) {
  const { light: p, mask: m } = plates
  const rand = random(84896)
  const side = (x: number) => Array.from({ length: 200 }, (_, i) => lane((i * lengthM) / 199, x))
  const path = [...side(-14.2), ...side(14.2).reverse()]
  poly(p, path, fade(p, [0, 474], [0, 718], '#70584f', '#6a5553', '#68545b'))
  poly(m, path, '#00ff00')
  poly(plates.feed, path, '#000')
  poly(plates.optics, path, '#410000')
  for (const offset of [-10, -7, -4, -1, 1, 4, 7, 10]) {
    for (let k = 0; k < lengthM; k += 10) {
      line(p, lane(k, offset), lane(k + (Math.abs(offset) === 1 ? 10 : 6), offset), '#c4ccd9aa', 0.81)
    }
  }
  for (let k = 0; k < lengthM; k += 9) {
    const [x, y] = lane(k, 0)
    rect(p, x - 2, y, 4, 3, '#2f3941')
    if (rand() < 0.52) grove(plates, x, y - 2, 1.6, rand, true)
  }
  for (const dir of [-1, 1]) {
    for (let k = 0; k < lengthM; k += 5 + rand() * 19) {
      const [x, y] = lane(k, dir * 13.6, 2.4)
      grove(plates, x, y, rand() * 8 + 5, rand, true)
    }
    for (let k = 12; k < lengthM; k += 37) {
      const [x, y] = lane(k, dir * 11, 6.4)
      line(p, [x, y], lane(k, dir * 11), '#bdcbe6', 0.65)
      const tint = rand() < 0.68 ? '#ffe498' : '#c5e9ff'
      star(p, x, y, rand() * 2 + 2, tint, k % 3 === 0)
      halo(p, x, y + 9, 23, tint, 0.39)
    }
  }
}

// Pools of light at street level. Each court is inserted between two
// depth layers so a foreground parapet can hide a lamp or part of a tree.
const courts: [number, number, number, number, string][] = [
  [1480, 552, 642, 117, '#b7d9ff'],
  [1430, 723, 696, 69, '#bee6fc'],
  [1390, 1138, 680, 152, '#ffdc93'],
  [1378, 1239, 665, 80, '#ffebb2'],
  [1294, 643, 733, 124, '#b4e2fb'],
  [1240, 689, 752, 77, '#92c1fc'],
  [1192, 1490, 800, 91, '#d7e6ff'],
  [1170, 1088, 811, 79, '#c3d9ff'],
  [1134, 464, 837, 112, '#c2e5ff'],
  [1096, 1522, 856, 183, '#ffc589'],
  [1070, 125, 891, 151, '#f9e0b8'],
  [1067, 315, 903, 231, '#a4d9fa'],
  [1058, 539, 909, 198, '#b6dcff'],
  [1050, 1622, 893, 147, '#a9c7ff'],
  [1042, 1037, 901, 195, '#d5e7ff'],
  [1032, 1444, 899, 147, '#ffdeac'],
  [1025, 790, 938, 173, '#bed2f1'],
  [1016, 1197, 941, 206, '#b4d5ff'],
  [1004, 564, 948, 183, '#ffd7a1'],
  [995, 126, 946, 274, '#93b7df'],
]
function court(city: Plates, x: number, y: number, w: number, tint: string) {
  const p = city.light,
    r = random(Math.floor(x * 37 + y))
  const left = x - w / 2
  rect(p, left, y, w, 63, fade(p, [x, y], [x, y + 63], '#4d5263', '#293349', '#152233'))
  rect(city.feed, left, y, w, 63, '#000')
  rect(city.mask, left, y, w, 63, '#000')
  rect(city.optics, left, y, w, 63, '#160000')
  for (let i = 0; i < w; i += 9) rect(p, left + i, y + 22, 6, 1, '#b1b2a3ac')
  for (let i = 0; i < w * 0.76; i++) {
    const u = left + w * r(),
      v = y + 3 + r() * 40
    const c = r() < 0.25 ? '#7a899d' : '#101a24'
    rect(p, u, v, r() * 10 + 2, 2 + r() * 4, c)
    if (r() < 0.32) rect(p, u, v + 3, 2, 1.5, r() < 0.5 ? '#ff5245' : '#d6f2ff')
  }
  for (let i = 4; i < w; i += 8 + r() * 21) {
    const u = left + i,
      v = y + r() * 13
    if (r() < 0.8) grove(city, u, v, 4 + r() * 8, r, true)
    const h = r() * 12 + 4
    line(p, [u, v], [u, v - h], '#8296ab', 1)
    star(p, u, v - h, 1 + r() * 3.4, r() < 0.88 ? tint : '#ff635c')
    halo(p, u, v, 21, tint, 0.6)
  }
  for (let i = 0; i < w; i += 9 + r() * 11) grove(city, left + i, y + 39 + r() * 8, r() * 10 + 4, r)
}
// Optical depth applies only to layers behind the current street. In this
// locked view the valley scatters more light than the clear air above it.
export function transmission(distanceM: number) {
  return Math.exp(-Math.max(0, distanceM - 970) * 0.00019)
}
function aerial(p: Plates['light'], from: number, to: number) {
  const opacity = 1 - transmission(from) / transmission(to)
  rect(
    p,
    -40,
    203,
    1714,
    759,
    fade(
      p,
      [0, 203],
      [0, 738],
      rgb(20, 30, 47, 0),
      rgb(24, 38, 56, opacity * 0.71),
      rgb(38, 61, 84, opacity),
      rgb(65, 89, 111, opacity),
    ),
  )
}
export function skyline() {
  const city = plates(2, powerGrid()),
    p = city.light,
    rand = random(4316)
  hills(city)
  rect(city.optics, -50, 394, 1750, 580, '#350000')
  // The steep sightline puts a succession of lit service courts between the blocks.
  rect(p, -50, 394, 1750, 580, fade(p, [0, 413], [0, 971], '#334459', '#536581', '#131f2d'))
  for (let i = 0; i < 2100; i++) {
    const x = rand() * 1712 - 39,
      y = 407 + rand() * 563
    const w = rand() * 11 + 3,
      h = rand() * 11 + 3
    rect(p, x, y, w, h, rgb(10 + rand() * 38, 25 + rand() * 34, 39 + rand() * 44))
    if (rand() < 0.44)
      rect(p, x, y + h, w * rand(), 1 + rand() * 3, rand() < 0.5 ? '#96b8ff' : '#fce7bb')
  }
  for (const [x, y, r, col] of [
    [472, 824, 110, '#aedfff'],
    [708, 719, 65, '#badfff'],
    [593, 641, 75, '#96baff'],
    [1110, 750, 56, '#ffecbc'],
    [1460, 859, 78, '#ffcdab'],
    [132, 833, 69, '#edf6ff'],
    [917, 909, 54, '#e3ebeb'],
    [1654, 854, 69, '#9ebdff'],
  ] as const) {
    halo(p, x, y, r, col, 0.87)
    for (let j = 0; j < 60; j++) {
      const u = x + (rand() - 0.5) * r,
        v = y + (rand() - 0.5) * r * 1.7
      rect(p, u, v, rand() * 14, rand() * 7, rgb(19, 30, 42, rand() * 0.78))
      star(p, u, v, rand() * 3.8, rand() < 0.85 ? col : '#ff6153')
    }
  }
  const all = [...district, ...neighbors].flatMap(masses).sort((a, b) => b.d - a.d)
  let street = false,
    nextCourt = 0
  let previous = all[0].d
  for (const b of all) {
    if ((previous - b.d > 125 || b.d < 970) && previous > 970) {
      aerial(p, previous, Math.max(970, b.d))
      previous = b.d
    }
    if (!street && b.d < 2250) {
      avenue(city)
      street = true
    }
    while (nextCourt < courts.length && courts[nextCourt][0] > b.d) {
      const [, x, y, w, col] = courts[nextCourt++]
      court(city, x, y, w, col)
    }
    building(city, b)
  }
  for (let i = 0; i < 146; i++) {
    const x = rand() * 1700 - 39
    grove(city, x, 952 + rand() * 32 + 10 * Math.sin(x / 41), rand() * 15 + 5, rand)
  }
  // Light wells and veiling glare around overexposed entrances.
  for (const [x, y, r, col, power] of [
    [38, 621, 134, '#9bb9ff', 0.65],
    [192, 425, 151, '#68adff', 0.12],
    [360, 502, 140, '#9aa2fb', 0.13],
    [477, 780, 102, '#90caff', 0.29],
    [496, 869, 65, '#82bdff', 0.26],
    [577, 738, 60, '#9ecbff', 0.22],
    [693, 720, 84, '#9ecbff', 0.41],
    [619, 537, 147, '#789df0', 0.2],
    [722, 573, 106, '#7acaf6', 0.12],
    [975, 651, 82, '#98ccff', 0.33],
    [1052, 859, 55, '#82bbff', 0.28],
    [1349, 571, 89, '#e6b259', 0.29],
    [1298, 652, 114, '#f8833a', 0.39],
    [1546, 873, 104, '#ffac57', 0.29],
    [1612, 776, 83, '#8ab2ff', 0.22],
    [108, 725, 65, '#f28a73', 0.23],
    [455, 832, 88, '#a9ddff', 0.66],
    [591, 872, 56, '#76b6ff', 0.29],
    [516, 567, 102, '#7cb3ff', 0.82],
    [623, 457, 67, '#506bff', 0.48],
    [382, 561, 79, '#a3abff', 0.37],
    [757, 474, 46, '#08dfff', 0.15],
    [964, 459, 33, '#78b1ff', 0.65],
    [1002, 824, 91, '#4c8aff', 0.28],
    [1526, 865, 72, '#bbdcff', 0.27],
    [1660, 586, 108, '#c4d9ff', 0.32],
    [1118, 689, 51, '#ffb362', 0.2],
    [74, 880, 54, '#9dd0ff', 0.27],
    [844, 841, 92, '#5c93ff', 0.26],
  ] as const)
    halo(p, x, y, r, col, power)
  for (const [x, y, r] of [
    [718, 695, 48],
    [1123, 718, 58],
    [1461, 853, 74],
    [1563, 918, 75],
    [316, 912, 37],
    [493, 915, 50],
    [1089, 904, 55],
    [918, 932, 36],
    [131, 861, 70],
    [386, 427, 30],
  ]) {
    const warm = x > 1080
    halo(p, x, y, r, warm ? '#f8a660' : '#abd5ff', 0.32)
    for (let i = 0; i < 24; i++) {
      const u = x + (rand() - 0.5) * r,
        v = y + (rand() - 0.5) * r * 0.5
      if (rand() < 0.6)
        star(p, u, v, rand() * 2.3 + 0.46, rand() < 0.14 ? '#ff4629' : warm ? '#ffdb9c' : '#c4edff')
    }
  }
  for (const [x, y] of [
    [162, 906],
    [294, 908],
    [370, 917],
    [509, 922],
    [627, 931],
    [888, 928],
    [1087, 906],
    [1154, 932],
    [1252, 930],
    [1469, 916],
    [1523, 933],
  ]) {
    halo(p, x, y, 48, '#ffca87', 0.3)
    for (let i = 0; i < 22; i++) {
      const u = x + rand() * 46 - 23,
        v = y + rand() * 12 - 6
      rect(p, u, v, rand() * 3.7, rand() * 2.3, rand() < 0.5 ? '#cfebff' : '#ffa75e')
    }
  }
  star(p, 964, 459, 9, '#b7dcff', true)
  return city
}

export const patch = { x: 1216, y: 456, w: 208, h: 272 }
export function traffic() {
  const { x, y, w, h } = patch
  const p = paper(w * 2, h * 2)
  p.scale(2, 2)
  p.translate(-x, -y)
  const rand = random(2901)
  // Keep separation within a lane. Jitter belongs to the car, never to the frame.
  const lanes = [-8.3, -5.2, -2.1, 2.1, 5.2, 8.3].map((offset) => {
    const count = 24 + Math.floor(rand() * 13)
    return {
      offset,
      speed: (8.9 + rand() * 5.1) * Math.sign(offset),
      cars: Array.from({ length: count }, (_, i) => ({
        start: ((i + rand() * 0.62) * lengthM) / count,
        bus: rand() < 0.044,
        gain: 0.48 + rand() * 0.51,
      })),
    }
  })
  return (seconds: number) => {
    rect(p, x, y, w, h, '#000')
    for (const { offset, speed, cars } of lanes)
      for (const { start, bus, gain } of cars) {
        const t = start + seconds * speed
        const d = t - Math.floor(t / lengthM) * lengthM
        const [u, v] = lane(d, offset, 0.64)
        const tint = speed > 0 ? '#ff1c2a' : '#cce5ff'
        const r = (2255 - d * 0.76) / 1060
        const lamp = gain * Math.min(1, d / 22, (lengthM - d) / 24)
        const [a, b] = lane(Math.max(0, d - speed * (speed > 0 ? 0.91 : 0.46)), offset, 0.64)
        if (bus) {
          const [l, k] = lane(d - speed, offset, 2.8)
          line(p, [l, k], [u, v], speed < 0 ? '#77b9fc' : '#ff918b', r * 3.4)
        }
        line(p, [u, v], [a, b], speed > 0 ? '#ff2527cd' : '#bad5ff65', r * 1.26)
        halo(p, u, v, 4.5 * r, tint, lamp * (speed > 0 ? 0.63 : 0.4))
        for (const dx of [-1, 1]) {
          const [sx, sy] = lane(d, offset + dx * 0.69, 0.64)
          rect(p, sx - r * 0.69, sy - r * 0.58, r * 1.38, r * 1.16, speed > 0 ? '#ff9286' : '#fff')
        }
      }
    return pixels(p)
  }
}
