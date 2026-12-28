import type { Form, Group } from '../types'
import type { Instance, Vec3, ViewCamera } from '../../scene/types'
import { cameraPlanes, sphereInFrustum } from '../../scene/camera'
import { rotate, splitPosition, subtract } from '../../scene/math'
import { cellSize } from '../../shader/view'
import { fail } from '../../ir/fault'

export type SpaceCandidate = Readonly<{
  form: Form
  pages: readonly string[]
  /** Envelope over all represented descendants, including quantization and displacement. */
  errorM: number
  areaDelta: number
  lightDelta: number
  silhouette?: boolean
  ordered?: boolean
  minDepth?: number
  maxDepth?: number
  cost?: number
  bytes?: number
}>
export type Bounds = Readonly<{ center: Vec3; radius: number }>
export type SpaceNode = Bounds &
  Readonly<{
    id: string
    count: number
    candidates: readonly SpaceCandidate[]
    children?: readonly SpaceNode[]
  }>
export type SpaceEye = Readonly<{ camera: ViewCamera; size: readonly [number, number] }>
export type SpacePolicy = Pick<Group, 'errorPx' | 'maxCoverDelta' | 'maxLightDelta'> &
  Partial<Pick<Group, 'protect' | 'proxy'>>
export type SpaceHistory = ReadonlyMap<string, Readonly<{ form: Form | 'children'; stable: boolean }>>
export type SpaceDraw = Readonly<{
  node: SpaceNode
  candidate: SpaceCandidate
  error: readonly [number, number, number]
  status: 'exact' | 'bounded' | 'overLimit'
}>
export type SpaceOptions = Readonly<{
  resident?: (page: string) => boolean
  /** A proof for this consumer and frame, never an inference from a stale depth pyramid. */
  occluded?: (node: SpaceNode) => boolean
  allowed?: (node: SpaceNode, candidate: SpaceCandidate) => boolean
  /** When fine data exceeds this consumer's budget, hold a complete resident representative
   * with its actual status and error. Never suppress an uncovered branch. */
  refine?: (node: SpaceNode) => boolean
  previous?: SpaceHistory
}>

export function relative(point: Vec3, eye: Vec3): Vec3 {
  const a = splitPosition(point),
    b = splitPosition(eye)
  return [0, 1, 2].map((k) => (a.cell[k] - b.cell[k]) * cellSize + (a.local[k] - b.local[k])) as [
    number,
    number,
    number,
  ]
}
export function rebase(point: Vec3, oldOrigin: Vec3, newOrigin: Vec3) {
  return { previous: relative(point, oldOrigin), current: relative(point, newOrigin) }
}
export function spaceProjection({ camera, size: [w, h] }: SpaceEye) {
  const planes = cameraPlanes(camera, w / h)
  const [x, y, z, q] = camera.rotation
  const focal =
    camera.projection === 'orthographic' ? h / camera.height : h / (2 * Math.tan(camera.fov / 2))
  return ({ center, radius }: Bounds) => {
    const local = subtract(center, camera.position)
    const [u, v, b] = rotate([-x, -y, -z, q], local)
    const zMin = -b - radius
    const visible = sphereInFrustum(planes, local, radius)
    const errorPx = (e: number) => {
      if (e === 0) return 0
      if (camera.projection === 'orthographic') return e * focal
      if (zMin - e <= camera.near) return Infinity
      return (
        (focal * e * Math.hypot(1 + (Math.abs(u) + radius) / zMin, 1 + (Math.abs(v) + radius) / zMin)) /
        (zMin - e)
      )
    }
    return { visible, zMin, errorPx }
  }
}

const forms: Form[] = ['original', 'trianglePage', 'proxy', 'impostor', 'voxel', 'ring']
/** Only promote the returned history on successful submission. A failed child
 * transaction retains feedback but publishes neither half a cut nor speculative history. */
export function choose(
  roots: readonly SpaceNode[],
  eye: SpaceEye,
  policy: SpacePolicy,
  options: SpaceOptions = {},
) {
  const project = spaceProjection(eye)
  const needs = new Set<string>()
  const history = new Map<string, { form: Form | 'children'; stable: boolean }>()
  const draws: SpaceDraw[] = []
  const omitted: { node: string; reason: 'outside' | 'occluded' }[] = []
  const updates: string[] = []
  let visited = 0
  function visit(node: SpaceNode): boolean {
    visited++
    const { id } = node
    const { visible, zMin, errorPx } = project(node)
    if (!visible || options.occluded?.(node)) {
      omitted.push({ node: id, reason: visible ? 'occluded' : 'outside' })
      return true
    }
    const prior = options.previous?.get(id)
    const choices: SpaceDraw[] = []
    const missing: string[] = []
    for (const candidate of node.candidates) {
      const { form, errorM, areaDelta, lightDelta, pages } = candidate
      if (![errorM, areaDelta, lightDelta].every((n) => Number.isFinite(n) && n >= 0))
        fail('farEnvelope', [id], 'Invalid error envelope.')
      const individual = form === 'original' || form === 'trianglePage'
      if (
        !individual &&
        (policy.protect === 'individual' || (policy.protect === 'silhouette' && !candidate.silhouette))
      )
        continue
      if (
        candidate.ordered === false ||
        (form === 'proxy' && policy.proxy === false) ||
        options.allowed?.(node, candidate) === false
      )
        continue
      if (
        (form === 'impostor' || form === 'voxel') &&
        (zMin <= eye.camera.near || (form === 'impostor' && eye.camera.projection === 'orthographic'))
      )
        continue
      if (zMin < (candidate.minDepth ?? -Infinity) || zMin > (candidate.maxDepth ?? Infinity)) continue
      const px = errorPx(errorM)
      const good =
        px <= policy.errorPx && areaDelta <= policy.maxCoverDelta && lightDelta <= policy.maxLightDelta
      const absent = options.resident ? pages.filter((p) => !options.resident!(p)) : []
      if (absent.length) {
        if (good || !node.children?.length) missing.push(...absent)
        continue
      }
      choices.push({
        node,
        candidate,
        // The receipt is serializable, including a near-plane overrun.
        error: [Math.min(Number.MAX_VALUE, px), areaDelta, lightDelta],
        status: good ? (px + areaDelta + lightDelta === 0 ? 'exact' : 'bounded') : 'overLimit',
      })
    }
    const measured = choices.every((c) => Number.isFinite(c.candidate.cost))
    choices.sort((a, b) => {
      const l = a.candidate,
        r = b.candidate
      return (
        Number(a.status === 'overLimit') - Number(b.status === 'overLimit') ||
        (measured
          ? l.cost! - r.cost! || (l.bytes ?? 0) - (r.bytes ?? 0)
          : Number(r.form === prior?.form) - Number(l.form === prior?.form)) ||
        forms.indexOf(l.form) - forms.indexOf(r.form)
      )
    })
    const choice = choices[0]
    const stable =
      !!choice &&
      choice.error[0] <= 0.85 * policy.errorPx &&
      choice.error[1] <= 0.85 * policy.maxCoverDelta &&
      choice.error[2] <= 0.85 * policy.maxLightDelta
    if (!choice || choice.status === 'overLimit') for (const page of missing) needs.add(page)
    if (
      node.children?.length &&
      (!choice || options.refine?.(node) !== false) &&
      (!choice ||
        choice.status === 'overLimit' ||
        (prior?.form === 'children' && !(stable && prior.stable)))
    ) {
      const d = draws.length,
        o = omitted.length,
        n = updates.length
      let complete = true
      for (const child of node.children) if (!visit(child)) complete = false
      if (complete) {
        history.set(id, { form: 'children', stable })
        updates.push(id)
        return true
      }
      draws.length = d
      omitted.length = o
      while (updates.length > n) history.delete(updates.pop()!)
    }
    if (!choice) return false
    history.set(id, { form: choice.candidate.form, stable: false })
    updates.push(id)
    draws.push(choice)
    return true
  }
  for (const root of roots)
    if (!visit(root))
      fail(
        'farCover',
        [root.id],
        'A visible range has no complete resident cover.',
        { needs: [...needs] },
        'runtime',
      )
  return { draws, needs: [...needs], history, omitted, visited }
}

export type PartitionOptions = Readonly<{
  cellM: number
  maxLeaf: number
  radius: (instance: Instance) => number
  /** Bake or reference complete representatives. Original pages default to the leaf id. */
  candidates?: (
    id: string,
    bounds: Bounds,
    children: readonly SpaceNode[],
    leaf?: readonly Instance[],
  ) => readonly SpaceCandidate[]
}>
const lexical = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
function enclose(rows: readonly Bounds[]): Bounds {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity]
  for (const r of rows)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], r.center[k] - r.radius)
      hi[k] = Math.max(hi[k], r.center[k] + r.radius)
    }
  const center = lo.map((a, i) => (a + hi[i]) / 2) as [number, number, number]
  let radius = 0
  for (const r of rows) radius = Math.max(radius, Math.hypot(...subtract(r.center, center)) + r.radius)
  return { center, radius }
}
/** Offline ownership directory. The payload can be paged independently of the roots. */
export function partition(
  instances: readonly Instance[],
  { cellM, maxLeaf, radius, candidates }: PartitionOptions,
) {
  if (!(cellM > 0 && Number.isFinite(cellM) && Number.isSafeInteger(maxLeaf) && maxLeaf > 0))
    fail('farGrid', [], 'Invalid spatial grid.')
  const ids = new Set<string>()
  const leaves = new Map<string, readonly Instance[]>()
  const cells = new Map<string, Instance[]>()
  for (const i of instances) {
    if (
      ids.has(i.id) ||
      !i.position.every(Number.isFinite) ||
      ![i.position[0], i.position[2]].every((x) => Number.isSafeInteger(Math.floor(x / cellM)))
    )
      fail('farOwnership', [i.id], 'Expected unique ids and finite cell addresses.')
    ids.add(i.id)
    const key = [Math.floor(i.position[0] / cellM), Math.floor(i.position[2] / cellM)].join(',')
    let cell = cells.get(key)
    if (!cell) cells.set(key, (cell = []))
    cell.push(i)
  }
  function make(id: string, children: SpaceNode[], rows?: Instance[]): SpaceNode {
    const b = enclose(
      rows
        ? rows.map((i) => {
            const r = radius(i)
            if (!Number.isFinite(r) || r < 0)
              fail('farBounds', [i.id], 'Expected a nonnegative finite radius.')
            return { center: i.position, radius: r }
          })
        : children,
    )
    if (rows) leaves.set(id, rows)
    const forms = candidates?.(id, b, children, rows) ?? []
    const originals: SpaceCandidate[] =
      rows && !forms.some((c) => c.form === 'original')
        ? [{ form: 'original', pages: [id], errorM: 0, areaDelta: 0, lightDelta: 0 }]
        : []
    return {
      id,
      ...b,
      count: rows?.length ?? children.reduce((s, c) => s + c.count, 0),
      children,
      candidates: [...forms, ...originals],
    }
  }
  function split(
    id: string,
    rows: Instance[],
    x: number,
    z: number,
    width: number,
    depth: number,
  ): SpaceNode {
    if (rows.length <= maxLeaf) return make(id, [], rows)
    const children: SpaceNode[] = []
    if (depth === 8) {
      for (let i = 0; i < rows.length; i += maxLeaf)
        children.push(make(id + '/' + i, [], rows.slice(i, i + maxLeaf)))
    } else {
      const half = width / 2
      const groups: Instance[][] = [[], [], [], []]
      for (const row of rows)
        groups[Number(row.position[0] >= x + half) + 2 * Number(row.position[2] >= z + half)].push(row)
      groups.forEach((g, i) => {
        if (g.length)
          children.push(split(id + '/' + i, g, x + (i & 1) * half, z + (i >> 1) * half, half, depth + 1))
      })
    }
    return make(id, children)
  }
  type Entry = { x: number; z: number; node: SpaceNode }
  let entries: Entry[] = []
  for (const [key, rows] of cells) {
    const [x, z] = key.split(',').map(Number)
    entries.push({
      x,
      z,
      node: split(
        '0:' + key,
        rows.sort((a, b) => lexical(a.id, b.id)),
        x * cellM,
        z * cellM,
        cellM,
        0,
      ),
    })
  }
  for (let l = 1; entries.some((e) => e.x < -1 || e.x > 0 || e.z < -1 || e.z > 0); l++) {
    const groups = new Map<string, Entry[]>()
    for (const e of entries) {
      const key = [Math.floor(e.x / 2), Math.floor(e.z / 2)].join(',')
      let group = groups.get(key)
      if (!group) groups.set(key, (group = []))
      group.push(e)
    }
    entries = [...groups].map(([key, g]) => {
      const [x, z] = key.split(',').map(Number)
      return {
        x,
        z,
        node: make(
          l + ':' + key,
          g.sort((a, b) => a.z - b.z || a.x - b.x).map((e) => e.node),
        ),
      }
    })
  }
  return { roots: entries.sort((a, b) => a.z - b.z || a.x - b.x).map((e) => e.node), leaves }
}
