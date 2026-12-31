import { fail } from '../../ir/fault'

/** One store belongs to one view and subexposure. A writer owns its lease until close.
 * Commit the content first and switch the manifest only while authorized. */
export interface FilmWriter {
  manifest(): string | undefined
  read(hash: string): Uint8Array | undefined
  commit(
    hash: string,
    bytes: Uint8Array,
    manifest: string,
    authorize: () => void,
    previous?: string,
  ): void
  close(): void
}
export interface FilmStore {
  open(): FilmWriter
}

/** In-memory prefix storage, useful for a live preview or worker without a filesystem. */
export function memoryFilmStore(): FilmStore {
  const tiles = new Map<string, Uint8Array>()
  let current: string | undefined,
    busy = false
  return {
    open() {
      if (busy) fail('job.busy', ['checkpoint'], 'A writer already owns this view')
      busy = true
      let closed = false
      return {
        manifest: () => current,
        read: (hash) => tiles.get(hash)?.slice(),
        commit(hash, bytes, manifest, check, previous) {
          check()
          if (closed) fail('job.cancelled', ['checkpoint'], 'Expired checkpoint writer')
          tiles.set(hash, bytes.slice())
          current = manifest
          if (previous && previous !== hash) tiles.delete(previous)
        },
        close() {
          if (!closed) {
            closed = true
            busy = false
          }
        },
      }
    },
  }
}

export type Rect = { id: number; x: number; y: number; width: number; height: number }
type RecordRow = { id: number; count: number; hash: string | null }
type Layout = { key: string; width: number; height: number; shutter: number }
export type Sums = {
  /** RGB low parts of emission, direct, indirect and the independent total, pixel-major. */
  correction: Float64Array
  emission: Float64Array
  direct: Float64Array
  indirect: Float64Array
  radiance: Float64Array
  counts: Uint32Array
  mean: Float64Array
  variance: Float64Array
}
export const layers = ['emission', 'direct', 'indirect', 'radiance'] as const
/** Changing the sample order, layer units or accumulation arithmetic invalidates K. */
export const filmArithmetic = {
  schema: 'film.tile.2',
  sums: 'binary64-two-sum@1',
  order: 'pixel-path-ascending@1',
  layers,
} as const
const encoder = new TextEncoder()
const bytesPerPixel = 2 * 4 * 3 * 8 + 4 + 2 * 8
const checksum = async (bytes: Uint8Array<ArrayBuffer>) => {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
}
const header = (frame: Layout, rect: Rect, count: number) =>
  encoder.encode(
    JSON.stringify({
      schema: 'film.tile.2',
      frame,
      rect,
      range: [0, count],
      layout: ['rgb64le', ...layers, 'correction12x64le', 'count32le', 'mean64le', 'm264le'],
      bytes: bytesPerPixel * rect.width * rect.height,
    }) + '\n',
  )

function corrupt(id?: number): never {
  fail(
    'resume.checksum',
    id === undefined ? ['checkpoint'] : ['checkpoint', 'tile', id],
    'Invalid or damaged path accumulation',
    { needs: 'tile.complete' },
  )
}
function missing(id?: number): never {
  fail(
    'resume.missing',
    id === undefined ? ['checkpoint'] : ['checkpoint', 'tile', id],
    'A required checkpoint record is missing',
    { needs: 'tile.present' },
  )
}
export function tileLayout(width: number, height: number) {
  const rects: Rect[] = []
  for (let y = 0; y < height; y += 32)
    for (let x = 0; x < width; x += 32)
      rects.push({
        id: rects.length,
        x,
        y,
        width: Math.min(width - x, 32),
        height: Math.min(height - y, 32),
      })
  return rects
}

/** Walk a single tile using the full film's scanline stride. No per-platform alignment or padding. */
function transfer(frame: Layout, rect: Rect, count: number, sums: Sums, input?: Uint8Array) {
  const prefix = header(frame, rect, count)
  const length = prefix.length + bytesPerPixel * rect.width * rect.height
  const bytes = new Uint8Array(length)
  if (input) {
    if (input.length !== length || prefix.some((v, i) => input[i] !== v)) corrupt(rect.id)
    bytes.set(input)
  } else bytes.set(prefix)
  const data = new DataView(bytes.buffer)
  let at = prefix.length
  function field(values: Float64Array, index: number) {
    if (input) values[index] = data.getFloat64(at, true)
    else data.setFloat64(at, values[index], true)
    if (!Number.isFinite(values[index])) corrupt(rect.id)
    at += 8
  }
  for (let y = rect.y; y < rect.y + rect.height; y++)
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const i = y * frame.width + x
      for (const name of layers) for (let c = 0; c < 3; c++) field(sums[name], 3 * i + c)
      for (let c = 0; c < 12; c++) field(sums.correction, 12 * i + c)
      if (input) sums.counts[i] = data.getUint32(at, true)
      else data.setUint32(at, sums.counts[i], true)
      if (sums.counts[i] !== count) corrupt(rect.id)
      at += 4
      field(sums.mean, i)
      field(sums.variance, i)
      if (sums.variance[i] < 0) corrupt(rect.id)
    }
  return bytes
}

/** Persistence knows nothing about the integrator. Validate every promised tile before tracing. */
export async function checkpoints(
  writer: FilmWriter,
  frame: Layout,
  rects: Rect[],
  sums: Sums,
  target: number,
  resume: boolean,
  check: () => void,
) {
  const rows: RecordRow[] = rects.map(({ id }) => ({ id, count: 0, hash: null }))
  if (resume) {
    const raw = writer.manifest()
    if (raw === undefined) missing()
    let saved: { schema: string; frame: Layout; rows: RecordRow[]; checksum: string }
    try {
      saved = JSON.parse(raw)
    } catch {
      corrupt()
    }
    if (!saved || saved.schema !== 'film.checkpoint.2' || !Array.isArray(saved.rows)) corrupt()
    if (JSON.stringify(saved.frame) !== JSON.stringify(frame))
      fail(
        'resume.key',
        ['checkpoint', 'frame'],
        'Incompatible accumulation key, dimensions or shutter',
        { expected: frame, actual: saved.frame, needs: 'frame.same' },
      )
    const seen = new Set<number>()
    for (const row of saved.rows) {
      if (!row || !Number.isInteger(row.id) || !rects[row.id]) corrupt()
      if (seen.has(row.id))
        fail('resume.duplicate', ['checkpoint', 'tile', row.id], 'Duplicate checkpoint entry', {
          needs: 'tile.unique',
        })
      seen.add(row.id)
      if (!Number.isInteger(row.count) || row.count < 0) corrupt(row.id)
      if (row.count > target)
        fail('resume.range', ['checkpoint', 'tile', row.id], 'Cannot shorten a sample prefix')
      if (
        row.count === 0
          ? row.hash !== null
          : typeof row.hash !== 'string' || !/^[0-9a-f]{64}$/.test(row.hash)
      )
        corrupt(row.id)
      rows[row.id] = row
    }
    for (const { id } of rects) if (!seen.has(id)) missing(id)
    if (saved.checksum !== (await checksum(encoder.encode(JSON.stringify(rows))))) corrupt()
    for (const row of rows) {
      check()
      if (!row.hash) continue
      const bytes = writer.read(row.hash)
      if (!bytes) missing(row.id)
      if ((await checksum(bytes.slice())) !== row.hash) corrupt(row.id)
      transfer(frame, rects[row.id], row.count, sums, bytes)
    }
  }
  return async (rect: Rect, count: number) => {
    const previous = rows[rect.id].hash
    const bytes = transfer(frame, rect, count, sums)
    const hash = await checksum(bytes)
    rows[rect.id] = { id: rect.id, count, hash }
    const digest = await checksum(encoder.encode(JSON.stringify(rows)))
    const manifest = JSON.stringify({ schema: 'film.checkpoint.2', frame, rows, checksum: digest })
    check()
    writer.commit(hash, bytes, manifest, check, previous ?? undefined)
  }
}
