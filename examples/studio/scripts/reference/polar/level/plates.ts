// The photograph never enters the light transport code. This comparison
// subtracts exactly one linear contribution, before the sRGB conversion.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { decodePfm, layers, preview, type Image } from '../../../../../../packages/reference/src/film'
import { frame } from '../../../../polar-relay/reference/station'
import { sha256 } from '../../../../../../scripts/reference/record'
import { out } from '../render'
import type { Plate } from '../viewer'
import { winterHash } from './trace'

function checked(name: string, hash: string) {
  const buf = readFileSync(join(out, name))
  assert.equal(sha256(buf), hash, name)
  return buf
}

// Ratios are sums of linear luminance in fixed rectangles of the full
// frame. Include the sky as direct light after its first diffuse bounce.
function energy(image: Image, region: number[]) {
  const [x0, y0, x1, y1] = region
  let sum = 0
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * image.width + x) * 3
      sum += 0.2126 * image.rgb[i] + 0.7152 * image.rgb[i + 1] + 0.0722 * image.rgb[i + 2]
    }
  return sum
}
export function contributions(total: Image, direct: Image, indirect: Image, emission: Image) {
  const without = { width: total.width, height: total.height, rgb: new Float64Array(total.rgb.length) }
  let peak = 0
  for (const image of [total, direct, indirect, emission]) {
    assert.equal(image.width, frame.width)
    assert.equal(image.height, frame.height)
  }
  for (let i = 0; i < total.rgb.length; i++) {
    const a = direct.rgb[i],
      b = indirect.rgb[i],
      e = emission.rgb[i],
      t = total.rgb[i]
    assert.ok(a >= 0 && b >= 0 && e >= 0 && t >= 0)
    without.rgb[i] = a + e
    peak = Math.max(peak, Math.abs(t - a - b - e) / Math.max(1, t))
  }
  assert.ok(peak <= 2e-7, 'The exported light passes do not sum to the total')
  const rects = {
    stairBase: [168, 566, 278, 637],
    facade: [516, 446, 564, 510],
    litSnow: [594, 576, 667, 590],
    snow: [222, 755, 734, 899],
    underBridge: [1014, 591, 1132, 664],
  }
  const regions = Object.fromEntries(
    Object.entries(rects).map(([name, rect]) => {
      const all = energy(total, rect)
      assert.ok(all > 0)
      return [
        name,
        {
          rect,
          direct: energy(direct, rect) / all,
          indirect: energy(indirect, rect) / all,
          emission: energy(emission, rect) / all,
        },
      ]
    }),
  )
  return { without, peak, regions }
}

export function winterPlates() {
  const scene = sha256(readFileSync(join(out, 'level.json')))
  const plates: Plate[] = []
  const record = (name: string) =>
    existsSync(join(out, name)) ? JSON.parse(readFileSync(join(out, name), 'utf8')) : null
  const cycles = record('Polar-Relay-Winter.json')
  if (
    cycles?.scene === scene &&
    cycles.percent === 100 &&
    cycles.view === 'main' &&
    ['cycles.py', 'materials.py', 'harvest.py'].every(
      (n) => cycles.scripts?.[n] === sha256(readFileSync(new URL(n, import.meta.url))),
    )
  ) {
    plates.push({
      id: 'winter',
      name: '설원 · Blender Cycles',
      note:
        'Blender Cycles · ' +
        cycles.samples +
        ' spp · 2K 원본 재질, 적설, 체적 안개, 눈발과 빛 번짐을 포함한 별도 렌더',
      bytes: checked('Polar-Relay-Winter.png', cycles.png),
    })
  }
  const web = record('level-check.json')
  if (web?.plan === scene && web.file === sha256(readFileSync(join(out, 'level.html')))) {
    plates.push({
      id: 'walk',
      name: '설원 · WebGL 걷기',
      note: '걷기 화면의 원래 구도 · WebGL 2 래스터화 · 주변 광원과 하늘빛을 근사한 결과로 패스 트레이싱 출력은 사용하지 않습니다.',
      bytes: checked('level-main.png', web.views.main.images.auto),
    })
  }
  const root = 'winter-path'
  const stats = record(join(root, 'stats.json'))
  if (
    stats?.scene !== scene ||
    stats.source !== winterHash() ||
    stats.view !== 'main' ||
    stats.mode !== 'path' ||
    stats.width !== frame.width ||
    stats.height !== frame.height
  )
    return { scene, plates }
  assert.equal(stats.rays.camera, frame.width * frame.height * stats.spp)
  assert.equal(stats.nonFinite, 0)
  assert.ok(stats.maxPassError < 1e-10)
  const file = (name: string) => checked(join(root, name), stats.files[name])
  const [total, direct, indirect, emission] = layers.map((k) => decodePfm(file(k + '.pfm')))
  const { without, peak, regions } = contributions(total, direct, indirect, emission)
  const off = preview(without)
  writeFileSync(join(out, root, 'without-indirect.png'), off)
  const note = 'Everlight CPU · ' + stats.spp + ' spp · 0 EV · '
  plates.push(
    {
      id: 'winterPath',
      name: '설원 · Everlight 패스 트레이싱',
      bytes: file('preview.png'),
      note:
        note +
        '원본 메시와 눈의 높이를 추적한 확산 반사 결과입니다. 안개, 눈발, 빛 번짐과 디노이즈는 적용하지 않았습니다.',
    },
    {
      id: 'without',
      name: '설원 · 간접광 제외',
      bytes: off,
      note: note + '같은 렌더에서 카메라에 보이는 광원과 직접광만 선형 공간에서 더했습니다.',
    },
    {
      id: 'direct',
      name: '설원 · 직접광만',
      bytes: file('direct.png'),
      note: note + '광원 또는 하늘에서 온 빛이 표면에 한 번 반사된 성분입니다.',
    },
    {
      id: 'indirect',
      name: '설원 · 간접광만',
      bytes: file('indirect.png'),
      note: note + '눈이나 벽 등 표면에서 두 번 이상 반사된 빛만 표시합니다.',
    },
    {
      id: 'emission',
      name: '설원 · 광원과 하늘만',
      bytes: file('emission.png'),
      note: note + '카메라가 표면 반사를 거치지 않고 직접 본 광원과 하늘입니다.',
    },
  )
  return {
    scene,
    plates,
    light: {
      spp: stats.spp,
      source: stats.source,
      peak,
      regions,
      stats: sha256(readFileSync(join(out, root, 'stats.json'))),
    },
  }
}
