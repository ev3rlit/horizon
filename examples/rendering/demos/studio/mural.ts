import { mat, obj, rot } from '../kit'
import type { Demo, Instance, TextureData } from '../spec'
import { shore } from './coast'
import { residentPages } from './pages'

const side = 256,
  span = 32
const ink = [19, 37, 69],
  paper = [247, 215, 158],
  sun = [244, 95, 50],
  wave = [28, 134, 144]
const glyphs = ['111100110011111', '111001111100111']
function print(x: number, y: number) {
  const t = x / side,
    h = y / side
  const d = Math.hypot((t - 0.65) * 2, h - 0.33)
  let c = d < 0.215 ? sun : d < 0.23 ? ink : paper
  for (let i = 0; i < 4; i++) {
    const curve = 0.54 + 0.105 * i + 0.11 * Math.sin(t * 8 + 0.4 * i) + 0.04 * Math.cos(t * 25 - i * 0.5)
    if (h > curve) c = i % 2 ? ink : wave
    if (Math.abs(h - curve) < 0.009) c = paper
  }
  if (Math.abs(d - 0.29) < 0.004 || Math.abs(d - 0.34) < 0.004) c = ink
  if (x >= 18 && x < 34 && y >= 24 && y < 44) {
    const gx = Math.floor((x - 18) / 2) % 4,
      gy = Math.floor((y - 24) / 4)
    if (gx < 3 && glyphs[+(x >= 26)][gy * 3 + gx] === '1') c = ink
  }
  if (x % 16 === 0 || y % 32 === 0) c = c.map((n) => n * 0.66)
  return [...c, 255]
}
export function raster(id: number, rough = false) {
  const tile = new Uint8Array(4 * span * span)
  for (let y = 0; y < span; y++)
    for (let x = 0; x < span; x++) {
      const scale = rough ? 8 : 1
      tile.set(
        print(
          (id % 8) * span + Math.floor(x / scale) * scale + Math.floor(scale / 2),
          Math.floor(id / 8) * span + Math.floor(y / scale) * scale + Math.floor(scale / 2),
        ),
        4 * (x + y * span),
      )
    }
  return tile
}
export function atlas(get: (id: number) => Uint8Array): TextureData {
  const pixels = new Uint8Array(side * side * 4)
  for (let i = 0; i < 64; i++) {
    const tile = get(i)
    for (let row = 0; row < span; row++)
      pixels.set(
        tile.subarray(4 * row * span, 4 * (row + 1) * span),
        4 * ((Math.floor(i / 8) * span + row) * side + (i % 8) * span),
      )
  }
  return { id: 'tessera', encoding: 'color', width: side, height: side, pixels }
}
const wall = [
  ...shore,
  { ...mat('glaze', '#ffffff', 0.37), textures: { baseColor: 'tessera' } },
  mat('wet', '#224451', 0.09, 0.31),
  mat('ground', '#8b8883', 0.92),
]
export const mural: Demo = {
  id: 2,
  title: '타일 벽화와 젖은 바닥',
  subtitle: '화면을 가로지르는 물결과 글자가 복원되는 과정을 살펴보세요.',
  actions: ['순간이동', '전면·타일', '타일 비우기·복원', '누락·복구', '발자국 쓰기', '근접·전체'],
  create() {
    const pages = residentPages(64, span ** 2 * 4, raster)
    const low = Array.from({ length: 64 }, (_, i) => raster(i, true))
    const original = atlas(raster)
    const structure: Instance[] = [
      obj('mural', 'box', 'glaze', [0, 3.68, 0], [12, 6, 0.25]),
      obj('frame', 'box', 'basalt0', [0, 3.42, -0.35], [21, 8, 0.5]),
    ]
    for (let i = 0; i < 15; i++)
      for (const sign of [-1, 1])
        structure.push(
          obj(
            'slat' + sign + 's' + i,
            'box',
            i % 2 ? 'beam' : 'gilt',
            [sign * (6.25 + i * 0.24), 3.56, 0.14],
            [0.11, 7.55, 0.33],
          ),
        )
    for (const sign of [-1, 1]) {
      structure.push(
        obj('trim' + sign, 'box', 'gilt', [0, 3.68 + sign * 3.1, 0.16], [12.32, 0.12, 0.23]),
      )
      for (let i = 0; i < 3; i++)
        structure.push(
          obj(
            'jar' + sign + 'j' + i,
            'sphere',
            i ? 'copper' : 'tile',
            [sign * (6.7 - i * 0.42), 0.4, 1.6 + i * 0.58],
            [0.7, 0.94, 0.7],
          ),
        )
    }
    let flip = false,
      full = false,
      empty = false,
      fault = false,
      near = false
    const wet = new Set<number>()
    let old = '',
      textures: TextureData[] = []
    return ({ time, action }) => {
      if (action === '순간이동') flip = !flip
      if (action === '전면·타일') full = !full
      if (action === '타일 비우기·복원') {
        empty = !empty
        full = false
      }
      if (action === '누락·복구') {
        fault = !fault
        full = false
      }
      if (action === '근접·전체') near = !near
      if (action === '발자국 쓰기') {
        if (wet.size === 10) wet.clear()
        else for (let i = 0; i < 2; i++) wet.add((9 - wet.size) * 18 + 8 + (wet.size % 2))
      }
      const x = flip ? 5 : -5
      const priority = low.map((_, i) => i).sort((a, b) => (flip ? -1 : 1) * ((a % 8) - (b % 8)))
      const stats = pages.tick(
        time,
        priority,
        empty ? 0 : near ? 32 : 64,
        fault ? (flip || !near ? 29 : 26) : undefined,
      )
      const key = full ? 'full' : low.map((_, i) => +!!pages.get(i)).join('')
      if (old !== key) {
        textures = [full ? original : atlas((i) => pages.get(i) ?? low[i])]
        old = key
      }
      const instances = structure.slice()
      for (let i = 0; i < 180; i++)
        instances.push(
          obj(
            'tile' + i,
            'box',
            wet.has(i) ? 'wet' : 'ground',
            [((i % 18) - 8.5) * 0.86, 0, Math.floor(i / 18) * 0.88 + 0.5],
            [0.85, 0.13, 0.87],
          ),
        )
      if (near) instances.push(obj('edge', 'box', 'gilt', [0, 0.38, 0.13], [12, 0.4, 0.4], rot()))
      return {
        instances,
        surfaces: wall,
        textures,
        cut: action === '순간이동',
        eye: near ? [x, 4.8, 2.3] : [x * 0.72 + Math.sin(time * 0.32), 3.6, 10.4],
        target: near ? [x * 0.75, 4.45, 0] : [0, 3.1, 0],
        metrics: {
          표시: full ? '전체' : '타일',
          상주: stats.ready + ' / 64',
          '젖은 셀': wet.size,
          '원본 차이': textures[0] === original ? 0 : 64 - stats.ready,
        },
        note: full
          ? '원본 256 × 256 색상입니다.'
          : empty
            ? '상위 밉으로 전환해도 바닥에 남은 흔적은 유지됩니다.'
            : fault
              ? '누락한 타일은 상위 밉으로 표시합니다.'
              : near
                ? '근접 모드는 절반의 슬롯만 사용합니다. 순간이동으로 반대편을 불러오세요.'
                : '벽화는 8 × 8개 타일을 한 장으로 합쳐 게시합니다.',
      }
    }
  },
}
