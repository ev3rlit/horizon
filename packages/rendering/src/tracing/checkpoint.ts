/** Compensated f32 checkpoint format shared by local stores and the file host. */
import { fail } from '../ir/fault'
import type { Tile } from './types'

type Awaitable<T> = T | Promise<T>
type TileWriter = {
  manifest(): Awaitable<string | undefined>
  read(hash: string): Awaitable<Uint8Array | undefined>
  commit(
    hash: string,
    bytes: Uint8Array,
    manifest: string,
    authorize: () => void,
    previous?: string,
  ): Awaitable<void>
  close(): Awaitable<void>
  /** The file host must validate every referenced byte under this same exclusive lease. */
  verify?(manifest: string): Awaitable<void>
}
/** A synchronous FilmStore also satisfies this adapter. Remote stores may publish once per tile. */
export type TileStore = { open(): Awaitable<TileWriter>; wholeTiles?: boolean }

const checksum = async (data: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
type Row = { count: number; hash: string | null }
const invalid = (id = -1): never => fail('resume.checksum', ['checkpoint', id], 'Invalid GPU prefix')
const encoder = new TextEncoder()
// 3xRGB, direct/indirect second moments. A low part for each compensated sum.
export const stride = 22
const header = (key: string, id: number, n: number) =>
  encoder.encode(JSON.stringify(['trace.tile.1', key, id, n, stride]))
/** Validate the address, sample count, shape and bytes before accepting an incoming tile. */
export async function readTile(
  bytes: Uint8Array | undefined,
  key: string,
  id: number,
  count: number,
  t: Tile,
  hash: string,
) {
  const a = new Float32Array(t.width * t.height * stride)
  const prefix = header(key, id, count)
  if (
    !bytes ||
    bytes.length !== prefix.length + a.byteLength ||
    (await checksum(new Uint8Array(bytes))) !== hash ||
    prefix.some((b, i) => bytes[i] !== b)
  )
    return invalid(id)
  new Uint8Array(a.buffer).set(bytes.subarray(prefix.length))
  if (!a.every(Number.isFinite)) invalid(id)
  return a
}
export async function journal(
  writer: TileWriter,
  key: string,
  tiles: Tile[],
  target: number,
  resume: boolean,
  check: () => void,
) {
  const rows: Row[] = tiles.map(() => ({ count: 0, hash: null }))
  const manifest = async () =>
    JSON.stringify({
      version: 1,
      key,
      rows,
      digest: await checksum(encoder.encode(JSON.stringify([key, rows]))),
    })
  const read = async (id: number) => {
    const { count, hash } = rows[id],
      t = tiles[id]
    if (!hash) return new Float32Array(t.width * t.height * stride)
    return readTile(await writer.read(hash), key, id, count, t, hash)
  }
  const prior = await writer.manifest()
  if (resume) {
    if (!prior) fail('resume.missing', ['checkpoint'], 'No saved GPU film')
    let parsed
    try {
      parsed = JSON.parse(prior)
    } catch {
      return invalid()
    }
    if (parsed?.key !== key)
      fail('resume.key', ['checkpoint'], 'GPU view, surface, driver or transport changed')
    if (parsed.version !== 1 || !Array.isArray(parsed.rows) || parsed.rows.length !== rows.length)
      return invalid()
    for (let i = 0; i < rows.length; i++) {
      const row = parsed.rows[i]
      if (
        !row ||
        !Number.isInteger(row.count) ||
        row.count < 0 ||
        row.count > target ||
        (row.count === 0
          ? row.hash !== null
          : typeof row.hash !== 'string' || !/^[a-f0-9]{64}$/.test(row.hash))
      )
        invalid(i)
      // Never round a saved prefix to another reduction tree.
      if (row.count < target && row.count % 8 && ![1, 2, 4].includes(row.count))
        fail('resume.range', ['checkpoint', i], 'Extend only complete reduction groups')
      rows[i] = { count: row.count, hash: row.hash }
    }
    if ((await manifest()) !== prior) return invalid()
    // A file host can verify all tiles locally while it holds the exclusive lease.
    // The browser still authenticates each payload it actually consumes.
    if (writer.verify) await writer.verify(prior)
    else
      for (let i = 0; i < rows.length; i++) {
        check()
        if (rows[i].count) await read(i)
      }
  } else if (prior !== undefined) fail('job.busy', ['checkpoint'], 'Use resume or a new destination')
  return {
    rows,
    read,
    async commit(id: number, n: number, data: Float32Array) {
      if (
        !rows[id] ||
        !Number.isSafeInteger(n) ||
        n <= rows[id].count ||
        n > target ||
        data.length !== tiles[id].width * tiles[id].height * stride ||
        !data.every(Number.isFinite)
      )
        return invalid(id)
      const tag = header(key, id, n),
        bytes = new Uint8Array(tag.length + data.byteLength)
      bytes.set(tag)
      bytes.set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength), tag.length)
      const hash = await checksum(bytes),
        previous = rows[id].hash
      rows[id] = { count: n, hash }
      const next = await manifest()
      check()
      await writer.commit(hash, bytes, next, check, previous ?? undefined)
      check()
    },
  }
}
export const tileEdge = 128
export function layout(width: number, height: number) {
  const tiles: Tile[] = []
  for (let y = 0; y < height; y += tileEdge)
    for (let x = 0; x < width; x += tileEdge)
      tiles.push({ x, y, width: Math.min(tileEdge, width - x), height: Math.min(tileEdge, height - y) })
  return tiles
}
