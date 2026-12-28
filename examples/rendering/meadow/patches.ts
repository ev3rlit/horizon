import { receiverVolume } from './receivers'
import { bedDraw } from './bed'
import { testGaps, groupCount } from './gaps'
import { seedbed } from './germination'
import { boughIndex } from './boughs'
import { nearClumps } from './tillers'
import { selectShoots, leavesPerShoot, preparedBuds } from './shoots'
import { directory, forwardGrid, horizon, stride } from './horizon'
import { reachesShadowMap } from './sun'
import { treeIndex } from './canopy'
import { farSpace, type HostContext, type HostModule } from '@everlight/rendering/host'
import { bands as base, detailedRange, meadow, type Band } from './planting'
import { area, batch, rootsPerDraw, ribbons, sourceLayer, type RibbonBand } from './ribbons'
import type { Pose } from './camera'
import type { Land } from './land'

export { batch, area }
const reach = (b: RibbonBand) =>
  b.id === 'detail' ? Math.min(detailedRange, b.to) : 'until' in b && b.until != null ? b.until : b.to
export const capacity = (b: RibbonBand) => (Math.ceil(reach(b) / (batch * b.step)) * 2 + 4) ** 2

// Reject whole groups in the host before invoking a vertex shader. These
// are world lattice origins, not copies of blades. The GPU tests the fringe.
export function selectCells(b: RibbonBand, pose: Pose, land: Land) {
  const w = b.step * batch,
    r = Math.ceil(reach(b) / w) + 1
  const cx = Math.floor(pose.x / w),
    cz = Math.floor(pose.z / w)
  const ca = Math.cos(pose.yaw),
    sa = Math.sin(pose.yaw),
    cp = Math.cos(pose.pitch),
    sp = Math.sin(pose.pitch)
  const high = 'until' in b && b.until ? b.until * b.until : Infinity
  const low = 'after' in b ? b.after * b.after : 0
  const y = land.height(pose.x, pose.z) + pose.height
  const tan = Math.tan(meadow.fov / 2)
  const radius = 0.72 * w + b.width + 0.48
  const casters: number[] = []
  const list: number[] = []
  const { rowX, rowZ, colX, colZ } = forwardGrid(sa, ca)
  for (let row = -r; row <= r; row++)
    for (let col = -r; col <= r; col++) {
      const i = cx + row * rowX + col * colX
      const j = cz + row * rowZ + col * colZ
      const x = (i + 0.5) * w,
        z = (j + 0.5) * w
      const dx = x - pose.x,
        dz = z - pose.z
      const d2 = dx * dx + dz * dz
      if (d2 >= high || d2 < low || d2 > (b.to + radius) ** 2) continue
      if (
        (b.id === 'detail' || b.id === 'blades') &&
        d2 < detailedRange * detailedRange !== (b.id === 'detail')
      )
        continue
      const dy = land.height(x, z) - y
      const distance2 = d2 + dy * dy
      if (distance2 > (b.to + radius + 1) ** 2 || distance2 < Math.max(0, b.from - radius - 1) ** 2)
        continue
      const along = sa * dx + ca * dz
      const ahead = along * cp + (dy + b.height * 0.63) * sp
      if (Math.abs(ca * dx - sa * dz) > (ahead * tan * 16) / 9 + radius * 1.56) continue
      if (Math.abs((dy + b.height * 0.63) * cp - along * sp) > ahead * tan + radius * 1.5 + b.height)
        continue
      // Depth and colour consume one stable root buffer. Only the prefix can
      // intersect the finite sun projection, even in the longest stress sweep.
      const batchList = b.from === 0 && reachesShadowMap(dx, dy, dz, 1.9 * radius + 2.1) ? casters : list
      batchList.push(i * batch, j * batch, 0, 0)
    }
  const data = new Float32Array(casters.length + list.length)
  data.set(casters)
  data.set(list, casters.length)
  return { data, cast: (casters.length * area) / 4 }
}

export function visible(b: Band, pose: Pose, land: Land) {
  return selectCells(b, pose, land).data
}

export function patchSet(land: Land, coverage: readonly Band[] = base, skeleton?: Float32Array) {
  const bands = ribbons(coverage)
  const tips = bands.findIndex((b) => b.id === 'filaments')
  let testTips = false
  const tufts = bands.findIndex((b) => b.id === 'tufts')
  const stands = directory(land.trees),
    trees = treeIndex(land, skeleton, stands),
    range = horizon(land, stands)
  const compact = bands.map((b) => (b.id === 'forbs' ? seedbed(land, b.step) : null))
  const candidates = new Uint32Array(bands.length)
  const instances = new Uint32Array(bands.length)
  const shadow = new Uint32Array(bands.length)
  const detailedWood = boughIndex(skeleton)
  let visibleJoints = 0
  let visibleShoots = 0
  let key = ''
  let selected: Float32Array[] = [],
    count = 0
  function update(pose: Pose) {
    const next = [pose.x, pose.z, pose.yaw, pose.pitch, pose.height].join(',')
    if (next === key) return count
    key = next
    const receives = receiverVolume(pose)
    selected = bands.map((b, i) => {
      const source = selectCells(b, pose, land)
      candidates[i] = (source.data.length * area) / 4
      if (b.id === 'mulch') {
        const { data, cast, visible } = bedDraw(land, pose, source, receives)
        shadow[i] = cast
        instances[i] = visible
        return data
      }
      const { data, cast } = compact[i]?.(source.data, source.cast) ?? source
      instances[i] = compact[i] ? data.length / 4 : candidates[i] / rootsPerDraw(b)
      shadow[i] = cast
      return data
    })
    testTips = tips >= 0 && testGaps(candidates[tips], pose.height)
    count = candidates.reduce((n, a) => n + a, 0)
    const nearby = trees(pose, receives)
    const buds = selectShoots(land, skeleton, nearby.cast, pose, true, receives)
    visibleShoots = buds.visible
    const limbs = detailedWood(land, nearby.cast, pose, receives)
    visibleJoints = limbs.visible
    selected.push(
      nearby.color,
      range.update(pose),
      nearby.projected,
      buds.all,
      tufts >= 0 ? nearClumps(selected[tufts], pose, land) : new Float32Array(),
      limbs.all,
    )
    count += selected[bands.length].length / 2 + range.candidates()
    return count
  }
  function submit(ctx: HostContext) {
    const cache = ctx.state('view', () => ({
      previous: new Map<string, Float32Array>(),
      generation: new Map<string, number | null>(),
    }))
    for (const [i, id] of [
      ...bands.map((b) => b.id + 'Cells'),
      'treesClose',
      'woodCells',
      'treesSun',
      'nearShoots',
      'nearClumps',
      'nearBoughs',
    ].entries()) {
      const data = selected[i],
        generation = ctx.generation(id)
      const old = cache.generation.get(id) === generation ? cache.previous.get(id) : undefined
      if (old === data) continue
      for (const { start, end } of farSpace.changedWords(old ?? new Float32Array(), data, 256, 4)) {
        ctx.writeBuffer(id, 4 * start, data.subarray(start, end))
      }
      ctx.afterSubmit(() => {
        cache.previous.set(id, data)
        cache.generation.set(id, generation)
      })
    }
  }
  const module: HostModule = {
    id: 'meadow.clusters',
    operations: { 'meadow.select': submit },
    inputs: {
      'meadow.screen': () => Number(testTips),
      'meadow.direct': () => Number(!testTips && tips >= 0 && instances[tips] > 0),
      'meadow.tipGroups': () => (tips < 0 ? 0 : groupCount(instances[tips])),
      'meadow.hasCasters': () => Number(selected[bands.length + 2].length > 0),
      'meadow.castingTrees': () => selected[bands.length + 2].length / 4,
      'meadow.boughs': () => selected[bands.length + 5].length / 8,
      'meadow.visibleBoughs': () => visibleJoints,
      'meadow.hasBoughs': () => Number(selected[bands.length + 5].length > 0),
      'meadow.hasVisibleBoughs': () => Number(visibleJoints > 0),
      'meadow.clumps': () => selected[bands.length + 4].length / 4,
      'meadow.hasClumps': () => Number(selected[bands.length + 4].length > 0),
      'meadow.visibleBuds': () => visibleShoots,
      'meadow.hasVisibleBuds': () => Number(visibleShoots > 0),
      'meadow.buds': () => selected[bands.length + 3].length / 8,
      'meadow.prepareBuds': () => Math.min(preparedBuds, selected[bands.length + 3].length / 8),
      'meadow.hasBuds': () => Number(selected[bands.length + 3].length > 0),
      'meadow.stands': () => selected[bands.length].length / 4,
      'meadow.horizon': () => (selected[bands.length + 1].length * stride) / 4,
      'meadow.hasHorizon': () => Number(selected[bands.length + 1].length > 0),
      'meadow.hasTrees': () => Number(selected[bands.length].length > 0),
      ...Object.fromEntries(
        bands.flatMap((b, i) => [
          ['meadow.' + b.id, () => instances[i]],
          ['meadow.' + b.id + '.casters', () => shadow[i] / rootsPerDraw(b)],
          ['meadow.' + b.id + '.casts', () => Number(shadow[i] > 0)],
          ['meadow.' + b.id + '.active', () => Number(instances[i] > 0)],
        ]),
      ),
    },
  }
  return {
    update,
    module,
    stands,
    stems: range.sorted,
    forest: range.candidates,
    tillers: () => selected[bands.length + 4].length / 4,
    visibleLeaves: () => visibleShoots * leavesPerShoot,
    leaves: () => (selected[bands.length + 3].length / 8) * leavesPerShoot,
    casters: () => shadow.reduce((n, s) => n + s, 0),
    breakdown: () => {
      const counts: Record<string, number> = {}
      for (const [i, b] of bands.entries()) {
        const name = sourceLayer(b.id)
        counts[name] = (counts[name] ?? 0) + candidates[i]
      }
      return counts
    },
  }
}
