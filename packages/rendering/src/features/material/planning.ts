import type { Capabilities } from '../../ir/types'
import { fail } from '../../ir/fault'
import { freeze, canonical } from '../../ir/data'
import { hashText } from '../../shader/hash'
import { materialBake, type MaterialBakeRequest } from './device-bake'
import { literal, node, steps, whole, within, type Node, type Surface } from './node'
import { materialSampler } from './sample'

type Path = 'direct' | 'baked' | 'hybrid'
export type MaterialExecution = Readonly<{
  mode: Path | 'auto'
  capabilities: Capabilities
  width: number
  height: number
  extentM: readonly [number, number]
  /** Subsamples per baked texel. Direct shading has its own frame footprint. */
  samples?: 1 | 4
  precision?: MaterialBakeRequest['precision']
  /** Prefer storage output where supported, or reject any other route. */
  compute?: 'prefer' | 'require'
  seed?: MaterialBakeRequest['seed']
  inputs?: MaterialBakeRequest['inputs']
  /** Keep the baked outputs even without a shaded reader. */
  retain?: boolean
  visiblePixels: number
  frames: number
  budgetBytes: number
  /** Explicitly fixed input values and their point in time are part of the cache key. */
  frozen?: Readonly<{ tick: number; values: Readonly<Record<string, number>> }>
  /** Pre-measured total time for this whole request and profile. */
  measuredMs?: Partial<Record<Path, number>>
}>
function bindInputs(surface: Surface, frozen: NonNullable<MaterialExecution['frozen']>) {
  whole(frozen.tick, 'tick', 0, Number.MAX_SAFE_INTEGER)
  const known = new Map<Node, Node>()
  for (const n of steps(surface)) {
    const args = n.args.map((v) => known.get(v)!)
    if (n.input && Object.hasOwn(frozen.values, n.input)) {
      const x = frozen.values[n.input]
      known.set(
        n,
        node('field', 'field_constant(' + literal(x) + ')', [], {
          op: 'constant',
          literals: [x],
          uses: ['field.values'],
        }),
      )
    } else known.set(n, args.every((v, i) => v === n.args[i]) ? n : freeze({ ...n, args }))
  }
  return known.get(surface) as Surface
}
/** Plan the same graph for either device. Unsupported alternatives remain visible in the report. */
export function planMaterial(id: string, root: Surface, request: MaterialExecution) {
  const { width, height, extentM, capabilities: caps, visiblePixels, frames, budgetBytes } = request
  whole(width, 'width', 1, 8192)
  whole(height, 'height', 1, 8192)
  whole(frames, 'frames', 1, 1e9)
  whole(visiblePixels, 'visiblePixels', 1, Number.MAX_SAFE_INTEGER)
  whole(budgetBytes, 'budgetBytes', 0, Number.MAX_SAFE_INTEGER)
  for (const n of extentM) within(n, 'extentM', 1e-6, 1e6)
  const samples = request.samples ?? 1
  if (samples !== 1 && samples !== 4) fail('material.samples', ['samples'], 'Use one or four samples')
  const surface = request.frozen ? bindInputs(root, request.frozen) : root
  const nodes = steps(surface)
  const cost = (n: Node) =>
    n.op === 'fractal' ? 16 * n.literals![3] : n.op === 'cells' ? 27 : n.op === 'cover' ? 18 : 1
  const total = nodes.reduce((t, n) => t + cost(n), 0)
  const formatName = request.precision === 'full' ? 'rgba32float' : 'rgba16float'
  const planeBytes = request.precision === 'full' ? 16 : 8
  const { limits, formats } = caps
  const format = formats[formatName]
  const compute = !!(
    request.compute &&
    format?.store &&
    caps.supports.includes('compute') &&
    caps.supports.includes('storageWrite') &&
    limits.storageTextures > 0
  )
  const ports = compute
    ? Math.min(4, limits.storageTextures)
    : Math.min(4, limits.colorAttachments, Math.floor(limits.colorBytes / planeBytes))
  const candidates = (['direct', 'baked', 'hybrid'] as const).map((mode) => {
    const reasons: string[] = []
    const direct = mode === 'direct',
      hybrid = mode === 'hybrid'
    const base = hybrid && surface.op === 'wet' ? (surface.args[0] as Surface) : surface
    const cut = direct ? [] : steps(base)
    const stored = cut.reduce((t, n) => t + cost(n), 0)
    const bytes = direct ? 0 : width * height * planeBytes * 4
    if (request.compute === 'require' && (!compute || direct)) reasons.push('compute')
    if (direct && (request.seed || request.retain)) reasons.push('bake-required')
    if (!direct && request.inputs?.some((name) => !cut.some((n) => n.input === name)))
      reasons.push('unused-input')
    if (request.seed && !direct && !cut.some((n) => n.op === 'fractal' || n.op === 'cells'))
      reasons.push('no-seeds')
    if (hybrid && base === surface) reasons.push('no-static-cut')
    if (!direct) {
      if (bytes > budgetBytes) reasons.push('budget')
      if (Math.max(width, height) > limits.textureSize) reasons.push('textureSize')
      if (!format?.filter || (!format.render && !format.store)) reasons.push(formatName)
      if (limits.sampledTextures < 4 || limits.samplers < 1 || ports < 1) reasons.push('bindings')
      for (const item of cut) {
        if (item.input && !request.inputs?.includes(item.input)) reasons.push('live:' + item.input)
        if (
          (item.derives && item.op !== 'uv') ||
          !item.op ||
          ['instance', 'shade', 'react'].includes(item.op)
        )
          reasons.push('operation:' + (item.op ?? item.gives))
        if (
          item.op === 'surface' &&
          !item.literals![0] &&
          (item.args[3].op !== 'constant' || item.args[3].literals![0] !== 0.5)
        )
          reasons.push('relief')
      }
    }
    const passes = direct ? 0 : Math.ceil(4 / Math.max(1, ports))
    const work =
      width * height * stored * passes * samples +
      visiblePixels * frames * (total - stored + (direct ? 0 : 8)) +
      bytes / 4
    const measuredMs = request.measuredMs?.[mode] ?? null
    if (measuredMs !== null) within(measuredMs, 'measuredMs', 0, Number.MAX_VALUE)
    return { mode, work, bytes, passes, measuredMs, reasons: [...new Set(reasons)] }
  })
  const legal = candidates.filter(
    (c) => !c.reasons.length && (request.mode === 'auto' || request.mode === c.mode),
  )
  const measured = legal.length > 0 && legal.every((c) => c.measuredMs !== null)
  const rank = (row: (typeof candidates)[number]) => (measured ? row.measuredMs! : row.work)
  legal.sort(
    (a, b) =>
      rank(a) - rank(b) || a.bytes - b.bytes || a.passes - b.passes || a.mode.localeCompare(b.mode),
  )
  const chosen = legal[0]
  if (!chosen)
    fail(
      candidates.find((c) => c.mode === request.mode)?.reasons.includes('budget')
        ? 'material.budget'
        : 'material.unsupported',
      [id, request.mode],
      'No admissible execution path',
      { candidates },
    )
  const options: MaterialBakeRequest | undefined =
    chosen.mode === 'direct'
      ? undefined
      : {
          mode: chosen.mode === 'baked' ? 'bake' : 'hybrid',
          width,
          height,
          extentM,
          samples,
          precision: request.precision,
          compute,
          retain: request.retain,
          seed: request.seed,
          inputs: request.inputs,
          bytesPerSample: compute ? ports * planeBytes : limits.colorBytes,
          maxAttachments: ports,
        }
  const made = options ? materialBake(id, surface, options) : undefined
  // A seed family shares the lowered program. Keep the live tail and attachment partition
  // in the key. This identifies a plan only, never the content of a particular frame.
  const identity = made ? steps(made.surface) : nodes
  const ids = new Map(identity.map((n, i) => [n, i]))
  const key = hashText(
    canonical([
      id,
      chosen.mode,
      width,
      height,
      extentM,
      chosen.mode === 'direct' ? 1 : samples,
      request.frozen,
      ...(chosen.mode !== 'direct' && request.precision === 'full' ? ['full'] : []),
      made?.feature,
      identity.map((n) => [n.code, n.literals, n.uses, n.uniforms, n.args.map((a) => ids.get(a))]),
    ]),
  )
  return freeze({
    candidates,
    selected: chosen.mode,
    measured,
    key,
    surface: made?.surface ?? surface,
    feature: made?.feature,
    ...(made && { planes: made.planes }),
    ...(made?.seedBinding && { seedBinding: made.seedBinding }),
  })
}

/** Read a point in the vertical XY frame. Width is in metres, and includes the requested filter footprint. */
export function sampleMaterial(
  surface: Surface,
  point: readonly [number, number],
  width: number,
  inputs: Readonly<Record<string, number>> = {},
) {
  within(width, 'footprint', 1e-12, 1e6)
  for (const x of point) literal(x, 'coordinate')
  const value = materialSampler(surface, inputs)(point[0], point[1], width)
  const [p, q] = value.slope.g,
    length = Math.hypot(p, q, 1)
  const result = {
    ...value,
    normal: [-p / length, -q / length, 1 / length],
    heightM: value.depth * value.relief,
  }
  if (
    ![...value.color, ...value.slope.g, value.slope.l, value.roughness, result.heightM].every(
      Number.isFinite,
    )
  )
    fail('material.nonfinite', ['sample'], 'Non-finite result')
  return result
}
