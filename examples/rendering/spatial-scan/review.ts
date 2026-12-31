/** A review copy keeps lossless display frames, timings and byte digests of the linear observations.
 * Full auxiliary and linear frame files remain the default for production masters. */
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { displayFilm, type Film } from '@everlight/rendering/offline'
import { printLook } from './print-look'
import { png } from '@everlight/cinematic-production/node'
import { digest } from 'everlight-engine/cinematic/data'

const channels = [
  'emission',
  'direct',
  'indirect',
  'radiance',
  'variance',
  'counts',
  'normal',
  'instance',
  'depth',
] as const
const bytes = (v: ArrayBufferView) =>
  createHash('sha256')
    .update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
    .digest('hex')
const prefix = (folder: string, frame: number) => join(folder, 'frames', String(frame).padStart(4, '0'))

export function reviewReceipt(
  folder: string,
  job: string,
  frame: number,
  film: Film,
  rgb: Uint8Array,
  samples: readonly { time: number; weight: number }[],
  pcmCalls: number,
  signal?: AbortSignal,
  proofEv?: number,
) {
  const path = prefix(folder, frame) + '.linear.json'
  const pngHash = bytes(png(rgb, film.width, film.height))
  const hashes = Object.fromEntries(channels.map((k) => [k, bytes(film[k])]))
  let proof
  if (proofEv !== undefined) {
    const image = png(displayFilm(film, 2 ** proofEv / 128), film.width, film.height)
    publish(prefix(folder, frame) + '.proof.png', image, signal)
    const look = png(printLook(film, 2 ** proofEv / 128), film.width, film.height)
    publish(prefix(folder, frame) + '.look.png', look, signal)
    proof = { ev: proofEv, sha256: bytes(image), look: bytes(look) }
  }
  const data = {
    ...(proof && { proof }),
    frame,
    job,
    samples,
    pcmCalls,
    hashes,
    png: pngHash,
    key: film.key,
    maxPassError: film.maxPassError,
    maxRoundingError: film.maxRoundingError ?? 0,
  }
  const record = JSON.stringify({ data, hash: digest(data) }) + '\n'
  publish(path, Buffer.from(record), signal)
}

function publish(path: string, record: Uint8Array, signal?: AbortSignal) {
  const tmp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(tmp, record, { flag: 'wx' })
  try {
    signal?.throwIfAborted()
    try {
      linkSync(tmp, path)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST' || !readFileSync(path).equals(record)) throw e
    }
  } finally {
    unlinkSync(tmp)
  }
}

export function checkReview(
  folder: string,
  job: string,
  frame: number,
  proofEv?: number,
  expected?: readonly { time: number; weight: number }[],
): number {
  const stem = prefix(folder, frame),
    path = stem + '.linear.json'
  if (!existsSync(path)) throw Error('Missing review receipt')
  const { data, hash } = JSON.parse(readFileSync(path, 'utf8'))
  const receipt = JSON.parse(readFileSync(stem + '.json', 'utf8'))
  if (
    !data ||
    hash !== digest(data) ||
    data.frame !== frame ||
    data.job !== job ||
    data.pcmCalls !== 1 ||
    !/^[0-9a-f]{64}$/.test(data.key) ||
    !Array.isArray(data.samples) ||
    (expected !== undefined && digest(expected) !== digest(data.samples)) ||
    !Number.isFinite(data.maxRoundingError) ||
    data.maxRoundingError < 0 ||
    !Number.isFinite(data.maxPassError) ||
    data.maxPassError < 0 ||
    data.png !== receipt.png ||
    data.proof?.ev !== proofEv ||
    (data.proof &&
      (data.proof.sha256 !== bytes(readFileSync(stem + '.proof.png')) ||
        data.proof.look !== bytes(readFileSync(stem + '.look.png')))) ||
    !channels.every((k) => /^[0-9a-f]{64}$/.test(data.hashes?.[k]))
  )
    throw Error('Incompatible review receipt')
  return data.maxPassError
}
