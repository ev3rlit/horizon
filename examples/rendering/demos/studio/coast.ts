import { latheMesh, type Point2 } from '@everlight/rendering/host'
import type { Demo, Instance, Mesh, Vec3 } from '../spec'
import { mat, obj, rot, rng, beam } from '../kit'
import { partitions, residentPages } from './pages'

const shale = ['#373d42', '#51565a', '#5f6261', '#464a4c', '#666763', '#41413f']
const shore = [
  ...shale.map((c, i) => mat('basalt' + i, c)),
  mat('tide', '#172a30', 0.17, 0.17),
  mat('foam', '#8ac5bd'),
  mat('moss', '#80864b'),
  mat('straw', '#eaa33b'),
  mat('gilt', '#d5923c', 0.3, 0.5),
  mat('rope', '#978368'),
  mat('beam', '#543b34'),
  mat('salt', '#e9dcbf'),
  mat('tile', '#bd5c3c'),
  mat('copper', '#30777a'),
  mat('indigo', '#293e60'),
  mat('hot', '#fff0a4', 0.3, 0, [1400, 670, 150]),
]
// Jointed lava. A fracture opens along a slanted plane. Each cut retains the same six-sided outline.
function column(id: string, fine: boolean) {
  const points: Point2[] = fine
    ? [
        [0, -0.5],
        [0.53, -0.5],
        [0.52, -0.21],
        [0.49, -0.19],
        [0.516, -0.183],
        [0.51, 0.12],
        [0.48, 0.138],
        [0.46, 0.14],
        [0.5, 0.15],
        [0.501, 0.32],
        [0.45, 0.35],
        [0.492, 0.354],
        [0.48, 0.462],
        [0.446, 0.486],
        [0.36, 0.496],
        [0, 0.5],
      ]
    : [
        [0, -0.5],
        [0.53, -0.5],
        [0.5, 0.32],
        [0.48, 0.461],
        [0.39, 0.497],
        [0, 0.5],
      ]
  const mesh = latheMesh(id, { points, segments: 6, crease: 0.25 })
  for (let k = 0; k < mesh.positions.length; k += 3) {
    const x = mesh.positions[k],
      y = mesh.positions[k + 1],
      z = mesh.positions[k + 2]
    const warp = Math.sin(6 * x + 3 * z + y * 2.2)
    mesh.positions[k] += y * 0.068 + warp * 0.031
    mesh.positions[k + 1] += x * 0.073 + z * 0.051 + warp * 0.016
    mesh.positions[k + 2] += y * 0.04 + warp * 0.055
  }
  return mesh
}
const boulder = column('ridge', true),
  coarse = column('low', false)
const tread = column('tread', true)
const lod: Mesh = {
  id: 'columnLod',
  positions: new Float32Array([...boulder.positions, ...coarse.positions]),
  normals: new Float32Array([...boulder.normals, ...coarse.normals]),
  indices: boulder.indices,
  levels: [{ indices: coarse.indices.map((x) => x + boulder.positions.length / 3), error: 0.025 }],
}
const clusters = partitions(boulder)
const meshes = [boulder, coarse, lod, tread, ...clusters]
const pageBytes = boulder.indices.byteLength
const cliff = () => {
  const dice = rng(43),
    decor: Instance[] = [],
    columns: { p: Vec3; h: number; color: string }[] = []
  decor.push(obj('channel', 'box', 'tide', [0, -0.51, 0], [290, 0.4, 290]))
  for (let i = 0; i < 17; i++) {
    const x = Math.sin(i * 0.31) * 0.36
    decor.push(
      obj(
        'step' + i,
        'box',
        'basalt' + (i % 5),
        [x, i * 0.21 - 0.4, 5.4 - i * 0.55],
        [3, 0.83, 0.64],
        rot(0.02 * Math.cos(i)),
      ),
    )
    for (let t = -2; t <= 2; t++)
      decor.push(
        obj(
          'edge' + i + ':' + t,
          'tread',
          'basalt' + ((i + t + 7) % 6),
          [x + 0.57 * t, i * 0.21 - 0.21, 5.54 - i * 0.55],
          [0.91, 0.5 + 0.03 * Math.cos(i + t), 0.65],
          rot(0.21 * t),
        ),
      )
    for (const side of [-1, 1]) {
      const p: Vec3 = [x + side * 1.44, i * 0.21 + 0.37, 5.4 - i * 0.55]
      if (i % 4 === 0) {
        decor.push(obj('post' + i + side, 'cylinder', 'beam', p, [0.1, 0.92, 0.1]))
        decor.push(
          obj('band' + i + side, 'cylinder', 'gilt', [p[0], p[1] + 0.45, p[2]], [0.125, 0.12, 0.125]),
        )
        if (i)
          decor.push(
            beam(
              'line' + i + side,
              'rope',
              [Math.sin((i - 4) * 0.31) * 0.36 + side * 1.44, p[1] - 0.51, p[2] + 2.2],
              [p[0], p[1] + 0.33, p[2]],
              0.035,
            ),
          )
      }
    }
  }
  for (let z = 0; z < 10; z++)
    for (let x = -7; x <= 7; x++) {
      const crack = x === -4 && z < 6
      if (crack || (Math.abs(x) < 2 && z < 8)) continue
      const h =
        1.1 +
        Math.min(6, z * 0.63) +
        0.65 * Math.cos(x * 0.73) +
        dice() * 1.25 +
        (x < 0 ? Math.sin(z * 0.49) * 2.2 + 1.24 : -0.35)
      const px = x * 1.19 + (z % 2) * 0.43,
        pz = 4.6 - z * 1.22
      columns.push({ p: [px, h * 0.5 - 1, pz], h, color: 'basalt' + Math.floor(dice() * 6) })
      if (dice() < 0.24)
        decor.push(obj('lichen' + x + 'z' + z, 'rock', 'moss', [px, h - 1.128, pz], [1.06, 0.34, 1.08]))
    }
  for (let i = 0; i < 40; i++)
    decor.push(
      obj(
        'skerry' + i,
        'rock',
        'basalt' + (i % 5),
        [dice() * 36 - 18, -0.33, 6 + dice() * 7],
        [1 + dice(), 0.25 + dice() * 0.85, 1.23],
        rot(i),
      ),
    )
  return { decor, columns }
}

export const crags: Demo = {
  id: 1,
  title: '절벽의 틈과 돌계단',
  subtitle: '현무암 사이를 오르며 상세 페이지가 늦을 때 실루엣을 확인하세요.',
  actions: ['표시 전환', '슬롯 비우기·복원', '누락·복구', '경계 색', '돌아보기'],
  hint: 'W·S로 이동합니다. 입력 전에는 자동으로 왕복합니다.',
  create() {
    const { decor, columns } = cliff()
    const pages = residentPages(36, pageBytes, () => clusters.map((m) => m.indices.slice()))
    let mode = 2,
      cut = false,
      damaged = false,
      inspect = false,
      back = false,
      manual = false,
      pos = 0
    return ({ time, dt, keys, action }) => {
      switch (action) {
        case '표시 전환':
          mode = (mode + 1) % 3
          break
        case '슬롯 비우기·복원':
          cut = !cut
          mode = 2
          break
        case '누락·복구':
          damaged = !damaged
          mode = 2
          break
        case '경계 색':
          inspect = !inspect
          mode = 2
          break
        case '돌아보기':
          back = !back
          break
      }
      const step = +keys.has('KeyW') - +keys.has('KeyS')
      manual ||= !!step
      pos = manual ? Math.min(1, Math.max(0, pos + step * dt * 0.22)) : 0.5 - 0.5 * Math.cos(time * 0.39)
      const eye: Vec3 = [-0.47 + 0.73 * Math.sin(4 * pos), 1.48 + 3.33 * pos, 9.3 - 11 * pos]
      const order = columns
        .map(({ p }, i) => ({ i, d: Math.hypot(p[0] - eye[0], p[1] - eye[1], p[2] - eye[2]) }))
        .sort((a, b) => a.d - b.d)
      const stats = pages.tick(
        time,
        order.map((o) => o.i),
        mode === 2 && !cut ? 36 : 0,
        damaged ? order[0].i : undefined,
      )
      const instances = columns.flatMap(({ p, h, color }, i) => {
        const loaded = pages.get(i)
        const names =
          mode === 0
            ? ['ridge']
            : mode === 1
              ? ['columnLod']
              : loaded
                ? loaded.map((_, index) => clusters[index].id)
                : ['low']
        return names.map((id, index) =>
          obj(
            'cliff' + i + 'p' + index,
            id,
            inspect && mode === 2 ? (loaded ? (index ? 'straw' : 'gilt') : 'copper') : color,
            p,
            [1.63 + Math.sin(i * 1.4) * 0.14, h, 1.61],
            rot(Math.sin(i * 12.9) * 0.68, Math.sin(i * 45) * 0.069, Math.cos(i * 2.34) * 0.074),
          ),
        )
      })
      return {
        eye,
        target: back ? [0, 1.2, eye[2] + 10] : [0.36, 3.4 + 2.08 * pos, -1 - 5 * pos],
        sun: [-0.54, -0.67, -0.56],
        lux: 112000,
        iso: 310,
        fov: 0.92,
        mode: { clouds: true, temporal: true },
        environment: { 'weather.cloudCoverage': 0.36, 'weather.wind': [9, 0, 4] },
        instances: [...decor, ...instances],
        meshes,
        surfaces: shore,
        metrics: {
          표시: ['원본 전체', '인스턴스 LOD', 'CPU 군집'][mode],
          상주: stats.ready + ' / ' + (cut ? 0 : 36),
          대기: stats.pending,
          '이전 요청 거부': stats.stale,
          '색인 복사': stats.read + ' B',
        },
        note:
          mode !== 2
            ? '동일한 경로와 원본을 사용합니다.'
            : cut
              ? '전체 부모 메시를 유지합니다.'
              : damaged
                ? '가장 가까운 페이지가 누락되어 부모로 대체합니다.'
                : inspect
                  ? '황동은 상세, 청록은 부모 메시입니다.'
                  : '주변 기둥부터 순서대로 상세 메시를 불러옵니다.',
      }
    }
  },
}

export { shore }
