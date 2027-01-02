import type { Grid } from './power'
import { lens, random, type Point } from './district'
export const width = lens.width + lens.pad * 2,
  height = lens.height
export type Pen = CanvasRenderingContext2D
export function paper(w: number, h: number) {
  const node = document.createElement('canvas')
  node.width = w
  node.height = h
  return node.getContext('2d', { willReadFrequently: true, alpha: false })!
}
export function pixels(p: Pen) {
  const { width, height } = p.canvas
  return new Uint8Array(p.getImageData(0, 0, width, height).data.buffer)
}
export function rgb(r: number, g: number, b: number, a = 1) {
  return 'rgba(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ',' + a + ')'
}
export function rect(p: Pen, x: number, y: number, w: number, h: number, col: string | CanvasGradient) {
  p.fillStyle = col
  p.fillRect(x, y, w, h)
}
export function line(p: Pen, a: Point, b: Point, color: string, weight = 1) {
  p.strokeStyle = color
  p.lineWidth = weight
  p.beginPath()
  p.moveTo(...a)
  p.lineTo(...b)
  p.stroke()
}
export function poly(p: Pen, points: Point[], col: string | CanvasGradient) {
  p.fillStyle = col
  p.beginPath()
  for (const point of points) p.lineTo(...point)
  p.closePath()
  p.fill()
}
export function fade(p: Pen, a: Point, b: Point, ...cols: string[]) {
  const g = p.createLinearGradient(...a, ...b)
  cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col))
  return g
}
export function halo(p: Pen, x: number, y: number, r: number, color: string, power = 1) {
  p.save()
  p.globalCompositeOperation = 'lighter'
  p.globalAlpha = power
  const g = p.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(0.17, color + '90')
  g.addColorStop(0.5, color + '2a')
  g.addColorStop(1, color + '00')
  rect(p, x - r, y - r, r * 2, r * 2, g)
  p.restore()
}
export function star(p: Pen, x: number, y: number, r: number, color: string, flare = false) {
  halo(p, x, y, r * 3.7, color, 0.31)
  rect(p, x - r * 0.65, y - r * 0.5, r * 1.3, r, color)
  if (r > 1) rect(p, x - r * 0.32, y - r * 0.33, r * 0.64, r * 0.66, '#fffffe')
  if (flare) {
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI) / 5 + 0.24
      const dx = Math.cos(a) * r * (i === 2 ? 3 : 4),
        dy = Math.sin(a) * r * 4
      line(p, [x - dx, y - dy], [x + dx, y + dy], color + '68', 0.64)
    }
  }
}
// The colour and visibility layers use the same projected edges, even for unlit roofs.
export type Plates = { light: Pen; mask: Pen; optics: Pen; feed: Pen; circuits: Grid }
export function plates(scale: number, circuits: Grid): Plates {
  const create = () => {
    const p = paper(width * scale, height * scale)
    p.scale(scale, scale)
    p.translate(lens.pad, 0)
    return p
  }
  return { light: create(), mask: create(), optics: create(), feed: create(), circuits }
}
export function beacon({ light, mask }: Plates, x: number, y: number, r: number) {
  star(light, x, y, r, '#ff5154')
  halo(mask, x, y, r * 2.3, '#0000ff')
  rect(mask, x - r, y - r * 0.65, 2 * r, r * 1.3, '#0000ff')
}
export function hills(plates: Plates) {
  const { light: p } = plates,
    rand = random(7843)
  rect(p, -50, 0, 1740, 520, fade(p, [0, 0], [0, 360], '#0d1625', '#111e32', '#1f2c40'))
  for (let i = 0; i < 80; i++)
    halo(p, rand() * 1700 - 40, 115 + 170 * rand(), 48 + rand() * 195, '#384e6a', rand() * 0.022)
  // Low haze catches the light of the far district. Paint it before the ridges
  // so the near hills cut through the skyglow, even at a subpixel edge.
  rect(plates.optics, -50, 0, 1740, 520, '#ff0000')
  const sky = random(5124)
  p.save()
  p.scale(1, 0.46)
  halo(p, 594, 448, 622, '#386fcb', 0.67)
  halo(p, 1270, 394, 525, '#ae5469', 0.59)
  halo(p, 290, 410, 418, '#b46546', 0.24)
  for (let i = 0; i < 74; i++) {
    const x = sky() * 1740 - 60,
      y = 145 + sky() * 246
    p.save()
    p.translate(x, y)
    p.scale(1, 0.05 + sky() * 0.16)
    halo(p, 0, 0, 136 + sky() * 380, '#8a85ba', 0.012 + sky() * 0.043)
    p.restore()
  }
  p.restore()
  for (let i = 0; i < 119; i++) {
    const x = sky() * 1720 - 40,
      y = sky() * 164,
      r = 0.25 + sky() ** 5 * 0.85
    rect(p, x, y, r, r, rgb(164, 206, 244, 0.13 + sky() * 0.55))
  }
  let reach = 236
  function ridge(points: Point[], top: string, foot: string, spread: number) {
    const path: Point[] = []
    for (let i = 1; i < points.length; i++) {
      const [x, y] = points[i - 1],
        [u, v] = points[i]
      for (let j = x; j < u; j += 2) {
        const a = (j - x) / (u - x)
        path.push([
          j,
          y + (v - y) * a + Math.sin(j / 17) * 1.4 + Math.sin(j * 0.23) * 0.7 + rand() * 1.2,
        ])
      }
    }
    poly(plates.optics, [...path, [1720, 480], [-50, 480]], rgb(reach, 0, 0))
    reach -= 32
    poly(p, [...path, [1720, 480], [-50, 480]], fade(p, [0, 100], [0, 390], top, foot))
    for (let i = 0; i < 1500; i++) {
      const [x, y] = path[Math.floor(rand() * path.length)]
      rect(p, x, y + 2 + rand() * 145, rand() * 13 + 1, rand() * 9, rgb(1, 6, 15, rand() * 0.045))
    }
    for (const [x, y] of path)
      if (rand() < spread) {
        const a = rand()
        for (let k = 0; k < a * 5; k++) {
          const u = x + (rand() - 0.5) * 18,
            v = y + rand() * 10
          const size = rand() ** 3 * 1.65 + 0.36
          rect(
            p,
            u,
            v,
            size,
            size * 0.81,
            rand() < 0.2 ? '#ffc29e' : rgb(207, 229, 255, 0.12 + rand() * 0.84),
          )
        }
      }
  }
  ridge(
    [
      [-60, 236],
      [253, 197],
      [500, 191],
      [590, 161],
      [747, 118],
      [874, 83],
      [981, 76],
      [1072, 79],
      [1143, 60],
      [1194, 52],
      [1257, 55],
      [1384, 76],
      [1475, 102],
      [1598, 126],
      [1710, 138],
    ],
    '#142038',
    '#354160',
    0.036,
  )
  ridge(
    [
      [-50, 163],
      [35, 188],
      [122, 170],
      [180, 150],
      [246, 137],
      [380, 147],
      [441, 160],
      [534, 169],
      [691, 223],
      [908, 248],
      [1196, 190],
      [1383, 151],
      [1475, 164],
      [1540, 174],
      [1602, 197],
      [1700, 207],
    ],
    '#0b1426',
    '#28375c',
    0.038,
  )
  ridge(
    [
      [-55, 252],
      [151, 228],
      [257, 245],
      [435, 218],
      [589, 234],
      [750, 211],
      [820, 224],
      [915, 197],
      [1088, 210],
      [1205, 254],
      [1343, 241],
      [1463, 217],
      [1543, 242],
      [1710, 206],
    ],
    '#070e1b',
    '#161f36',
    0.042,
  )
  // Independently surveyed ribbons of lamps on the hillsides.
  const chains: Point[][] = [
    [
      [-42, 179],
      [12, 183],
      [146, 166],
      [187, 147],
      [252, 143],
    ],
    [
      [399, 209],
      [404, 193],
      [424, 173],
      [449, 158],
      [478, 161],
      [521, 171],
      [572, 168],
    ],
    [
      [425, 183],
      [462, 190],
      [497, 216],
      [554, 236],
      [632, 241],
      [746, 229],
    ],
    [
      [795, 257],
      [865, 244],
      [920, 232],
      [1030, 219],
      [1104, 211],
      [1185, 225],
    ],
    [
      [806, 101],
      [868, 83],
      [913, 80],
      [956, 84],
      [1000, 77],
      [1067, 78],
    ],
    [
      [1148, 61],
      [1193, 52],
      [1241, 53],
      [1265, 58],
    ],
    [
      [1313, 154],
      [1339, 159],
      [1382, 151],
      [1447, 165],
      [1540, 158],
      [1609, 196],
    ],
    [
      [1561, 123],
      [1661, 129],
    ],
    [
      [0, 231],
      [84, 245],
      [190, 221],
      [256, 243],
      [345, 257],
      [410, 239],
    ],
    [
      [815, 211],
      [889, 195],
      [1014, 199],
      [1040, 217],
    ],
    [
      [1280, 249],
      [1359, 268],
      [1414, 257],
      [1501, 244],
      [1591, 257],
      [1698, 231],
    ],
  ]
  for (const chain of chains)
    for (let j = 1; j < chain.length; j++) {
      const [x, y] = chain[j - 1],
        [u, v] = chain[j]
      for (let a = rand() * 0.25; a < 1; a += (0.78 + rand() * 7.6) / Math.hypot(x - u, y - v)) {
        const sx = x + a * (u - x),
          sy = y + a * (v - y) + (rand() - 0.5) * 4
        const r = 0.68 + rand() ** 2 * 1.59
        const tint = rand() < 0.32 ? '#ffc498' : '#d1ebff'
        if (r > 1.45) star(p, sx, sy, r, tint)
        else rect(p, sx, sy, r * 1.3, r, tint)
        if (rand() < 0.38) rect(p, sx + 3, sy + 0.7, 0.72, 0.8, '#e0f5ff')
      }
    }
  for (let i = 0; i < 370; i++) {
    const cx = rand() * 1712 - 39,
      cy = 243 + rand() * 106 + Math.sin(cx * 0.015) * 17
    if (cy < 283 && ((cx > 269 && cx < 727) || cx > 1480)) continue
    const n = 3 + rand() * 16
    for (let j = 0; j < n; j++) {
      const x = cx + rand() * 26,
        y = cy + rand() * 10
      const r = 0.42 + rand() ** 3 * 2.65
      const col = rand() < 0.35 ? '#ffcb94' : '#b9dbfa'
      if (r > 2.5) star(p, x, y, r * 0.71, col)
      else rect(p, x, y, r * 1.2, r * 0.7, col + '99')
    }
  }
  star(p, 1382, 151, 4.2, '#b6dbff', true)
  star(p, 1558, 247, 3.2, '#abd9ff', true)
  for (const [x, top, base] of [
    [1102, 137, 214],
    [246, 126, 147],
    [1408, 102, 153],
    [1194, 46, 56],
  ]) {
    const span = base - top
    p.globalAlpha = x === 1102 ? 0.94 : 0.36
    for (const dir of [-1, 1]) {
      line(p, [x, top], [x + dir * span * 0.053, base], '#52627a', 0.7)
      for (let i = 1; i < 6; i++)
        line(
          p,
          [x - dir * span * 0.01 * i, top + (span * i) / 6],
          [x + dir * span * 0.01 * (i + 1), top + (span * (i + 1)) / 6],
          '#3e4f63',
          0.67,
        )
    }
    for (let i = 0; i < span; i += 16)
      beacon(plates, x, top + i, x === 1102 ? (i === 0 ? 1.3 : 1.84) : 0.72)
    p.globalAlpha = 1
  }
}
