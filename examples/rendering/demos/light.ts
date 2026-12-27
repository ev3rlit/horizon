import { uplands } from './uplands'
import { latheMesh } from '@everlight/rendering/host'
import { mat, obj, rot, rng, beam } from './kit'
import type { Demo, Instance, TextureData } from './spec'

const skyActions = ['망원 전환', '바람 반전', '제출 순서 교환', '두 번째 뷰 거절', '갱신 예산 변경']
export const sky: Demo = {
  id: 4,
  title: '두 카메라의 하늘',
  subtitle: '능선의 두 시점에서 구름 그림자를 따라가며 순서를 바꿔 보세요.',
  actions: skyActions,
  create() {
    let zoom = false,
      reverse = false,
      wind = 13,
      budget = 4
    const random = rng(13),
      surfaces = [
        mat('leaf', '#294b43'),
        mat('root', '#654631'),
        mat('hill', '#869458'),
        mat('ridge', '#ebe9e2'),
        mat('snow', '#d9dbdb'),
        mat('rust', '#ba3d20'),
        mat('chalk', '#f3dbc3'),
      ]
    const instances: Instance[] = [obj('ground', 'box', 'hill', [0, -1, 0], [500, 2, 500])]
    const meshes = uplands()
    instances.push(obj('pass', 'divide', 'ridge', [0, 0, 0]))
    for (let i = 0; i < 430; i++) {
      const x = random() * 145 - 72,
        z = random() * 74 - 72,
        h = 2 + random() ** 1.8 * 9
      if (Math.abs(x) < 16 && z > -21) continue
      instances.push(
        obj('trunk' + i, 'cylinder', 'root', [x, h * 0.25, z], [h * 0.06, h * 0.5, h * 0.06]),
        obj('crown' + i, 'spruce', 'leaf', [x, h * 0.1, z], [h * 0.44, h * 0.9, h * 0.44], rot(i * 1.2)),
      )
    }
    for (let i = -2; i <= 2; i++) {
      const x = i * 6,
        z = -12 + Math.cos(i * 7) * 4
      instances.push(obj('mill' + i, 'box', 'chalk', [x, 1.4, z], [4.4, 2.8, 3.5]))
      instances.push(
        obj('door' + i, 'box', 'root', [x, 0.91, z + 1.763], [0.8, 1.82, 0.06]),
        obj('stack' + i, 'box', 'ridge', [x + 1.24, 3.8, z + 0.32], [0.46, 1.45, 0.48]),
        obj('cap' + i, 'box', 'rust', [x + 1.24, 4.56, z + 0.32], [0.57, 0.16, 0.57]),
      )
      for (const side of [-1, 1]) {
        instances.push(
          obj(
            'pane' + i + '.' + side,
            'box',
            'leaf',
            [x + side * 1.36, 1.55, z + 1.76],
            [0.78, 0.96, 0.07],
          ),
          obj(
            'frame' + i + '.' + side,
            'box',
            'chalk',
            [x + side * 1.36, 1.55, z + 1.805],
            [0.06, 0.96, 0.045],
          ),
          obj(
            'sill' + i + '.' + side,
            'box',
            'chalk',
            [x + side * 1.36, 1.55, z + 1.805],
            [0.8, 0.06, 0.045],
          ),
        )
      }
      for (const sign of [-1, 1])
        instances.push(
          obj(
            'roof' + i + ':' + sign,
            'box',
            'rust',
            [x, 3.22, z + sign * 0.97],
            [4.9, 0.24, 2.35],
            rot(0, sign * 0.48),
          ),
        )
    }
    for (let i = 0; i < 36; i++) {
      const x = i - 17.5
      if (Math.abs(x) < 2) continue
      instances.push(
        obj('fence' + i, 'box', 'root', [x, 0.48, -3], [0.098, 0.97, 0.098]),
        obj('rail' + i, 'box', 'root', [x, 0.72, -3], [1, 0.12, 0.09]),
      )
    }
    for (let i = 0; i < 165; i++) {
      const x = 28 * random() - 14,
        z = 14 * random() - 6,
        r = random() * 0.33 + 0.14
      if (Math.abs(x) < 2) continue
      instances.push(
        obj(
          'weed' + i,
          i % 7 ? 'cone' : 'rock',
          i % 7 ? 'leaf' : 'ridge',
          [x, 0.08, z],
          [r, r * 2.2, r],
          rot(i, 0.24),
        ),
      )
    }
    return ({ action, time }) => {
      if (action === skyActions[0]) zoom = !zoom
      if (action === skyActions[1]) wind = -wind
      if (action === skyActions[2]) reverse = !reverse
      if (action === skyActions[4]) budget = budget === 4 ? 1 : 4
      return {
        eye: [7, 4, 13],
        target: [0, 6, -16],
        fov: 1.15,
        iso: 292,
        secondary: { eye: [-16, 10, 12], target: [0, 5, -18], fov: zoom ? 0.52 : 1.15 },
        reverse,
        reject: action === skyActions[3],
        sun: [-0.68, -0.5, -0.41],
        budget,
        meshes,
        surfaces,
        instances,
        environment: { 'weather.wind': [wind, 0, 3], 'weather.cloudCoverage': 0.36 },
        mode: { clouds: true },
        metrics: {
          풍속: wind + ' m/s',
          시각: time.toFixed(2) + ' s',
          제출: reverse ? 'B → A' : 'A → B',
          '갱신 예산': budget,
        },
      }
    }
  },
}

export type Finish = {
  kind: number
  wet: boolean
  flat: boolean
  rough: boolean
  normal: boolean
  exposed: boolean
}
const finishes = ['황동', '청록 도장', '이끼', '현무암']
const paints = ['#d09a51', '#247682', '#667738', '#686664']
const sampleActions = [
  '재질 교체',
  '젖음 전환',
  '만화풍 전환',
  '거칠기 변경',
  '노멀 전환',
  '노출 변경',
  '저장',
  '다시 불러오기',
  '회전 정지',
]
export function pattern(s: Finish): TextureData[] {
  const random = rng(879)
  const size = 256
  const height = (x: number, y: number) =>
    Math.sin(x * 0.3 + Math.cos(y * 0.17)) * Math.cos(y * 0.42) + 0.45 * Math.sin(y * 0.07 + x * 0.82)
  const buffers = Array.from({ length: 3 }, () => new Uint8Array(size * size * 4))
  for (let j = 0; j < size; j++)
    for (let i = 0; i < size; i++) {
      const p = (j * size + i) * 4,
        h = height(i, j),
        grain = random() - 0.5
      const boundary =
        110 + 3.5 * h + 23 * Math.sin((i * Math.PI) / 128) + 7 * Math.cos((i * Math.PI) / 32 + 0.7)
      const damp = s.wet ? Math.max(0, Math.min(1, (j - boundary + 3) * 0.17)) : 0
      const v = Math.min(1, 0.83 + (h * 0.085 + grain * 0.21) * (s.kind >= 2 ? 1 : 0.25))
      const gray = Math.round((s.flat ? (v > 0.84 ? 1 : v > 0.75 ? 0.82 : 0.58) : v) * (255 - 67 * damp))
      buffers[0].set([gray, gray, gray, 255], p)
      buffers[1].set([255, Math.round(255 - damp * 188), 255, 255], p)
      const power = !s.normal ? 0 : s.kind === 2 ? 48 : s.kind === 1 ? 5 : 18
      buffers[2].set(
        [
          128 + power * (height(i + 1, j) - h + grain),
          128 + power * (height(i, j + 1) - h - grain),
          255,
          255,
        ],
        p,
      )
    }
  return buffers.map((pixels, i) => ({
    id: ['tone', 'coat', 'bump'][i],
    encoding: i ? 'data' : 'color',
    pixels,
    width: size,
    height: size,
  }))
}
export const samples: Demo = {
  id: 5,
  title: '재질 진열대',
  subtitle: '같은 표면의 젖음 경계와 반사광을 바꿔 보고 저장한 재질을 다시 불러오세요.',
  actions: sampleActions,
  create() {
    const bowl = latheMesh('bowl', {
      points: [
        [0, -0.5],
        [0.21, -0.5],
        [0.25, -0.47],
        [0.24, -0.39],
        [0.268, -0.348],
        [0.309, -0.31],
        [0.355, -0.26],
        [0.392, -0.21],
        [0.41, -0.15],
        [0.431, -0.09],
        [0.442, -0.01],
        [0.438, 0.06],
        [0.416, 0.151],
        [0.393, 0.208],
        [0.357, 0.263],
        [0.32, 0.29],
        [0.269, 0.318],
        [0.194, 0.343],
        [0.15, 0.36],
        [0.143, 0.385],
        [0.15, 0.46],
        [0.19, 0.5],
        [0.12, 0.5],
        [0.12, 0.38],
        [0.12, 0.22],
        [0, 0.2],
      ],
      segments: 104,
      crease: 0.92,
    })
    const fixed = [
      mat('desk', '#69432a'),
      mat('pod', '#4a4541', 0.37),
      mat('ring', '#bd9550', 0.32, 0.86),
      mat('back', '#463a32'),
      mat('block', '#121517'),
      mat('diffuser', '#fff1d2', 0.2, 0, [6700, 6100, 5400]),
    ]
    let s: Finish = { kind: 1, wet: true, flat: false, rough: false, normal: true, exposed: false }
    let saved = JSON.stringify(s),
      angle = 0,
      spin = true,
      textures = pattern(s),
      note = '저장본은 이 장면을 떠날 때까지 유지됩니다.'
    return ({ dt, action }) => {
      switch (sampleActions.indexOf(action ?? '')) {
        case 0:
          s.kind = (s.kind + 1) % 4
          break
        case 1:
          s.wet = !s.wet
          break
        case 2:
          s.flat = !s.flat
          break
        case 3:
          s.rough = !s.rough
          break
        case 4:
          s.normal = !s.normal
          break
        case 5:
          s.exposed = !s.exposed
          break
        case 6:
          saved = JSON.stringify(s)
          note = '재질 선언을 저장했습니다.'
          break
        case 7:
          s = JSON.parse(saved)
          note = '저장한 선언으로 다시 만들었습니다.'
          break
        case 8:
          spin = !spin
          break
      }
      if (action) textures = pattern(s)
      if (spin) angle += dt * 0.16
      const sample = {
        ...mat(
          'sample',
          paints[s.kind],
          s.rough ? 0.91 : [0.23, 0.25, 0.78, 0.62][s.kind],
          s.kind === 0 ? 0.86 : 0,
        ),
        program: s.flat ? 'bands' : 'standard',
        extra: [s.kind, Number(s.normal)],
        textures: { baseColor: 'tone', metallicRoughness: 'coat', normal: 'bump' },
      }
      const instances = [
        ...Array.from({ length: 28 }, (_, i) => {
          const angle = (i * Math.PI) / 14
          return obj(
            'wall' + i,
            'box',
            i % 8 ? 'back' : 'block',
            [6.2 * Math.sin(angle), 2.5, 6.2 * Math.cos(angle)],
            [1.392, 6, 0.16],
            rot(angle),
          )
        }),
        ...Array.from({ length: 8 }, (_, i) => {
          const angle = 1.62 + i * 0.094
          return obj(
            'light' + i,
            'box',
            'diffuser',
            [5.85 * Math.sin(angle), 2.85, 5.85 * Math.cos(angle)],
            [0.54, 3.3, 0.1],
            rot(angle),
          )
        }),
        ...Array.from({ length: 40 }, (_, i) => {
          const angle = 3.8 + i * 0.048
          return obj(
            'rib' + i,
            'box',
            'desk',
            [5.87 * Math.sin(angle), 2.5, 5.87 * Math.cos(angle)],
            [0.17, 5.5, 0.27],
            rot(angle),
          )
        }),
        obj('deck', 'cylinder', 'desk', [0, -0.22, 0], [17, 0.42, 17]),
        obj('floor', 'box', 'back', [0, -0.44, 0], [1000, 0.1, 1000]),
        obj('turntable', 'cylinder', 'pod', [0, 0.09, 0], [4.2, 0.22, 4.2]),
        obj('brass', 'cylinder', 'ring', [0, 0.06, 0], [4.23, 0.04, 4.23]),
        obj('sample1', 'sphere', 'sample', [-1, 0.94, 0.09], 1.48),
        obj('sample2', 'bowl', 'sample', [0.68, 1.25, -0.32], 2.1),
        obj('sample3', 'box', 'sample', [0.66, 0.28, 1.05], [1.37, 0.17, 0.88], rot(-0.25)),
      ]
      for (let i = 0; i < 40; i++)
        instances.push(
          obj(
            'tick' + i,
            'box',
            'ring',
            [1.95 * Math.sin((i * Math.PI) / 20), 0.205, 1.95 * Math.cos((i * Math.PI) / 20)],
            [0.016, 0.012, i % 5 ? 0.069 : 0.18],
            rot((i * Math.PI) / 20),
          ),
        )
      return {
        eye: [4.96 * Math.sin(angle), 2.38, 4.96 * Math.cos(angle)],
        target: [0, 1, 0],
        iso: s.exposed ? 370 : 212,
        sun: [0.615, -0.97, -0.61],
        lux: 91000,
        probes: [
          {
            id: 'studio',
            position: [-0.95, 0.95, 0.09],
            minimum: [-6, 0, -6],
            maximum: [6, 5, 6],
            fade: 0.5,
          },
        ],
        lights: [
          {
            id: 'strip',
            kind: 'rectangle',
            position: [2, 3, -3.9],
            direction: [-0.52, -0.33, 1],
            right: [1, 0, 0.52],
            width: 2.8,
            height: 2.43,
            color: [1, 0.91, 0.79],
            candela: 47000,
            range: 12,
          },
          {
            id: 'key',
            kind: 'rectangle',
            position: [-1.7, 3.9, 2.45],
            direction: [0.52, -0.7, -1],
            right: [1, 0, 0.52],
            width: 3.7,
            height: 2.2,
            color: [1, 0.98, 0.89],
            candela: 84000,
            range: 11,
          },
          {
            id: 'edge',
            kind: 'rectangle',
            position: [3.5, 2, 1],
            direction: [-1, -0.3, -0.2],
            right: [0, 0, -1],
            width: 0.45,
            height: 3.2,
            color: [0.72, 0.84, 1],
            candela: 35700,
            range: 10,
          },
        ],
        instances,
        surfaces: [...fixed, sample],
        textures,
        meshes: [bowl],
        mode: { stylize: s.flat, temporal: true },
        metrics: {
          재질: finishes[s.kind],
          젖음: s.wet ? '부분' : '건조',
          거칠기: sample.roughness!,
          노멀: s.normal ? '켜짐' : '꺼짐',
          표현: s.flat ? '만화풍' : '물리 기반',
        },
        note,
      }
    }
  },
}
const trackActions = [
  '공간 / 시간축',
  '해상도 변경',
  '카메라 컷',
  '속도 변경',
  '철망 전환',
  '정지 / 이동',
]
export const wheel: Demo = {
  id: 7,
  title: '역광 철망과 회전 바퀴',
  subtitle: '철망 사이로 지나가는 바퀴를 따라가며 해상도와 복원 방식을 바꿔 보세요.',
  actions: trackActions,
  hint: '화면 메뉴에서 모션 벡터와 시간축 이력을 확인할 수 있습니다.',
  create() {
    const surfaces = [
      mat('coal', '#22232b'),
      mat('iron', '#33383d', 0.41, 0.71),
      mat('silver', '#edebe1', 0.24, 0.68),
      mat('ochre', '#f6721d'),
      mat('chalk', '#fbf1cd'),
      mat('road', '#7f7a71'),
      mat('blue', '#193b53'),
    ]
    const tire = latheMesh('wheel', {
      points: [
        [0.78, -0.14],
        [0.95, -0.15],
        [1, -0.11],
        [1, 0.11],
        [0.95, 0.15],
        [0.78, 0.14],
      ],
      segments: 72,
      closed: true,
    })
    const wire: Instance[] = []
    for (let j = 0; j < 2; j++)
      for (let k = -12; k <= 12; k++) {
        const x = k * 0.32
        wire.push(
          beam('wire' + j + '.' + k, 'iron', [x, 0, 1.5], [x + (j ? 2.5 : -2.5), 2.5, 1.5], 0.011),
        )
      }
    for (const x of [-2.7, 2.7])
      wire.push(obj('post' + x, 'box', 'iron', [x, 1.3, 1.5], [0.08, 2.6, 0.08]))
    for (const y of [0.04, 2.49])
      wire.push(obj('cross' + y, 'box', 'iron', [0, y, 1.5], [13, 0.04, 0.055]))
    const street = [obj('base', 'box', 'road', [0, -0.1, 0], [180, 0.2, 80])]
    for (let i = -9; i <= 9; i++)
      street.push(
        obj('stripe' + i, 'box', 'chalk', [i * 2, 0.01, 0.74], [1.12, 0.01, 0.094]),
        obj('marker' + i, 'box', i % 2 ? 'ochre' : 'chalk', [i * 1.5, 0.19, -1.84], [1.46, 0.38, 0.38]),
      )
    let tempo = true,
      scale = 1,
      side = 1,
      speed = 1,
      grid = true,
      position = 0
    return ({ action, time, dt }) => {
      const which = trackActions.indexOf(action ?? '')
      if (which === 0) tempo = !tempo
      if (which === 1) scale = (scale + 1) % 3
      if (which === 2) side *= -1
      if (which === 3) speed = speed === 1 ? 3 : 1
      if (which === 4) grid = !grid
      if (which === 5) speed = speed ? 0 : 1
      position += dt * speed
      const x = 2.8 * Math.sin(position * 0.9)
      const instances = [
        ...street,
        ...(grid ? wire : []),
        obj('tire', 'wheel', 'coal', [x, 1, 0], 1, rot(0, Math.PI / 2)),
        obj('hub', 'cylinder', 'ochre', [x, 1, 0], [0.46, 0.42, 0.46], rot(0, Math.PI / 2)),
        obj('plate', 'box', 'blue', [x + 1.89, 1, -0.2], [1.23, 0.95, 0.08]),
      ]
      for (let i = 0; i < 12; i++) {
        const a = (i * Math.PI) / 6 + x
        instances.push(
          beam(
            'spoke' + i,
            i % 3 ? 'silver' : 'ochre',
            [x, 1, 0.02],
            [x + 0.845 * Math.sin(a), 1 + 0.845 * Math.cos(a), 0.02],
            0.045,
          ),
        )
      }
      for (const d of [-1, 1])
        instances.push(
          beam('arrow' + d, 'chalk', [x + 1.61, 1 + d * 0.28, -0.14], [x + 2.18, 1, -0.14], 0.093),
        )
      return {
        eye: [side * (1.15 + 0.8 * Math.sin(time * 0.55)), 1.29, 4.94],
        target: [0, 1.09, 0],
        fov: 0.86,
        instances,
        surfaces,
        meshes: [tire],
        sun: [0.13, -0.18, 0.97],
        iso: 205,
        cut: which === 2,
        mode: { temporal: tempo },
        scale: (
          [
            [1, 1],
            [2, 3],
            [1, 2],
          ] as [number, number][]
        )[scale],
        metrics: {
          복원: tempo ? '시간축' : '공간',
          배율: ['100%', '67%', '50%'][scale],
          철망: grid ? '11 mm' : '꺼짐',
          속도: speed + '×',
        },
      }
    }
  },
}
