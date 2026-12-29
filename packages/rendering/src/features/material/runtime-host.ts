import type { HostContext, HostModule } from '../../host/types'
import { extent, f32, input, lifetime, module, pass, read, texture, write } from '../../ir/build'
import { feature } from '../../ir/compose'
import { canonical } from '../../ir/data'
import { fail } from '../../ir/fault'
import { toHalf } from '../common/half'
import { inputName, node, steps, whole, type Surface } from './node'
import { bakeMaterialPage, materialPageLayout, type MaterialPyramid } from './runtime-bake'
import {
  materialPageDemand,
  rankMaterialDemand,
  type MaterialDemand,
  type MaterialPage,
} from './runtime-pages'

/** Visibility of a single chart in a view. UV bounds stay within [0,1]. */
export type MaterialProjection = Readonly<{
  uv: readonly [number, number, number, number]
  pixels: readonly [number, number]
}>
/** A material cut evaluated by a rendering host, with its own bounded world texture atlas.
 * Keep view-dependent or frequently changing operators after the resulting surface node. */
export type MaterialHostOptions = MaterialPyramid &
  Readonly<{
    surface: Surface
    extentM: readonly [number, number]
    budgetBytes: number
    /** Counts the coarsest page. The complete back buffer is included in the budget. */
    maxPages: number
    /** Limit new bundles across views at a presentation time, including the
     * mandatory base. Undelivered requests use the nearest resident parent. */
    maxNewPages?: number
    samples?: 1 | 4
    /** A committed, monotonically increasing input. Matching ticks must bind identical values. */
    tickInput?: string
    /** Uses the full chart at the view's rendering resolution by default. */
    projection?: (context: HostContext) => MaterialProjection
  }>

type Placement = { page: MaterialPage; slot: number; used: number }
type HostState = {
  storage: string
  stamp: string
  tick: number
  time: number
  serial: number
  written: number
  level: number
  dirty: boolean
  requests: Map<object, readonly MaterialDemand[]>
  visible: Map<string, Placement>
}
const key = (p: MaterialPage) => [p.mip, p.x, p.y].join('/')
const channels = ['color', 'material', 'relief', 'auxiliary']
const empty = (): HostState => ({
  storage: '',
  stamp: '',
  tick: -1,
  time: -Infinity,
  serial: 0,
  written: 0,
  level: -1,
  dirty: true,
  requests: new Map(),
  visible: new Map(),
})

// Two disjoint sets of slots ensure the previously published table remains usable
// if any producer or upload fails. Only one page occupies CPU scratch at a time.
function allocation(options: MaterialHostOptions) {
  const layout = materialPageLayout(options)
  const { interior, border, coarsest, pageBytes, scratchBytes } = layout
  const { budgetBytes } = options
  const maxPages = whole(options.maxPages, 'maxPages', 1, 65536)
  if (!border) fail('material.domain', ['border'], 'Bilinear virtual page lookup needs a border')
  const count = 2 ** coarsest
  const side = interior + 2 * border
  const tableBytes = count * count * 8
  // CPU tile, reduction scratch, one RGBA16F staging plane and both copies of the table.
  const fixed = pageBytes + scratchBytes + side * side * 8 + 2 * tableBytes
  const fitting = Math.floor((budgetBytes - fixed) / (side * side * 32))
  const cells = Math.min(fitting, 2 * maxPages, 2 * ((4 ** (coarsest + 1) - 1) / 3))
  if (!Number.isSafeInteger(budgetBytes) || cells < 2)
    fail(
      'material.budget',
      ['budgetBytes'],
      'Need a complete fallback bundle and a staging slot',
      { minimum: fixed + 2 * side * side * 32, budgetBytes },
      'validation',
    )
  const across = Math.ceil(Math.sqrt(cells)),
    down = Math.min(Math.ceil(cells / across), Math.floor(fitting / across))
  const capacity = Math.floor(Math.min(cells, across * down) / 2)
  return {
    ...layout,
    side,
    count,
    across,
    down,
    capacity,
    bytes: fixed + across * down * side * side * 32,
  }
}

type Allocation = ReturnType<typeof allocation>
function lookup(name: string, layout: Allocation) {
  const { count, side, interior, border, edge } = layout
  const samples = channels.map((channel, i) => {
    const tex = name + '_' + channel
    const load = (x: number, y: number) => `textureLoad(${tex}, origin + vec2i(${x}, ${y}), 0)`
    return `let plane_${i} = mix(mix(${load(0, 0)}, ${load(1, 0)}, f.x),
      mix(${load(0, 1)}, ${load(1, 1)}, f.x), f.y);`
  })
  return `fn ${name}(input: SurfaceInput) -> Matter {
    let uv = ${edge === 'repeat' ? 'fract(input.uv)' : 'clamp(input.uv, vec2f(0.0), vec2f(1.0))'};
    let cell = min(vec2i(uv * ${count}.0), vec2i(${count - 1}));
    let entry = textureLoad(${name}_table, cell, 0);
    let local_uv = uv * entry.z - floor(vec2f(cell) * (entry.z / ${count}.0));
    let at = entry.xy * ${side}.0 + vec2f(${border - 0.5}) + local_uv * ${interior}.0;
    let origin = vec2i(floor(at));
    let f = fract(at);
    ${samples.join('\n')}
    let p = plane_2.xy;
    let tangent = input.tangent.xyz;
    let bitangent = cross(input.normal, tangent) * input.tangent.w;
    let normal_slope = Slope(tangent * p.x + bitangent * p.y, max(0.0, plane_2.z - dot(p, p)));
    let relief = select(0.5, plane_2.w / max(plane_3.w, 1e-8), plane_3.w > 0.0);
    let albedo = plane_0.rgb / max(plane_0.a, 1e-8);
    return Matter(albedo, plane_0.a, sqrt(sqrt(max(0.0, plane_1.x))), plane_1.y,
      plane_1.z, plane_3.rgb, relief, plane_3.w, normal_slope, MODEL_STANDARD, vec2f(0.0),
      vec3f(0.0), plane_1.w, 0.0);
  }`
}

function tableOf(placements: Map<string, Placement>, layout: Allocation, level: number) {
  const { count, across } = layout
  const data = new Uint16Array(count * count * 4)
  // Coarse first, progressively overwrite covered cells with more detailed pages.
  for (const { page, slot } of Array.from(placements.values()).sort((a, b) => b.page.mip - a.page.mip)) {
    // A previous close view may have left a finer page resident. Do not sample
    // it in a distant view whose requested mip has already removed that band.
    if (page.mip < level) continue
    const span = 2 ** page.mip
    const entry = [toHalf(slot % across), toHalf(Math.floor(slot / across)), toHalf(count / span), 0]
    for (let y = page.y * span; y < (page.y + 1) * span; y++)
      for (let x = page.x * span; x < (page.x + 1) * span; x++) data.set(entry, (y * count + x) * 4)
  }
  return data
}

/** Builds a declarative feature, matching host module and composable Surface lookup. Shared
 * world storage schedules both views, uploads changed pages, then writes the lookup table
 * last. A failed or abandoned frame cannot advance the host's committed stamp. */
export function createMaterialPageHost(id: string, options: MaterialHostOptions) {
  const layout = allocation(options)
  const allowance =
    options.maxNewPages === undefined ? Infinity : whole(options.maxNewPages, 'maxNewPages', 1, 65536)
  const { interior, coarsest, side, count, across, down, capacity, bytes } = layout
  const names = channels.map((c) => id + '.' + c)
  const table = id + '.table',
    operation = id + '.upload',
    reader = id + '.lookup'
  const bindings = [...names, table]
  const name = 'pages_' + inputName(id)
  const nodes = steps(options.surface)
  const inputs = Array.from(new Set(nodes.flatMap((n) => (n.input ? [n.input] : [])))).sort()
  const required = Array.from(new Set([...inputs, ...(options.tickInput ? [options.tickInput] : [])]))
  const uniforms = Object.fromEntries(required.map((k) => [inputName(k), f32(input(k))]))
  const base = { x: 0, y: 0, mip: coarsest }
  function upload(context: HostContext) {
    const state = context.state('world', empty)
    const view = context.state('view', () => ({}))
    const storage = canonical(bindings.map((k) => context.generation(k)))
    const attached = storage === state.storage
    const scalar = (k: string) => {
      const number = context.running!.uniforms[inputName(k)]
      if (typeof number !== 'number' || !Number.isFinite(number))
        fail('material.input', [k], 'Expected a finite material input', {}, 'runtime')
      return number
    }
    const values = Object.fromEntries(inputs.map((k) => [k, scalar(k)]))
    const stamp = canonical(values)
    const tick = options.tickInput ? scalar(options.tickInput) : context.world.revision
    if (
      options.tickInput &&
      (!Number.isSafeInteger(tick) ||
        tick < 0 ||
        tick < state.tick ||
        (tick === state.tick && stamp !== state.stamp))
    )
      fail(
        'material.stale',
        [options.tickInput],
        'Inconsistent series of committed material inputs',
        { tick, committed: state.tick },
        'runtime',
      )
    const same = attached && stamp === state.stamp
    const projection = options.projection?.(context) ?? {
      uv: [0, 0, 1, 1] as const,
      pixels: context.renderSize,
    }
    const current = materialPageDemand({ ...projection, coarsest, interior, maxPages: count * count })
    // A view contributes only at its current presentation time. Removed views cannot
    // continue requesting pages. Later views merge their demand before selecting slots.
    const requests = new Map(same && state.time === context.time ? state.requests : [])
    requests.set(view, current)
    const ranked = rankMaterialDemand(Array.from(requests.values()).flat(), coarsest)
    const chosen = [base, ...ranked.slice(0, capacity - 1)]
    const visible = new Map<string, Placement>()
    const free = new Set(Array.from({ length: across * down }, (_, i) => i))
    if (attached) for (const p of state.visible.values()) free.delete(p.slot)
    const written = same && state.time === context.time ? state.written : 0
    let generated = 0,
      pending = 0
    for (const page of chosen) {
      const found = same && state.visible.get(key(page))
      if (found) {
        visible.set(key(page), { ...found, used: state.serial + 1 })
        continue
      }
      if (written + generated >= allowance) {
        pending++
        continue
      }
      const slot = free.values().next().value!
      free.delete(slot)
      const tile = bakeMaterialPage(options.surface, { ...options, inputs: values }, page)
      const region = {
        x: (slot % across) * side,
        y: Math.floor(slot / across) * side,
        width: side,
        height: side,
      }
      for (let i = 0; i < 4; i++) {
        const plane = tile.planes[i]
        // Associate RGB for interpolation. The material node unassociates it once.
        const packed = Uint16Array.from(plane, (v, j) =>
          toHalf(i === 0 && j % 4 !== 3 ? v * plane[j - (j % 4) + 3] : v),
        )
        if (packed.some((v) => (v & 0x7c00) === 0x7c00))
          fail('material.nonfinite', [names[i]], 'Page does not fit RGBA16F', {}, 'runtime')
        context.writeTexture(names[i], region, packed)
      }
      visible.set(key(page), { slot, page, used: state.serial + 1 })
      generated++
    }
    if (same)
      for (const entry of Array.from(state.visible.values()).sort((a, b) => b.used - a.used)) {
        if (visible.size === capacity) break
        if (!visible.has(key(entry.page))) visible.set(key(entry.page), entry)
      }
    const level = current[0].mip
    if (generated || state.dirty || state.level !== level) {
      state.dirty = true
      context.writeTexture(
        table,
        { x: 0, y: 0, width: count, height: count },
        tableOf(visible, layout, level),
      )
    }
    context.measure('render.material.pages.generated', generated)
    context.measure('render.material.pages.resident', visible.size)
    context.measure('render.material.pages.deferred', ranked.length + 1 - chosen.length + pending)
    context.measure(
      'render.material.pages.evicted',
      Array.from(state.visible.keys()).filter((k) => !same || !visible.has(k)).length,
    )
    context.afterSubmit(() => {
      Object.assign(state, {
        storage,
        stamp,
        tick,
        time: context.time,
        written: written + generated,
        visible,
        requests,
        level,
        dirty: false,
      })
      state.serial++
    })
  }
  const host: HostModule = { id, operations: { [operation]: upload } }
  const declaration = feature(
    id,
    { category: 'material', description: 'A world-shared virtual material atlas.' },
    ...bindings.map((resource) =>
      texture(resource, {
        format: 'rgba16float',
        lifetime: lifetime.external('world'),
        size: resource === table ? extent.fixed(count, count) : extent.fixed(side * across, side * down),
      }),
    ),
    pass.host(operation, {
      operation,
      uniforms,
      writes: bindings.map((k) => write(k, { mode: 'modify' })),
    }),
    module(reader, {
      description: 'Restores the baked surface at a chart position.',
      uses: ['field.matter', 'surface.types', 'field.values', 'surface.models'],
      reads: bindings.map((resource, i) =>
        read(resource, { as: name + '_' + (channels[i] ?? 'table') }),
      ),
      code: lookup(name, layout),
    }),
  )
  let surface = node('surface', name + '(input)', [], { uses: [reader] })
  for (const role of ['cuts', 'emits'] as const)
    if (nodes.some((n) => n.role === role)) surface = node('surface', '$0', [surface], { role })
  return { feature: declaration, host, surface, capacity, bytes }
}
