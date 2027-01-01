/** Equal-weight far-field observation over fixed-size Virtualized Field tiles. */
import { EngineFault, type TiledField } from '../engine'
import { createRaster, editRaster, fieldHost, rasterFeature } from '../features/field'
import { u32 } from '../ir/build'
import { render } from '../render'
import type { Budget } from '../representation/planner'
import { select, type HierarchyCosts } from './hierarchy-plan'

/** Compare measurements of the same equal-weight workload at pass creation.
 * The tree route uses the zero-level tile summaries. Byte budgets include
 * padded inputs and transient reduction textures, excluding the shared Field. */
export type TiledBandOptions =
  | { mode?: 'full' | 'summaries'; maxBytes?: number }
  | {
      mode: 'auto'
      costs: HierarchyCosts
      budget: Omit<Budget, 'profile' | 'automatic'>
    }

function storage(cells: number, pages: number, full: boolean) {
  const columns = Math.max(2, full ? cells : pages),
    rows = Math.max(2, full ? pages : 1)
  const uploadBytes = columns * rows * 4
  return {
    columns,
    rows,
    payload: {
      uploadBytes,
      hostBytes: uploadBytes,
      workBytes: uploadBytes + 16 * (1 + (full ? pages : 0)),
    },
  }
}

const input = 'radiance.tiles.source'
const intermediate = 'radiance.tiles.pages'
const output = 'radiance.tiles.mean'

function meanStage(from: string, to: string, count: number, rows: number) {
  return [
    render.texture(to, {
      format: 'rgba32float',
      size: render.extent.fixed(rows, 1),
      lifetime: render.lifetime.frame(),
    }),
    render.pass.image(to, {
      reads: [render.read(from, { as: 'samples' })],
      writes: [render.write(to, { as: 'result' })],
      uniforms: { count: u32(count) },
      ...(to === output ? { effect: true as const } : {}),
      program: render.wgsl`
        fn kernel(id:vec3u) -> Out {
          var total=0.0;
          for(var i=0u;i<u.count;i++){
            total+=textureLoad(samples,vec2i(i32(i),i32(id.x)),0).x;
          }
          return Out(vec4f(total/f32(u.count),0.0,0.0,1.0));
        }
      `,
    }),
  ]
}

/** Read the mean over all cells, including dark cells. All cells must have
 * the same angular weight. This summary cannot answer mirror or wall queries.
 * Own the edit chain so a delta can never be applied to an unrelated base. */
export function tiledBandPass(initial: TiledField, band: string, options: TiledBandOptions = {}) {
  const { side, counts, unit } = initial.spec
  const cells = side ** 3,
    pages = counts[0] * counts[1] * counts[2]
  const count = cells * pages
  const budget =
    options.mode === 'auto' ? options.budget.deviceBytes : (options.maxBytes ?? 64 * 1024 * 1024)
  if (!band.trim() || unit !== 'W/(m^2*sr)') throw RangeError('Invalid band or representation')
  if (!Number.isSafeInteger(budget) || cells > 8192 || pages > 8192)
    throw RangeError('Unsupported tile budget')
  const raw = storage(cells, pages, true),
    summaries = storage(cells, pages, false)
  const mode =
    options.mode === 'auto'
      ? select(
          options.costs,
          {
            revision: initial.spec.revision,
            from: 0,
            to: count,
            count,
            leafSize: cells,
            maxVisits: count,
          },
          { budget: options.budget, full: raw.payload, tree: summaries.payload },
        ) === 'full'
        ? 'full'
        : 'summaries'
      : (options.mode ?? 'full')
  const full = mode === 'full'
  const {
    columns,
    rows,
    payload: { workBytes: bytes },
  } = full ? raw : summaries
  if ((!full && mode !== 'summaries') || bytes > budget)
    throw RangeError('Unsupported tile budget or representation')
  if (initial.spec.missing === 'unknown' && initial.pages.length !== pages)
    throw RangeError('Incomplete tile coverage')
  const address = ([x, y, z]: readonly number[]) => x + counts[0] * (y + counts[1] * z)
  function source(grid: TiledField, index: readonly [number, number, number]) {
    const summary = grid.summary(0, index)
    if (!summary.ok) throw new EngineFault(summary.error)
    const { min, max, mean } = summary.value
    if (min < 0 || !Number.isFinite(Math.fround(max * Math.max(cells, pages))))
      throw RangeError('Invalid band amplitude')
    if (!full) return [mean]
    const page = grid.page(index)
    if (!page.ok) throw new EngineFault(page.error)
    return page.value.values
  }
  const data = new Float32Array(columns * rows)
  for (const { index } of initial.pages)
    data.set(source(initial, index), address(index) * (full ? columns : 1))
  let field = initial,
    raster = createRaster({ columns, rows, spacing: 1, origin: [0, 0] }, data, 1)
  function edit(change: Parameters<TiledField['edit']>[0]) {
    const before = field
    const result = before.edit(change)
    if (!result.ok) throw new EngineFault(result.error)
    const next = result.value
    const updates = new Map<number, readonly number[]>()
    let x0 = columns,
      y0 = rows,
      x1 = 0,
      y1 = 0
    for (const delta of next.work.changed) {
      const [x, y, z] = delta.key.split(',').map(Number)
      const row = address([x, y, z])
      updates.set(row, source(next, [x, y, z]))
      const selected = full ? delta.cells : [row]
      const j = full ? row : 0
      y0 = Math.min(y0, j)
      y1 = Math.max(y1, j + 1)
      if (selected === 'all') {
        x0 = 0
        x1 = cells
      } else
        for (const i of selected) {
          x0 = Math.min(x0, i)
          x1 = Math.max(x1, i + 1)
        }
    }
    const updated = !updates.size
      ? raster
      : editRaster(
          raster,
          { x: x0, y: y0, width: x1 - x0, height: y1 - y0 },
          (old, i, j) => updates.get(full ? j : i)?.[full ? i : 0] ?? old,
        )
    if (before !== field) throw RangeError('Concurrent field edit')
    raster = updated
    field = next
    return next
  }
  const rasters = { [input]: () => raster }
  const document = render.define(
    'radiance.tiles',
    rasterFeature(input, {
      size: [columns, rows],
      precision: 'full',
      description: 'One radiometric band over equal-weight tiles.',
    }),
    render.feature(
      'radiance.tiles.reduce',
      { category: 'lighting', description: 'Mean incident radiance over an equal-weight footprint.' },
      ...(full ? meanStage(input, intermediate, cells, pages) : []),
      ...meanStage(full ? intermediate : input, output, pages, 1),
    ),
  )
  function guard(submitted: TiledField) {
    if (submitted !== field) throw RangeError('Stale tile submission')
  }
  return Object.freeze({
    band,
    unit,
    mode,
    bytes,
    document,
    output,
    /** Per-page means in X-major order, before directional information is discarded. */
    pageMeans: full ? intermediate : input,
    rasters,
    host: fieldHost({ rasters }),
    guard,
    edit,
    get field() {
      return field
    },
  })
}
