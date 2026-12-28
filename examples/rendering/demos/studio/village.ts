import {
  asset,
  chunk,
  compileStreaming,
  grid,
  meters,
  streaming,
} from '../../../../packages/engine/src/streaming'
import { boxMesh, mergeMeshes } from '@everlight/rendering/host'
import { obj, rot, rng, beam } from '../kit'
import type { Demo, Instance } from '../spec'
import { shore } from './coast'

const plan = () =>
  compileStreaming(
    streaming(
      'Islands',
      grid(meters(12)),
      ...[-1, 0, 1, 1000000].map((x, i) =>
        chunk(['west', 'pier', 'cove', 'inland'][i], x, 0, asset('isle' + i)),
      ),
    ),
  )
const initial = () => ({ x: -4, contacts: 0, token: '', clock: 0 })
export function crossing() {
  const world = plan()
  let player = initial(),
    save = '',
    distant = false,
    blocked = false,
    peek = false
  return (action?: string, walk = 0, ticks = 0) => {
    if (action === '카메라 이동') peek = !peek
    if (action === '연결 지연·해제') blocked = !blocked
    const x =
      action === '건너기'
        ? 15
        : action === '다리로'
          ? 6
          : walk
            ? Math.max(-5, Math.min(18, player.x + walk))
            : player.x
    if (!distant && !(x >= 12 && blocked)) {
      if (x >= 6 && player.x < 6 && !player.token) {
        player.token = 'S07'
        player.contacts++
      }
      player.x = x
    }
    if (action === '저장·떠나기' && !distant) {
      save = JSON.stringify(player)
      player = initial()
      player.x = 12000000.5
      distant = true
    }
    if (action === '불러오기' && save && !blocked) {
      player = JSON.parse(save)
      distant = false
    }
    if (player.x >= 12 && !distant) player.clock += ticks
    function cell(x: number) {
      const result = world.select(x, 0)
      if (!result.ok) throw Error('Invalid cell')
      return result.value[0]
    }
    return {
      ...player,
      distant,
      peek,
      blocked,
      active: cell(player.x),
      graphic: cell(peek ? 15 : player.x),
    }
  }
}
const village = (close: boolean) => {
  const out: Instance[] = [obj('ocean', 'box', 'tide', [8, -1.1, 2], [300, 0.6, 300])]
  const random = rng(1923)
  for (let i = 0; i < 56; i++) {
    const a = i * 2.4,
      r = 3 + random() * 6
    out.push(
      obj(
        'reef' + i,
        'rock',
        'basalt' + (i % 5),
        [18 + r * Math.sin(a), -0.6, r * Math.cos(a)],
        [2.7, 1 + random() * 2, 2.8],
        rot(a),
      ),
    )
  }
  out.push(
    obj('island', 'cylinder', 'moss', [18, -0.5, 0], [15, 2, 15]),
    obj('start', 'cylinder', 'moss', [-6, -0.5, 0], [14, 2, 14]),
  )
  for (let i = 0; i < 11; i++) {
    const x = 14 + (i % 4) * 2.4,
      z = Math.floor(i / 4) * 3 - 3.2,
      h = 1.5 + 0.85 * random()
    if (Math.abs(z) < 1 && x < 17) continue
    const id = 'hut' + i
    out.push(obj(id, 'box', i % 2 ? 'salt' : 'straw', [x, 0.5 + h / 2, z], [2, h, 2.1]))
    if (close) {
      for (const n of [-1, 1]) {
        out.push(
          obj(
            id + 'roof' + n,
            'box',
            i % 3 ? 'tile' : 'copper',
            [x + n * 0.59, h + 0.9, z],
            [1.53, 0.16, 2.54],
            rot(0, 0, -n * 0.57),
          ),
          obj(id + 'window' + n, 'box', 'indigo', [x + 0.5 * n, 1.48, z + 1.08], [0.41, 0.54, 0.12]),
        )
      }
      out.push(obj(id + 'chimney', 'box', 'basalt1', [x + 0.54, h + 1, z - 0.5], [0.29, 1.5, 0.28]))
    } else out.push(obj(id + 'roof', 'box', 'tile', [x, h + 0.76, z], [2.25, 0.52, 2.3]))
  }
  for (let i = 0; i < 28; i++) {
    const x = i * 0.47
    out.push(obj('deck' + i, 'box', i % 2 ? 'rope' : 'beam', [x, 0.52, 0], [0.45, 0.14, 2.1]))
    if (i % 3 === 0)
      for (const side of [-1, 1]) {
        out.push(obj('rail' + i + 'p' + side, 'cylinder', 'beam', [x, 0, side], [0.18, 2.9, 0.18]))
        if (i)
          out.push(beam('rope' + i + 'p' + side, 'rope', [x - 1.41, 1.3, side], [x, 1.3, side], 0.055))
      }
  }
  return out
}
export const island: Demo = {
  id: 3,
  title: '섬과 다리',
  subtitle: '다리 중앙에 짐을 두고 섬을 떠난 뒤 상자와 접촉 횟수를 확인하세요.',
  actions: ['다리로', '건너기', '저장·떠나기', '불러오기', '카메라 이동', '연결 지연·해제'],
  hint: 'A·D로 다리를 걷습니다. 연결 지연은 건너기 전에 켜세요.',
  create() {
    const step = crossing(),
      near = village(true),
      distant = village(false)
    const cube = boxMesh('group')
    const huts = distant.filter((v) => v.id.startsWith('hut'))
    const block = mergeMeshes(
      'village',
      huts.map(({ position, scale, surface }) => {
        const rgba = shore.find((row) => row.id === surface)!.baseColor!
        const colors = new Float32Array((cube.positions.length / 3) * 4)
        for (let i = 0; i < colors.length; i += 4) colors.set(rgba, i)
        return { mesh: { ...cube, colors }, position, scale }
      }),
    )
    const far = [
      ...distant.filter((v) => !v.id.startsWith('hut')),
      obj('distantVillage', 'village', 'plaster', [0, 0, 0]),
    ]
    const surfaces = [
      ...shore,
      { ...shore.find((m) => m.id === 'salt')!, id: 'plaster', baseColor: [1, 1, 1, 1] as const },
    ]
    let remainder = 0
    return ({ action, keys, dt }) => {
      remainder += dt * 60
      const ticks = Math.floor(remainder)
      remainder -= ticks
      const s = step(action, (+keys.has('KeyD') - +keys.has('KeyA')) * dt * 5, ticks)
      const close = s.graphic === 'cove'
      const instances =
        s.distant && !s.peek
          ? [
              obj('sand', 'box', 'rope', [s.x, -0.5, 0], [100, 1, 100]),
              ...Array.from({ length: 18 }, (_, i) =>
                obj(
                  'boulder' + i,
                  'rock',
                  'basalt' + (i % 4),
                  [s.x + 13 * Math.sin(i * 12), 0, -6 + 5 * Math.cos(i)],
                  [3, 4 + Math.sin(i), 3],
                ),
              ),
            ]
          : [...(close ? near : far)]
      if (s.token)
        instances.push(
          obj('cargo', 'box', 'tile', [6, 1.08, 0], [1.25, 0.94, 0.96]),
          obj('belt', 'box', 'gilt', [6, 1.08, 0], [0.24, 1, 0.99]),
        )
      if (!s.distant || !s.peek)
        instances.push(
          obj('porter', 'cylinder', 'indigo', [s.x, s.distant ? 0.57 : 1.11, 0.44], [0.6, 1.08, 0.6]),
          obj('hat', 'sphere', 'straw', [s.x, s.distant ? 1.25 : 1.78, 0.44], [0.6, 0.5, 0.6]),
        )
      if (close) {
        const t = s.clock / 60
        const x = 16.9 + Math.sin(t) * 1.6
        instances.push(
          obj('worker', 'cylinder', 'tile', [x, 1, -0.55], [0.56, 1, 0.56]),
          obj('workerHat', 'cone', 'salt', [x, 1.72, -0.55], [0.72, 0.5, 0.72]),
        )
      }
      const x = s.distant && !s.peek ? s.x : s.peek ? 16 : close ? s.x : 8 + s.x * 0.22
      return {
        eye: [x - (close ? 6 : 13), close ? 6 : 8, close ? 7 : 14],
        target: [x, 1, 0],
        instances,
        surfaces,
        meshes: [block],
        cut: !!action,
        metrics: {
          활성: s.active,
          표시: s.graphic + (close ? ' · 개별' : s.distant ? '' : ' · 묶음'),
          상자: s.token || '—',
          접촉: s.contacts,
          '섬 틱': s.clock,
        },
        note: s.blocked
          ? '연결 지연 중에는 진입과 복귀를 보류합니다.'
          : s.distant
            ? '원점에서 12,000 km 이동했습니다. 저장한 셀을 불러오세요.'
            : s.peek
              ? '카메라는 마을을 비춥니다. 활동은 플레이어 위치로 결정됩니다.'
              : '다리 중앙을 지나면 상자 S07을 한 번 내려놓습니다.',
      }
    }
  },
}
