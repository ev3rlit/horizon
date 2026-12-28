import type { RenderView } from './types'
import { fault } from '../ir/fault'
import { tileGrid } from '../features/common/tiles'

type Point = readonly [x: number, y: number]
const channels = [
  'display.color',
  'scene.resolved',
  'scene.color',
  'scene.depth',
  'gbuffer.normal',
  'gbuffer.material',
  'gbuffer.albedo',
  'gbuffer.motion',
]

const reject = (why: string): never => {
  throw fault('pixelTrace', ['inspectPixels'], why)
}

/** Resolve a candidate in the compact software visibility buffer. It is not
 * necessarily the final surface: hardware geometry can win the depth test. */
export function virtualSample(
  tile: number,
  [x, y]: Point,
  tiles: Uint32Array,
  draw: Uint32Array,
  cells: Uint32Array,
  sceneDepth?: number,
) {
  const active = draw[1],
    requested = tiles[3]
  if (active === undefined || requested === undefined || tile * 4 + 3 >= tiles.length)
    return reject('Incomplete virtual tile directory.')
  if (active === 0) return { kind: requested ? 'hardwareFallback' : 'empty' } as const
  if (active !== requested || active * 512 > cells.length || active * 4 > tiles.length)
    return reject('Inconsistent virtual tile count.')
  if (!tiles[4 * tile]) return { kind: 'empty' } as const
  const slot = tiles[4 * tile + 1]
  if (slot >= active || tiles[4 * slot + 2] !== tile)
    return reject('Inconsistent virtual tile back-reference.')
  const at = (slot * 256 + (y & 15) * 16 + (x & 15)) * 2
  const owner = cells[at + 1]
  if (owner === 0) return { kind: 'empty' } as const
  const depth = new Float32Array(cells.buffer, cells.byteOffset + at * 4, 1)[0]
  if (!(owner & 65535) || !(depth >= 0 && depth <= 1)) return reject('Invalid visibility record.')
  return {
    kind: 'candidate',
    instanceSlot: owner >>> 16,
    triangle: (owner & 65535) - 1,
    depth,
    matchesDepth: sceneDepth === undefined ? null : depth === sceneDepth,
  } as const
}

/** For paused diagnostic replays with retain:true and trace:'detail'. One read
 * per requested attachment for all points. Coordinates are local to the view,
 * top-left origin, at the native resolution. Never inferred from a scaled image. */
export async function inspectPixels(
  view: RenderView,
  points: readonly Point[],
  options: Readonly<{ resources?: readonly string[]; virtual?: boolean }> = {},
) {
  const plan = view.plan,
    report = view.inspect(),
    work = report.work
  if (
    !work?.operations ||
    !work.dispatches ||
    !plan.work ||
    work.plan !== plan.work.hash ||
    work.deviceGeneration !== view.deviceGeneration ||
    work.submission !== report.submission
  )
    return reject('Render a frame with detail tracing on this device before inspecting pixels.')
  const [width, height] = report.renderSize
  if (!points.length || width !== report.outputSize[0] || height !== report.outputSize[1])
    return reject('Choose one or more native pixels.')
  const grid = tileGrid(report.renderSize)
  const samples = points.map(([x, y]) => {
    if (![x, y].every(Number.isSafeInteger) || x < 0 || x >= width || y < 0 || y >= height)
      return reject('Pixel outside the current view.')
    return {
      point: [x, y] as const,
      tile: Math.floor(y / 16) * grid.columns + Math.floor(x / 16),
      channels: Object.create(null) as Record<string, number[]>,
    }
  })
  const resources = new Map(report.resources.map((r) => [r.id, r]))
  const passes = new Map(report.passes.map((p) => [p.pass, p]))
  const active = (id: string) => {
    const state = passes.get(id)?.state
    return state === 'ran' || state === 'part' || state === 'fresh'
  }
  const available = (id: string) => resources.get(id)?.producers.some(active)
  const selection = new Set(options.resources ?? channels.filter(available))
  const virtual = options.virtual && available('geometry.virtual.visibility')
  if (virtual) selection.add('scene.depth')
  if (!selection.size) return reject('No diagnostic attachments in this frame.')
  const capture = async (id: string) => {
    const image = await view.capture(id)
    const next = view.inspect()
    if (
      view.plan !== plan ||
      view.deviceGeneration !== work.deviceGeneration ||
      next.submission !== report.submission ||
      next.frame !== report.frame ||
      next.world !== report.world
    )
      return reject('Frame changed during pixel capture.')
    return image
  }
  for (const id of selection) {
    const resource = resources.get(id)
    if (
      !resource ||
      !available(id) ||
      resource.size.length !== 3 ||
      resource.size[0] !== width ||
      resource.size[1] !== height ||
      resource.size[2] !== 1
    )
      return reject('Expected a produced, native 2D attachment: ' + id)
    const image = await capture(id)
    if (
      image.width !== width ||
      image.height !== height ||
      image.channels < 1 ||
      image.data.length !== width * height * image.channels
    )
      return reject('Attachment size does not match the submitted frame.')
    for (const {
      point: [x, y],
      channels,
    } of samples) {
      const at = (y * width + x) * image.channels
      channels[id] = Array.from(image.data.subarray(at, at + image.channels))
    }
  }
  const words = async (name: string) => {
    const id = 'geometry.virtual.' + name
    if (!available(id)) return reject('Missing virtual attachment: ' + id)
    selection.add(id)
    const { data } = await capture(id)
    return data instanceof Uint32Array ? data : reject('Expected integer visibility data.')
  }
  const virtualData = virtual
    ? {
        tiles: await words('tiles'),
        draw: await words('tileDraw'),
        cells: await words('visibility'),
      }
    : undefined
  // Walk producer declarations, including cached producers and read-only depth.
  // A dependency is not proof that its fragment survived coverage or blending.
  const reachable = new Set<string>()
  const byPass = new Map<string, Set<string>>()
  for (const op of plan.work.ops) {
    const inputs = byPass.get(op.pass) ?? new Set<string>()
    for (const input of op.needs) inputs.add(input)
    byPass.set(op.pass, inputs)
  }
  for (const id of selection)
    for (const pass of resources.get(id)?.producers ?? []) {
      if (reachable.has(pass)) continue
      reachable.add(pass)
      if (active(pass)) for (const input of byPass.get(pass) ?? []) selection.add(input)
    }
  const ops = new Map(plan.work.ops.map((op) => [op.key, op]))
  const operations = work.operations.flatMap((op) => {
    const source = ops.get(op.key)!
    return reachable.has(source.pass)
      ? [
          {
            ...op,
            pass: source.pass,
            feature: source.feature,
            implementation: source.implementation,
            needs: source.needs,
          },
        ]
      : []
  })
  const used = new Set(operations.flatMap((op) => op.dispatches))
  return {
    view: report.id,
    world: report.world,
    frame: report.frame,
    submission: work.submission,
    generation: work.deviceGeneration,
    plan: work.plan,
    size: report.renderSize,
    samples: samples.map((s) => ({
      ...s,
      virtual: virtualData
        ? virtualSample(
            s.tile,
            s.point,
            virtualData.tiles,
            virtualData.draw,
            virtualData.cells,
            s.channels['scene.depth']?.[0],
          )
        : null,
    })),
    operations,
    dispatches: work.dispatches.filter((d) => used.has(d.index)),
    decisions: work.decisions,
  }
}
