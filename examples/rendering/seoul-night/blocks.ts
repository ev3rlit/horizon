import type { Wall } from './power'
import { elevation, openings } from './architecture'
import { cladding, rooms, roofPlant } from './facade'
import { lens, type Block, unproject, key, random, project, type Point } from './district'
import { type Plates, rect, poly, line, fade, rgb, halo, beacon } from './paint'

// Infills are hand placed by the two front corners of their eaves.
// Depth resolves the lot and the exposed returns. No grid of random towers.
type Infill = [number, number, number, number, string?, number?]
const infill: Infill[] = [
  [-56, 34, 335, 2110],
  [1, 44, 307, 2460],
  [44, 129, 314, 2350, 'glass'],
  [112, 163, 293, 2290],
  [185, 216, 302, 2560],
  [236, 293, 327, 2300],
  [279, 338, 304, 2250],
  [314, 383, 278, 2530, 'amber'],
  [359, 405, 355, 2090],
  [458, 505, 304, 2380],
  [510, 591, 342, 2070],
  [552, 646, 327, 2210],
  [616, 677, 337, 2170],
  [650, 705, 309, 2160],
  [691, 767, 290, 2460],
  [752, 797, 314, 1960],
  [897, 991, 309, 2210],
  [952, 991, 285, 2540],
  [975, 1034, 319, 2380],
  [1088, 1162, 309, 2330],
  [1110, 1242, 330, 2430],
  [1157, 1211, 312, 2340],
  [1218, 1281, 300, 2470],
  [1285, 1339, 322, 2320],
  [1414, 1464, 302, 2490],
  [1446, 1524, 334, 2040],
  [1510, 1564, 343, 2200],
  [1562, 1615, 363, 2300],
  [1580, 1699, 344, 1970],
  [-49, 33, 393, 1700],
  [99, 161, 406, 1750, 'glass'],
  [212, 260, 386, 1720],
  [248, 324, 346, 1815, 'ribbon', 0.79],
  [305, 358, 363, 1870],
  [337, 393, 394, 1845],
  [282, 370, 401, 1680, 'bands'],
  [367, 444, 374, 1900],
  [426, 519, 359, 1795, 'ice', 0.51],
  [477, 537, 415, 1750],
  [519, 566, 344, 1720, 'stone'],
  [559, 604, 361, 1820, 'glass'],
  [566, 669, 432, 1650, 'neon'],
  [625, 692, 369, 1830],
  [679, 738, 404, 1670],
  [742, 786, 354, 1835],
  [810, 849, 455, 1545, 'masonry'],
  [851, 907, 473, 1610, 'glass'],
  [905, 962, 415, 1700],
  [941, 992, 345, 1920],
  [956, 1020, 404, 1580, 'bands'],
  [1010, 1081, 368, 1800],
  [1062, 1203, 332, 1960, 'bands'],
  [1172, 1227, 379, 1810],
  [1217, 1255, 365, 1830, 'glass'],
  [1292, 1325, 344, 2000],
  [1368, 1415, 370, 2070],
  [1408, 1479, 343, 1930],
  [1477, 1524, 372, 1870],
  [1598, 1689, 401, 1690, 'ribbon'],
  [-49, 33, 472, 1250, 'white'],
  [-17, 91, 452, 1370, 'white'],
  [47, 113, 572, 1210, 'lamp'],
  [176, 285, 490, 1460, 'glass'],
  [247, 294, 466, 1520, 'stone'],
  [294, 343, 506, 1450, 'white'],
  [302, 381, 582, 1350, 'bands'],
  [424, 559, 469, 1590, 'ribs'],
  [465, 507, 536, 1460, 'white'],
  [562, 609, 541, 1500, 'white'],
  [585, 641, 485, 1500, 'ribbon'],
  [641, 696, 472, 1595],
  [669, 728, 526, 1370, 'ribs'],
  [726, 790, 551, 1330, 'white'],
  [797, 849, 537, 1440, 'stone'],
  [856, 928, 577, 1350, 'bands'],
  [917, 979, 511, 1430],
  [954, 1005, 467, 1380, 'glass'],
  [970, 1041, 556, 1280, 'tile'],
  [1101, 1166, 640, 1250, 'amber'],
  [1211, 1246, 389, 1550, 'bands'],
  [1391, 1450, 634, 1210, 'ribs'],
  [1487, 1557, 592, 1290, 'stone'],
  [1549, 1669, 583, 1350, 'tile'],
  [-42, 65, 684, 1120, 'white'],
  [68, 153, 642, 1120, 'brick'],
  [116, 228, 553, 1210, 'masonry'],
  [351, 491, 610, 1200, 'ribbon'],
  [440, 531, 697, 1140, 'white'],
  [508, 559, 591, 1320, 'white'],
  [558, 627, 664, 1190, 'lamp'],
  [606, 710, 742, 1105, 'white'],
  [703, 776, 666, 1130, 'bands'],
  [779, 899, 650, 1190, 'black'],
  [902, 967, 594, 1270, 'ribbon'],
  [929, 1011, 644, 1180, 'white'],
  [1111, 1167, 781, 1030, 'glass'],
  [1258, 1325, 720, 1110, 'stone'],
  [1418, 1492, 710, 1120, 'bands'],
  [1486, 1549, 675, 1130, 'ribs'],
  [1590, 1682, 729, 1150, 'white'],
  [20, 151, 920, 890, 'black'],
  [119, 229, 945, 872, 'tile'],
  [226, 285, 818, 966, 'masonry'],
  [341, 446, 814, 969, 'masonry'],
  [410, 494, 875, 934, 'stone'],
  [582, 629, 895, 932, 'masonry'],
  [739, 843, 936, 918, 'black'],
  [843, 926, 885, 948, 'black'],
  [968, 1019, 911, 920, 'glass'],
  [1148, 1307, 922, 904, 'black'],
  [1352, 1442, 856, 943, 'ribs'],
  [1446, 1534, 766, 1032, 'tile'],
  [1573, 1682, 914, 918, 'glass'],
  [8, 92, 918, 859, 'black', 0.04],
  [92, 145, 928, 870, 'glass', 0.06],
  [151, 235, 945, 845, 'black', 0.02],
  [280, 347, 934, 869, 'black', 0.04],
  [327, 398, 957, 841, 'black', 0.04],
  [483, 529, 954, 861, 'black', 0.04],
  [539, 618, 932, 829, 'black', 0.06],
  [615, 699, 913, 868, 'black', 0.08],
  [687, 734, 940, 851, 'glass', 0.05],
  [801, 855, 943, 896, 'glass', 0.08],
  [910, 993, 953, 845, 'black', 0.04],
  [1004, 1081, 919, 880, 'glass', 0.04],
  [1064, 1113, 942, 853, 'black', 0.04],
  [1252, 1334, 945, 839, 'black', 0.02],
  [1501, 1568, 933, 864, 'black', 0.05],
]
export const neighbors = infill.map(([u, v, y, d, style, lit]): Block => {
  const id = 'infill-' + u + '-' + y
  const [x, h] = unproject((u + v) / 2, y, d),
    rand = random(key(id))
  const step = (4300 * (2.8 + rand() * 1.4)) / d
  return {
    id,
    x,
    d,
    height: h,
    depth: 17 + rand() * 21,
    width: unproject(v, y, d)[0] - unproject(u, y, d)[0],
    style: style ?? ['ribbon', 'glass', 'bands', 'ribs', 'glass'][Math.floor(rand() * 5)],
    step,
    bays: Math.max(4, Math.round(((v - u) / step) * (1.2 + 0.9 * rand()))),
    lit: lit ?? 0.24 + 0.36 * rand(),
  }
})

const numberOf = (arr: string[], n: number) => arr[Math.floor(n * arr.length)]
// The projected optics plate carries air depth, pane reflectivity, and the
// horizontal source coordinate. Occluders overwrite all three together.
export function airDepth(d: number) {
  return Math.round(144 * Math.max(0, Math.min(1, (d - 970) / 1670)))
}
function front(
  plates: Plates,
  b: Block,
  w: number,
  h: number,
  side: boolean,
  sourceCenter: number,
  wall: Wall,
) {
  const { light: p, mask: m } = plates
  const { step: s, style: k, id } = b
  const rand = random(key(id) + (side ? 123 : 0))
  const interior = rooms(b, side)
  const { rhythm, finish } = elevation(b)
  const core = k === 'core'
  const near = b.d < 1300
  const lattice = k === 'lattice'
  const stone =
    core ||
    [
      'white',
      'masonry',
      'tower',
      'tile',
      'hotel',
      'brick',
      'blank',
      'lamp',
      'fins',
      'ruby',
      'frame',
      'stone',
      'ivory',
    ].includes(k)
  const thick = k === 'stone' || k === 'frame'
  const black = k === 'black'
  const dense = k === 'base' || k === 'ribbon' || k === 'ice' || k === 'neon'
  const glass = k === 'glass' || k === 'ribs'
  const edge = Math.min(
    w * 0.24,
    core
      ? w * 0.23
      : side
        ? 0
        : id === 'B3'
          ? w * 0.13
          : thick
            ? w * 0.17
            : k === 'ivory'
              ? 7
              : k === 'tower'
                ? 5
                : stone
                  ? w * 0.05
                  : 2,
  )
  const cap = side
    ? 7
    : id === 'B1'
      ? 32
      : lattice
        ? 36
        : thick
          ? 21
          : k === 'hotel'
            ? 25
            : s * 0.86 + rand() * 5
  const n = core ? 1 : side ? Math.max(2, Math.round(w / 3.4)) : b.bays
  const span = Math.max(1, w - 2 * edge)
  const floors = Math.floor((h - cap) / s)
  const v = core
    ? 62
    : black
      ? 11
      : k === 'ivory'
        ? 70
        : k === 'tower'
          ? 77
          : k === 'hotel'
            ? 69
            : k === 'tile'
              ? 90
              : k === 'brick'
                ? 72
                : k === 'white' || k === 'lamp'
                  ? 111
                  : stone
                    ? 59
                    : lattice
                      ? 30
                      : 19 + rand() * 16
  const warmth = k === 'brick' ? 22 : 0
  const tint = (q: number) => rgb((v + warmth) * q, (v + 5 - warmth) * q, (v + 17 - warmth) * q)
  const dark = side ? 0.5 + rand() * 0.21 : 0.9
  rect(
    p,
    0,
    0,
    w,
    h,
    fade(p, [0, 0], [w, h], tint(0.78 * dark), tint(1.14 * dark), tint(dark * 0.91), tint(1.42 * dark)),
  )
  rect(m, 0, 0, w, h, '#000')
  const reach = airDepth(b.d)
  rect(plates.optics, 0, 0, w, h, rgb(reach, 0, 0))
  const reflectivity =
    stone || core
      ? 0
      : finish === 'mirrored'
        ? 1
        : lattice
          ? 0.91
          : black
            ? 0.94
            : glass || finish === 'smoke'
              ? 0.74
              : 0.32
  const tilt = random(key(id + '.pane'))
  const slope = side ? 2.3 : 1.28
  const glints = Array.from({ length: n }, () => 0.63 + tilt() * 0.37)
  if (
    k === 'blank' ||
    k === 'fins' ||
    k === 'lamp' ||
    k === 'lantern' ||
    k === 'white' ||
    k === 'tower' ||
    k === 'frame'
  ) {
    rect(
      p,
      0,
      0,
      w,
      h,
      fade(p, [0, 0], [0, h], '#adbbf226', '#7ca2f14f', k === 'tower' ? '#96aff367' : '#c7dcffc5'),
    )
  }
  if (k === 'ivory' || k === 'hotel') {
    rect(
      p,
      0,
      h * 0.44,
      w,
      h * 0.56,
      fade(p, [0, h * 0.44], [0, h], '#cfc5a000', k === 'ivory' ? '#fffcdd85' : '#f9c59c27'),
    )
  }
  cladding(p, b, w, h, stone, side)
  if (id === 'C5') rect(p, 0, 0, w, h, fade(p, [0, 0], [0, h], '#47383860', '#473f4659', '#51679d1c'))
  if (id === 'C6') rect(p, 0, 0, w, h, fade(p, [0, 0], [0, h], '#483f3c67', '#54443773', '#88786c1d'))
  for (let j = 0; j < floors; j++) {
    const y = cap + j * s
    const pane = interior(j)
    const row = openings(side ? 'grid' : rhythm, n, span, j)
    if (core && j % 4 === 0) continue
    const service =
      !side &&
      !lattice &&
      h > 115 &&
      j > 1 &&
      (rhythm === 'piers' || rhythm === 'gallery' || rhythm === 'triplet') &&
      (j + (key(id) % 11)) % 10 === 0
    if (service) {
      rect(p, edge, y, span, s * 0.76, finish === 'bronze' ? '#271d1b' : '#121a22')
      for (let l = 1; l < s * 0.73; l += 1.6) rect(p, edge, y + l, span, 0.55, '#8295a65e')
      continue
    }
    const bank = rand(),
      ribbon = dense || black || k === 'bands' || k === 'ivory'
    const rowHeight =
      s *
      (lattice
        ? 0.76
        : thick
          ? 0.67
          : k === 'hotel'
            ? 0.36
            : k === 'tower'
              ? 0.54
              : k === 'fins'
                ? 0.79
                : glass
                  ? 0.59
                  : 0.43)
    const suiteLight = rand()
    let rate = Math.min(1, b.lit * (0.38 + bank * 1.49))
    if (k === 'ivory' && j === 0) rate = 0.98
    if (id === 'C1' && j > 0) rate = side ? 0.66 : 0.06 + 0.145 * bank
    if (id === 'B3' && j < 6) rate = 0.62
    if (id === 'A1' && j > 6) rate *= 0.42
    if (black && bank < 0.44) rate *= 0.13
    if ((id === 'B9' || id === 'B10') && j % 5 === 3) rate = 0.83
    if (b.d < 975) rate *= 0.58
    if (k === 'ribbon' && j % 9 === 0) rate = 0.82
    if (k === 'blank' || (k === 'fins' && j >= 6) || (k === 'lantern' && j < 5)) continue
    if (!stone || ribbon || thick || k === 'fins') {
      rect(
        p,
        edge,
        y - 0.65,
        w - edge * 2,
        rowHeight + 1.1,
        side ? '#0b111d' : k === 'ivory' ? '#273641' : '#0c1521',
      )
      rect(p, edge, y + rowHeight, w - edge * 2, s * 0.16, rgb(78, 99, 126, 0.24 + 0.5 * rand()))
    }
    if (!lattice && !black && k !== 'hotel' && k !== 'tower') {
      rect(p, 0, y - 0.97, w, near ? 1.2 : 0.75, rgb(8, 15, 27, 0.28 + rand() * 0.51))
      rect(p, 0, y + 0.28 + rowHeight, w, near ? 0.9 : 0.6, rgb(167, 187, 218, rand() * 0.27))
    }
    let on = rand() < rate,
      light = rand(),
      phase = rand()
    let bottom = y
    for (const [i, opening] of row.entries()) {
      const x = edge + opening.start + opening.pier
      const bay = opening.width - opening.pier
      if (opening.pier) {
        rect(
          p,
          x - opening.pier,
          y - 0.9,
          opening.pier,
          s,
          finish === 'bronze' ? '#443633' : stone ? '#747888' : '#203041',
        )
        rect(p, x - 0.5, y - 0.9, 0.65, s, '#090e19ab')
      }
      const grouped = rhythm === 'paired' || rhythm === 'triplet' || rhythm === 'gallery'
      if (
        i === 0 ||
        (grouped && !side
          ? opening.first
          : rand() < (k === 'ivory' ? 0.81 : ribbon ? 0.32 : glass ? 0.49 : 0.81))
      ) {
        on = rand() < rate
        light = rand()
        phase = rand()
      }
      const t = rand()
      const margin =
        bay *
        (!side && rhythm === 'punched' && !stone
          ? 0.23
          : k === 'hotel'
            ? 0.37
            : k === 'tower'
              ? 0.27
              : k === 'tile' || k === 'ruby' || k === 'brick'
                ? 0.22
                : stone && !ribbon && !thick
                  ? 0.16
                  : ribbon
                    ? 0.037
                    : lattice
                      ? 0.036
                      : 0.085)
      const dx = x + margin,
        dw = bay - 2 * margin
      const dh =
        rowHeight *
        (core
          ? 0.52
          : !side && rhythm === 'gallery' && j % 4 === 0
            ? 0.68
            : k === 'ivory' && j === 0
              ? 1.45
              : ribbon
                ? 0.84 + 0.16 * t
                : 0.94)
      if (stone) {
        rect(p, dx - 0.65, y - 0.83, dw + 1, dh + 1.38, '#0c131ef2')
        rect(p, dx, y + dh, dw + 0.6, 0.74, '#d7e3ff85')
      }
      const intensity = lattice
        ? 0.69 + 0.29 * t
        : k === 'ivory' && j === 0
          ? 1
          : k === 'hotel' || k === 'tower'
            ? 0.72 + 0.41 * light
            : black
              ? 0.79 + 0.37 * light
              : 0.49 + 0.35 * light + 0.18 * suiteLight + 0.25 * t
      bottom = Math.max(bottom, y + dh)
      wall.window(dx, y, dw, dh, on, intensity)
      pane(p, i, dx, y, dw, dh, on, intensity)
      if (reflectivity > 0) {
        const sampleX = sourceCenter + (w * 0.5 - dx - dw * 0.5) * slope
        const strength = reflectivity * glints[i] * (on ? 0.37 : 1) * (side ? 1 : 0.88)
        if (sampleX > 0 && sampleX < lens.width)
          rect(
            plates.optics,
            dx,
            y,
            dw,
            dh,
            rgb(
              reach,
              255 * strength,
              (255 * strength * (sampleX + lens.pad)) / (lens.width + 2 * lens.pad),
            ),
          )
      }
      if (on) {
        // Red values below 128 carry a fixed fixture level. The upper
        // interval is reserved for the phase of switchable office suites.
        const steady = lattice
          ? 59
          : id === 'C1' || id === 'B3' || id === 'A1'
            ? 52
            : b.d > 1850
              ? 103
              : 110
        const marker = steady === 110 && phase < 0.43 ? 144 + phase * 243 : steady
        rect(m, dx, y, dw, dh, rgb(marker, 0, 0))
      }
      if ((id === 'B2' || id === 'A1') && on) {
        rect(p, dx, y, dw, dh * 0.43, t < 0.62 ? '#d2ffffcc' : '#dbe9ff93')
      }
      if (lattice || glass || (thick && id !== 'B3')) {
        rect(p, x - 0.34, y - 2, lattice ? 1.05 : 0.71, s, '#0d1726e6')
        rect(p, x + 0.51, y - 2, 0.49, s, '#8cabc434')
      }
    }
    wall.ledge(edge, Math.max(bottom, y + s * 0.9), span)
    if (ribbon && rand() < 0.35) rect(p, edge, y + rowHeight + 1, w - 2 * edge, 1, '#0e1628ae')
  }
  if (k === 'fins' || k === 'stone' || k === 'lantern' || k === 'ribs') {
    for (let i = 0; i <= n; i += k === 'stone' && !side ? 2 : 1) {
      const x = edge + (i * span) / n
      const h0 = k === 'fins' ? s * 6.86 : h
      rect(
        p,
        x - 1.4,
        cap - 2,
        2.8,
        h0,
        k === 'stone' ? '#62677b' : k === 'ribs' ? '#38435a' : k === 'fins' ? '#8b9cb7' : '#b6d5fb',
      )
      rect(p, x + 0.6, cap - 2, 1.3, h0, '#09162ca6')
    }
  }
  if (core) {
    rect(p, 0, 0, w * 0.12, h, '#1118278a')
    rect(p, w * 0.84, 0, w * 0.16, h, '#080c167a')
    rect(p, w * 0.12, 0, 0.84, h, '#c4c7cf96')
  }
  if (k === 'fins' || k === 'blank') {
    const y = k === 'fins' ? s * 6.67 : 0
    rect(
      p,
      0,
      y,
      w,
      h - y,
      k === 'fins'
        ? fade(p, [0, y], [w * 0.35, h], '#556486', '#8295c0', '#9bb9e8', '#d7ebff')
        : fade(p, [0, y], [w * 0.45, h], '#242e43', '#5c6b8d', '#8eabd4', '#c5deff'),
    )
    for (let j = y + 14; j < h; j += 16) rect(p, 0, j, w, 0.65, '#8494b538')
    if (k === 'fins' && !side) {
      rect(p, 0, y, w * 0.2, h - y, '#668bc356')
      rect(p, 0, y, w, 9, '#546b8a60')
      p.strokeStyle = '#5f82d298'
      p.lineWidth = 4
      p.beginPath()
      p.arc(w * 0.39, h * 0.73, 10, 0, 6.283)
      p.stroke()
      line(p, [w * 0.33, h * 0.73 - 7], [w * 0.44, h * 0.73 + 7], '#849adfaa', 3)
    }
  }
  if (k === 'ivory') {
    rect(p, 0, 0, w, h, fade(p, [0, 0], [0, h], '#bcc3cc03', '#afb6c10e', '#ebe9cf1c'))
    if (!side) rect(p, 0, cap + s * 10, w, 4, '#1e2d3b')
  }
  if (id === 'B1' && !side) {
    rect(p, w - edge, 0, edge, h, fade(p, [w - edge, 0], [w, 0], '#716e80', '#666573', '#8a8797'))
    rect(p, 0, 0, edge, h, '#72697770')
  }
  if (id === 'B3' && !side) {
    rect(p, 0, 0, w * 0.23, h, fade(p, [0, 0], [w * 0.23, 0], '#a598a2', '#67758c', '#455064'))
    rect(p, w * 0.185, 0, w * 0.022, h, '#373644b0')
    rect(p, 0, 0, w, cap - 4, '#6f707ac7')
  }
  if (thick) {
    rect(p, edge - 4, cap, 4, h - cap, '#0e172e')
    rect(p, edge, cap - 3, w - edge * 2, 4, '#171f31')
    rect(p, w - edge + 1, cap, 1, h, '#b3c6e995')
  }
  rect(p, 0, 0, w, 2, '#bcd3ff43')
  rect(p, 0, h * 0.9, w, h * 0.1, fade(p, [0, h * 0.9], [0, h], '#111b2900', '#050b149a'))
  if (!side) {
    if (k === 'lattice') {
      rect(plates.feed, w * 0.45, 61, 18, 7, '#000')
      rect(plates.optics, w * 0.45, 61, 18, 67, rgb(reach, 0, 0))
      // Red aviation marker and six blue panels have separate circuits.
      rect(p, w * 0.45, 61, 18, 7, '#fe5060')
      halo(p, w * 0.52, 64, 14, '#f4273e', 0.5)
      halo(m, w * 0.52, 103, 46, '#00ffff', 0.6)
      for (let i = 1; i <= 6; i++) {
        rect(p, w * 0.45, 61 + i * 10, 18, 7, '#263645ce')
        rect(plates.feed, w * 0.45, 61 + i * 10, 18, 7, '#000')
        rect(m, w * 0.45, 61 + i * 10, 18, 7, '#00ffff')
        rect(p, w * 0.45 + 4, 61 + i * 10, 7, 7, '#587295')
      }
    }
    if (k === 'ruby') {
      for (let i = 0; i < 3; i++)
        for (let j = 0; j < 3; j++) {
          rect(p, 7 + i * 12, 7 + j * 11, 8, 8, '#fe3649')
          rect(p, 9 + i * 12, 9 + j * 11, 4, 4, '#ffb1a4')
        }
      halo(p, 22, 22, 27, '#ff192a', 0.49)
    }
    if (k === 'lantern') {
      rect(p, 1, cap + 12, w * 0.61, 47, '#d4fbff')
      for (let i = 0; i < 9; i++) rect(p, i * 9, 0, 2, h, '#cdf5ffc4')
      halo(p, w * 0.38, cap + 34, 76, '#579cff', 0.88)
    }
    if (k === 'ice' || k === 'neon' || id === 'B5' || id === 'C1') {
      const col =
        k === 'ice' ? '#9acdff' : k === 'neon' ? '#8887ff' : id === 'C1' ? '#ffdfa8' : '#65fff2'
      rect(p, w * 0.06, 5, w * (id === 'C1' ? 0.65 : 0.87), 3, col)
      rect(p, w * 0.14, 6, w * 0.69, 1.2, '#fff')
      halo(p, w * 0.52, 7, w * 0.49, col, 0.33)
    }
    const sign =
      k === 'lattice' ||
      k === 'amber' ||
      k === 'neon' ||
      id === 'C7' ||
      id === 'B1' ||
      id === 'B9' ||
      (rand() < 0.34 && id.startsWith('infill') && b.d > 1100 && w > 29 && !core && k !== 'base')
    if (sign) {
      const col =
        id === 'C7'
          ? '#c3f6ff'
          : k === 'amber' || id === 'B1'
            ? '#ffe098'
            : k === 'neon'
              ? '#6a7dff'
              : rand() < 0.12
                ? '#ff3a61'
                : '#aacfff'
      const size = id === 'C7' ? w * 0.86 : w * (0.2 + rand() * 0.32)
      const sx = k === 'lattice' ? w * 0.43 : (w - size) * rand()
      const sy = id === 'C7' ? 3 : k === 'lattice' ? 7 : id === 'B1' ? -8 : 3
      const sh = id === 'C7' ? 23 : k === 'lattice' ? 9 : id === 'B1' ? 12 : 2.3 + rand() * 4
      rect(p, sx - 1, sy - 1, size + 2, sh + 3, '#122339')
      rect(p, sx, sy, size, sh, col)
      rect(plates.feed, sx, sy, size, sh, '#000')
      rect(m, sx, sy, size, sh, '#6e0000')
      for (let x = 0; x < size - 2; x += 3.55)
        rect(p, sx + x, sy + rand(), 1.4 + rand() * 2.1, sh * 0.87, rand() < 0.7 ? '#fff' : '#daeffe90')
      halo(p, sx + size * 0.5, sy + sh * 0.5, size * 0.56, col, 0.34)
    }
  }
  if (!side) {
    // Lit entries sit below the office grid, behind the nearer roofs.
    const detail = random(key(id) + 832)
    const colors = ['#ffdaa7', '#adddff', '#eefcff', '#96c7fa']
    for (let i = 0; i < Math.ceil(w / 8); i++) {
      const x = detail() * w
      const tint = numberOf(colors, detail())
      const height = detail() * s * 0.97
      rect(p, x, h - height - 3, 2 + detail() * 8, height, tint)
      rect(p, x, h - height, 1.1, height, '#1a2e4b9f')
      halo(p, x, h - 4, s * 0.9, tint, 0.45)
    }
    for (let i = 0; i < (w * h) / 32; i++) {
      const x = detail() * w,
        y = detail() * h
      rect(
        p,
        x,
        y,
        detail() * 4 + 0.7,
        detail() * 2 + 0.3,
        detail() < 0.75 ? rgb(5, 13, 25, detail() * 0.21) : rgb(169, 210, 245, detail() * 0.22),
      )
    }
    if (id === 'B9' || id === 'B10' || id === 'F2') {
      rect(p, 0, 0, w, h, fade(p, [0, 0], [w, h], '#00071586', '#01081520', '#03133345'))
    }
    if (id === 'C1') {
      rect(p, w * 0.05, 2, w * 0.13, 10, '#303342')
      rect(p, w * 0.07, 5, w * 0.084, 3, '#f69183')
      rect(p, w * 0.16, 6, w * 0.02, 4, '#b5ddff')
    }
    if (id === 'B8' || id === 'infill--17-452') {
      const x = id === 'B8' ? w * 0.35 : w * 0.46
      rect(p, x, -5, w * 0.31, 5, '#e64b4f')
      rect(p, x + 2, -3, w * 0.23, 1.8, '#fff8da')
      halo(p, x + w * 0.12, -2, 14, '#ef2434', 0.43)
    }
    if (b.d < 975) rect(p, 0, 0, w, h, b.d < 910 ? '#0b0c0d92' : '#0a0e182e')
    if (id === 'C1')
      rect(p, 0, h * 0.54, w, h * 0.46, fade(p, [0, h * 0.54], [0, h], '#bdd8ff09', '#dfe1ed75'))
  }
}
export function building(plates: Plates, b: Block) {
  const { light: p, mask: m } = plates
  const { x, d, width, height, depth, id } = b
  const left = x - width / 2,
    right = x + width / 2
  const yaw =
    (random(key(b.lot ?? id) + 420)() - 0.5) * (id === 'B7' ? 0 : id.startsWith('infill') ? 0.29 : 0.19)
  const frontL = d - width * yaw * 0.5,
    frontR = d + width * yaw * 0.5
  const a = project(left, height, frontL),
    z = project(right, height, frontR),
    u = project(left - yaw * depth, height, frontL + depth),
    v = project(right - yaw * depth, height, frontR + depth)
  const span = z[0] - a[0]
  const rand = random(key(id) + 90)
  const roof = [u, v, z, a]
  poly(p, roof, '#111d2c')
  poly(plates.feed, roof, '#000')
  poly(m, roof, '#000')
  const roofDepth = rgb(airDepth(d), 0, 0)
  poly(plates.optics, roof, roofDepth)
  for (let i = 0; i < 16; i++) {
    const t = rand(),
      y = u[1] + (a[1] - u[1]) * t
    const sx = u[0] + (a[0] - u[0]) * t + rand() * span * 0.72
    rect(p, sx, y, span * 0.24 * rand(), 1 + rand() * 2, rand() < 0.5 ? '#222d3a' : '#0c131d')
  }
  if (b.style !== 'base' && (b.d < 1750 || rand() < 0.48))
    for (let i = 0; i < Math.min(5, Math.ceil(span / 32)); i++) {
      const w = span * (0.04 + 0.28 * rand()),
        hh = rand() * Math.min(span * 0.12, 12) + 1
      const l = u[0] + rand() * (span - w),
        y = u[1] + (a[1] - u[1]) * rand() * 0.81
      roofPlant(p, l, y, w, hh, key(id) + Math.floor(l * 11))
      rect(plates.feed, l, y - hh, w, hh, '#000')
      rect(m, l, y - hh, w, hh, '#000')
      rect(plates.optics, l, y - hh, w, hh, roofDepth)
      if (rand() < 0.46) line(p, [l + 1, y], [l + 1, y - hh - 11 * rand()], '#25303e', 1.1)
    }
  function face(l: Point, r: Point, base: Point, side: boolean) {
    const w = r[0] - l[0],
      height = base[1] - l[1]
    if (w < 0.1 || height < 0.1) return
    for (const ctx of [p, m, plates.optics, plates.feed]) {
      ctx.save()
      ctx.transform(1, (r[1] - l[1]) / w, (base[0] - l[0]) / height, 1, l[0], l[1])
      ctx.beginPath()
      ctx.rect(0, side ? 0 : -10, w + 0.2, height + 10)
      ctx.clip()
    }
    const across = side ? (l[0] < 817 ? 1 : -1) * 210 : (yaw < 0 ? -1 : 1) * 154 + yaw * 1280
    const wall = plates.circuits.wall(
      plates.feed,
      b,
      w,
      height,
      yaw,
      !side ? 'front' : l === z ? 'right' : 'left',
    )
    front(plates, b, w, height, side, (l[0] + r[0]) * 0.5 + across, wall)
    wall.publish()
    for (const ctx of [p, m, plates.optics, plates.feed]) ctx.restore()
  }
  if (v[0] > z[0]) face(z, v, project(right, 0, frontR), true)
  else face(u, a, project(left - yaw * depth, 0, frontL + depth), true)
  face(a, z, project(left, 0, frontL), false)
  line(p, a, z, '#0a121ec7', 1)
  // Service pipes, independently spaced vents and the occasional stairwell.
  const plant = random(key(id) + 943)
  if (b.d < 1520) {
    for (let i = 0; i < span / 7; i++) {
      const t = plant(),
        x = a[0] + t * span,
        y = a[1] + t * (z[1] - a[1]) - (a[1] - u[1]) * 0.37
      const h = 1 + plant() * 4
      rect(p, x, y - h, 1.2 + plant() * 4, h, plant() < 0.6 ? '#070f1a' : '#222d3c')
      rect(p, x, y - h, 1 + plant() * 3, 0.62, plant() < 0.08 ? '#82a9da' : '#485062')
    }
  }
  if (id.startsWith('A') || (rand() < 0.23 && b.d > 1500)) {
    for (const q of [a, z]) beacon(plates, q[0] + (q === a ? 3 : -4), q[1] - 3, 1 + rand() * 2.65)
  }
}
