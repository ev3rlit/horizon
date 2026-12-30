/** Durable prefixes and frame publication. This entry point is only loaded by the file host. @module */
import { createHash, randomUUID } from 'node:crypto'
import {
  openSync,
  closeSync,
  fsyncSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { endianness } from 'node:os'
import { fail } from '../../ir/fault'
import type { Film } from '../film'
import { binaryKey } from '../identity'
import { layers, type FilmStore } from './checkpoint'
export { nativeExecutor, type NativeOptions, type NativeReport, type NativeView } from '../native/index'

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
function read(path: string) {
  try {
    return readFileSync(path)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw error
  }
}
function sync(path: string) {
  const fd = openSync(path, 'r')
  try {
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}
function busy(): never {
  fail('job.busy', ['checkpoint'], 'Another producer owns the output directory')
}

// A crash must not prevent the next process from resuming. A hard link installs a
// fully written lease; only one contender can claim the dead owner's cleanup ticket.
function exclusive(folder: string) {
  mkdirSync(folder, { recursive: true })
  const lock = join(folder, '.film.lock')
  const owner = String(process.pid) + '-' + randomUUID()
  const claim = join(folder, '.' + owner)
  writeFileSync(claim, owner, { flag: 'wx' })
  try {
    try {
      linkSync(claim, lock)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const old = read(lock)?.toString()
      if (!old || !/^\d+-[a-f0-9-]{36}$/.test(old)) busy()
      try {
        process.kill(Number(old.split('-')[0]), 0)
        busy()
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') busy()
      }
      const ticket = join(folder, '.expired-' + old)
      try {
        linkSync(lock, ticket)
      } catch {
        busy()
      }
      try {
        if (read(lock)?.toString() !== old) busy()
        unlinkSync(lock)
        try {
          linkSync(claim, lock)
        } catch {
          busy()
        }
      } finally {
        unlinkSync(ticket)
      }
    }
  } finally {
    unlinkSync(claim)
  }
  return () => {
    if (read(lock)?.toString() === owner) unlinkSync(lock)
  }
}

function atomic(folder: string, name: string, data: Uint8Array | string, authorize: () => void) {
  const temp = join(folder, '.' + randomUUID() + '.tmp')
  const path = join(folder, name)
  let pending = true
  try {
    writeFileSync(temp, data, { flag: 'wx' })
    sync(temp)
    authorize()
    renameSync(temp, path)
    pending = false
    sync(folder)
  } finally {
    if (pending && read(temp)) unlinkSync(temp)
  }
}

function tileName(digest: string) {
  if (!/^[a-f0-9]{64}$/.test(digest)) fail('resume.checksum', ['checkpoint'], 'Invalid tile digest')
  return digest + '.tile'
}

/** Each view and shutter time needs its own directory. Only checkpoint.json is mutable. */
export function diskFilmStore(directory: string): FilmStore {
  const folder = resolve(directory)
  return {
    open() {
      const release = exclusive(folder)
      let closed = false
      return {
        manifest: () => read(join(folder, 'checkpoint.json'))?.toString(),
        read: (digest) => read(join(folder, tileName(digest))),
        commit(digest, data, manifest, authorize, previous) {
          const check = () => {
            authorize()
            if (closed) fail('job.cancelled', ['checkpoint'], 'Expired file lease')
          }
          check()
          if (hash(data) !== digest) fail('resume.checksum', ['checkpoint'], 'Invalid tile checksum')
          atomic(folder, tileName(digest), data, check)
          atomic(folder, 'checkpoint.json', manifest, check)
          if (previous && previous !== digest) unlinkSync(join(folder, tileName(previous)))
        },
        close() {
          if (!closed) {
            closed = true
            release()
          }
        },
      }
    },
  }
}

export type FilmPublication = {
  delivery: string
  rgb: Uint8Array
  /** Optional standalone preview, published with the raw channels. */
  png?: Uint8Array
  signal?: AbortSignal
  authorize?: () => boolean
}

function formatOf(name: string) {
  const components = ['depth', 'instance', 'counts', 'variance'].includes(name) ? 1 : 3
  const Type =
    name === 'rgb'
      ? Uint8Array
      : name === 'instance'
        ? Int32Array
        : name === 'counts'
          ? Uint32Array
          : Float64Array
  return { components, Type }
}

/** Validate the separate raw layer bundle before reusing its cinematic frame receipt. */
export function verifyFilm(directory: string) {
  const folder = resolve(directory)
  function corrupt(name: string): never {
    fail('film.corrupt', ['publication', name], 'Missing or damaged published film channel')
  }
  let manifest: ReturnType<typeof publishFilm>
  try {
    manifest = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'))
  } catch {
    corrupt('result.json')
  }
  const names = [...layers, 'depth', 'normal', 'instance', 'counts', 'variance', 'rgb']
  if (
    !manifest ||
    manifest.schema !== 'film.output.2' ||
    typeof manifest.key !== 'string' ||
    !manifest.key ||
    typeof manifest.delivery !== 'string' ||
    !manifest.delivery ||
    !Number.isFinite(manifest.maxPassError) ||
    manifest.maxPassError < 0 ||
    !Number.isFinite(manifest.maxRoundingError) ||
    manifest.maxRoundingError < 0 ||
    !Number.isInteger(manifest.width) ||
    manifest.width <= 0 ||
    !Number.isInteger(manifest.height) ||
    manifest.height <= 0 ||
    !Array.isArray(manifest.files) ||
    manifest.files.length !== names.length
  )
    corrupt('result.json')
  const { publication, ...data } = manifest
  let expected: string
  try {
    expected = binaryKey('publication', data)
  } catch {
    corrupt('result.json')
  }
  if (expected !== publication) corrupt('result.json')
  for (const [i, name] of names.entries()) {
    const file = manifest.files[i]
    const { components, Type } = formatOf(name)
    if (
      !file ||
      file.name !== name ||
      file.components !== components ||
      file.format !== Type.name ||
      file.bytes !== manifest.width * manifest.height * components * Type.BYTES_PER_ELEMENT ||
      !/^[0-9a-f]{64}$/.test(file.digest)
    )
      corrupt(name)
    const data = read(join(folder, file.digest + '.bin'))
    if (!data || data.length !== file.bytes || hash(data) !== file.digest) corrupt(name)
  }
  if (manifest.preview !== undefined) {
    if (!/^[0-9a-f]{64}\.png$/.test(manifest.preview)) corrupt('preview')
    const bytes = read(join(folder, manifest.preview))
    if (!bytes || hash(bytes) + '.png' !== manifest.preview) corrupt('preview')
  }
  return manifest
}

/** Present all four linear layers, centre data and the display image as a single version.
 * A reader pins result.json once, then reads its immutable content-addressed channels. */
export function publishFilm(
  directory: string,
  film: Film,
  { delivery, rgb, png, signal, authorize }: FilmPublication,
) {
  const folder = resolve(directory)
  const check = () => {
    if (signal?.aborted || authorize?.() === false)
      fail('job.cancelled', ['publication'], 'Publication lease expired')
  }
  check()
  if (
    typeof film.key !== 'string' ||
    !film.key ||
    !Number.isSafeInteger(film.width) ||
    film.width <= 0 ||
    !Number.isSafeInteger(film.height) ||
    film.height <= 0 ||
    !Number.isFinite(film.maxPassError) ||
    film.maxPassError < 0 ||
    !Number.isFinite(film.maxRoundingError ?? 0) ||
    (film.maxRoundingError ?? 0) < 0
  )
    fail('film.invalid', ['publication'], 'Incomplete film metadata')
  if (typeof delivery !== 'string' || !delivery || endianness() !== 'LE')
    fail('film.publication', ['publication'], 'Expected a delivery key and little-endian numeric data')
  const release = exclusive(folder)
  try {
    const size = film.width * film.height
    const channels = Object.entries({
      ...(Object.fromEntries(layers.map((layer) => [layer, film[layer]])) as Record<
        (typeof layers)[number],
        Float64Array
      >),
      depth: film.depth,
      normal: film.normal,
      instance: film.instance,
      counts: film.counts,
      variance: film.variance,
      rgb,
    })
    const files = channels.map(([name, channel]) => {
      const { components, Type } = formatOf(name)
      if (
        !(channel instanceof Type) ||
        channel.length !== components * size ||
        channel.some((v) => !Number.isFinite(v)) ||
        (name === 'counts' && channel.some((v) => v === 0))
      )
        fail('film.invalid', ['publication', name], 'Invalid or incomplete image channel')
      const bytes = new Uint8Array(channel.buffer, channel.byteOffset, channel.byteLength)
      const digest = hash(bytes)
      atomic(folder, digest + '.bin', bytes, check)
      return { name, format: Type.name, components, bytes: bytes.length, digest }
    })
    const preview = png ? hash(png) + '.png' : undefined
    if (png && preview) atomic(folder, preview, png, check)
    const data = {
      schema: 'film.output.2',
      key: film.key,
      delivery,
      width: film.width,
      height: film.height,
      maxPassError: film.maxPassError,
      maxRoundingError: film.maxRoundingError ?? 0,
      files,
      ...(preview ? { preview } : {}),
    }
    const manifest = { ...data, publication: binaryKey('publication', data) }
    atomic(folder, 'result.json', JSON.stringify(manifest), check)
    return manifest
  } finally {
    release()
  }
}
