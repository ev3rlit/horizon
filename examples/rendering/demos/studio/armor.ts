import { modelWorld } from '@everlight/rendering/host'
import { armorSource, checkArmorLift } from '../../../procedural-modeling/armor'
import { compileModelSource } from '../../../../packages/engine/src/modeling/source'
import {
  evaluateModelCandidate,
  type ModelCandidate,
} from '../../../../packages/engine/src/modeling/evaluate'
import {
  openModelMaterializer,
  pickModelFace,
  type ArtifactMesh,
  type ModelArtifact,
} from '../../../../packages/engine/src/modeling/artifact'
import { EngineFault, type Result } from '../../../../packages/engine/src/result'
import { obj, mat, rot } from '../kit'
import type { Demo, Input, Instance, Mesh, Vec3 } from '../spec'
import { pointerRay } from '../walk'
import { partitions } from './pages'
import { shore } from './coast'

const source = armorSource()
const part = (name: string) => source.program.compose.find((x) => x.options.id === name)!.options
const plate = part('plate'),
  lift = part('lift')
const centers = [part('port').position![0], part('starboard').position![0]]
const height = plate.height!
const surfaces = [
  ...shore,
  mat('steel', '#384854', 0.35, 0.64),
  mat('bronze', '#a9632b', 0.34, 0.7),
  mat('trim', '#e4c280', 0.28, 0.72),
  mat('paint', '#277e84', 0.53, 0.36),
]
function value<T>(result: Result<T>) {
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}

type Edit = { lifted: boolean; wide: boolean; paint: boolean }

// Keep the placement, bevel and pinned roof query in both states. Only the inset,
// extrusion and attribute calls are added when accepting the local edit.
function plan(edit: Edit, revision: number, fault = false) {
  const src = armorSource('edited', edit.wide ? plate.width : 8)
  if (!edit.lifted) {
    src.program.compose = src.program.compose.filter(
      ({ options }) => !['border', 'lift', 'finish'].includes(options.id),
    )
    src.outputs = ['trim', 'starboard']
  }
  if (fault) src.program.compose.find(({ options }) => options.id === 'roof')!.options.minDot = 0.65
  const plan = value(compileModelSource(src, undefined, revision))
  if (edit.lifted && checkArmorLift(plan)) throw new Error('장갑판 안쪽 면을 확인하세요.')
  return plan
}

function workshop(edit: Edit) {
  const build = openModelMaterializer()
  const reuse = new WeakMap<ArtifactMesh, Mesh>()
  const groups = new WeakMap<Mesh, Mesh[]>()
  let branch: ModelCandidate = value(evaluateModelCandidate(plan(edit, 0)))
  function publish() {
    const { parts, plan } = branch.model
    const { result, created } = build(parts, plan.revision)
    const artifact = value(result)
    const world = modelWorld(artifact, { reuse })
    const meshes = artifact.instances.flatMap(({ part, mesh }) => {
      const decoded = world.meshes.find((m) => m.id === mesh.id)!
      const existing = groups.get(decoded)
      if (existing) return existing
      // The cap and walls belong to the original extrusion. Keep the triangle
      // order inside each display group and retain the full hit map for picks.
      const byRegion = new Map<string, number[]>()
      mesh.faces.forEach((face, t) => {
        const id = face[0] === 'lift' ? 'cap' : part
        let indices = byRegion.get(id)
        if (!indices) {
          indices = []
          byRegion.set(id, indices)
        }
        indices.push(...decoded.indices.subarray(t * 3, t * 3 + 3))
      })
      const regions = [...byRegion].map(([id, indices]) => ({
        ...decoded,
        id,
        indices: byRegion.size === 1 ? decoded.indices : Uint32Array.from(indices),
      }))
      groups.set(decoded, regions)
      return regions
    })
    let newPages = 0
    const pages = meshes.flatMap((m) => {
      const existing = groups.get(m)
      if (existing) return existing
      const pages = partitions(m)
      newPages += pages.length
      groups.set(m, pages)
      return pages
    })
    return { artifact, meshes: [...meshes, ...pages], created: created.length, newPages }
  }
  let display = publish()
  return {
    read: () => display,
    fault(edit: Edit) {
      const result = branch.next(plan(edit, branch.model.plan.revision + 1, true))
      if (result.ok) throw new Error('모호한 윗면이 채택됐습니다.')
      if (result.error.code !== 'model.ambiguous') throw new EngineFault(result.error)
      return result.error.code
    },
    change(edit: Edit) {
      branch = value(branch.next(plan(edit, branch.model.plan.revision + 1)))
      display = publish()
      return display
    },
  }
}

const eye: Vec3 = [4, 15, 21],
  target: Vec3 = [0, 1, 0],
  fov = 0.81
function pick(pointer: NonNullable<Input['pointer']>, artifact: ModelArtifact) {
  const { eye: origin, direction: d } = pointerRay(pointer, { eye, target, fov })
  if (d[1] >= 0) return -1
  // Both source placements are translation-only. Intersect upward-facing
  // triangles on the original model even while showing index pages.
  for (const { id, mesh, matrix } of artifact.instances) {
    const { positions: p, indices } = mesh
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3
      if (mesh.normals[a + 1] < 0.999999) continue
      const t = (p[a + 1] + matrix[10] - origin[1]) / d[1]
      const u = origin[0] + t * d[0] - matrix[9],
        v = origin[2] + t * d[2] - matrix[11]
      const cross = (j: number, l: number) =>
        (p[l] - p[j]) * (v - p[j + 2]) - (p[l + 2] - p[j + 2]) * (u - p[j])
      if (t <= 0 || cross(a, b) > 1e-6 || cross(b, c) > 1e-6 || cross(c, a) > 1e-6) continue
      const hit = value(
        pickModelFace(artifact, { revision: artifact.revision, instance: id, triangle: i / 3 }),
      )
      if (hit.face[0] === 'border') continue
      return hit.part === 'port' ? 0 : 1
    }
  }
  return -1
}

export const armor: Demo = {
  id: 16,
  title: '장갑판 제작대',
  subtitle: '왼쪽 윗면을 선택해 들어 올리고 두 부품의 공통 폭을 바꾸세요.',
  actions: ['윗면 돌출', '공통 폭', '표면 도장', '취소', '다시 적용', '군집 보기', '모호한 선택'],
  hint: '윗면을 눌러 원본 연산을 확인하세요. 오른쪽 판은 돌출의 대조군입니다.',
  create() {
    const history = [{ lifted: false, wide: false, paint: false }]
    const session = workshop(history[0])
    let last: { created: number; newPages: number } = session.read()
    let cursor = 0,
      selected = 0,
      cluster = false,
      ambiguous = false
    const floor: Instance[] = [obj('floor', 'box', 'basalt5', [0, -3.1, 0], [140, 0.5, 140])]
    for (let i = -9; i <= 9; i++) {
      floor.push(
        obj('gridX' + i, 'box', 'basalt0', [i * 2, -2.84, 0], [0.035, 0.03, 38]),
        obj('gridZ' + i, 'box', 'basalt0', [0, -2.84, i * 2], [38, 0.03, 0.035]),
      )
    }
    for (const x of centers) {
      floor.push(obj('bed' + x, 'box', 'indigo', [x, -2.51, 0], [11.2, 0.61, 7.2]))
      for (const z of [-2, 2])
        floor.push(obj('skid' + x + 'a' + z, 'box', 'straw', [x, -2.17, z], [11, 0.33, 0.8]))
    }
    return ({ action, pointer }) => {
      let current = history[cursor],
        note = ''
      if (pointer) selected = pick(pointer, session.read().artifact)
      if (action === '군집 보기') cluster = !cluster
      if (action === '모호한 선택')
        ambiguous = !ambiguous && session.fault(current) === 'model.ambiguous'
      if (action === '취소') cursor = Math.max(0, cursor - 1)
      if (action === '다시 적용') cursor = Math.min(history.length - 1, cursor + 1)
      const key =
        action === '윗면 돌출'
          ? 'lifted'
          : action === '공통 폭'
            ? 'wide'
            : action === '표면 도장'
              ? 'paint'
              : null
      if (key) {
        if (key === 'lifted' && (selected !== 0 || ambiguous))
          note = '왼쪽 윗면이 하나로 확인될 때만 편집합니다.'
        else history.splice(++cursor, history.length, { ...current, [key]: !current[key] })
      }
      const next = history[cursor]
      if (next !== current) {
        last =
          next.lifted !== current.lifted || next.wide !== current.wide
            ? session.change(next)
            : { created: 0, newPages: 0 }
        current = next
      }
      const w = current.wide ? plate.width! : 8
      const instances = floor.slice()
      const put = (part: string, position: Vec3, surface: string) => {
        if (cluster) {
          for (let k = 0; k < 2; k++)
            instances.push(obj(part + k, part + 'Page' + k, k ? surface : 'copper', position, 1))
        } else instances.push(obj(part, part, surface, position))
      }
      for (const [i, x] of centers.entries()) {
        const color = i ? 'steel' : current.paint ? 'paint' : 'bronze'
        put(i ? 'starboard' : 'port', [x, 0, 0], color)
        const y = height / 2 + (i === 0 && current.lifted ? lift.distance! : 0)
        if (!i && current.lifted) put('cap', [x, 0, 0], color)
        for (const side of [-1, 1]) {
          for (let j = 0; j < 5; j++)
            instances.push(
              obj(
                'bolt' + i + 'j' + j + 'k' + side,
                'cylinder',
                'trim',
                [x + (j - 2) * (w - 1.8) * 0.25, y + 0.06, side * 2.18],
                [0.28, 0.12, 0.28],
              ),
            )
          if (i === selected)
            instances.push(
              obj('guide' + side, 'box', 'hot', [x, y + 0.05, side * 2.5], [w - 1, 0.055, 0.045]),
            )
          instances.push(
            obj(
              'band' + i + 'k' + side,
              'box',
              'basalt5',
              [x + side * (w * 0.5 - 0.9), -0.08, 3],
              [0.52, 3.23, 0.18],
            ),
          )
        }
        for (let j = 0; j < 7; j++)
          instances.push(
            obj(
              'vent' + i + 'j' + j,
              'box',
              'basalt5',
              [x + (j - 3) * 0.48, y + 0.016, 0],
              [0.19, 0.065, 2.36],
              rot(0.26),
            ),
          )
      }
      return {
        eye,
        target,
        fov,
        instances,
        surfaces,
        meshes: session.read().meshes,
        metrics: {
          공통폭: w + ' m',
          돌출: (current.lifted ? lift.distance! : 0) + ' m',
          편집: cursor,
          표시: (cluster ? '분할' : '일반') + ' · 메시 ' + last.created + ' / 페이지 ' + last.newPages,
          선택: ambiguous ? '후보 여러 개' : selected < 0 ? '없음' : selected ? '우현' : '좌현',
        },
        note:
          note ||
          (ambiguous
            ? 'model.ambiguous · 경사진 면도 선택되어 자동 돌출을 거부합니다.'
            : selected === 0
              ? 'plate → port → trim → roof (+Y)' + (current.lifted ? ' → border → lift' : '')
              : selected === 1
                ? 'plate → starboard · 공통 폭만 연결됩니다.'
                : '장갑판 윗면을 선택하세요.'),
      }
    }
  },
}
