/** Publish, resume and independently reopen 24 fps image sequences and stereo audio. @module */
import { createHash, randomUUID } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { digest, snapshot, ok, fail, type Result } from 'everlight-engine/cinematic/data'
import {
  checkJob,
  validInputs,
  type OutputInputs,
  shutter,
  warmupStart,
  type OutputJob,
  type OutputPorts,
  type OutputFrame,
} from './render.js'
import { png, validPng, littleEndian, auxData, validAux, waveHeader } from './codecs.js'
export { png } from './codecs.js'
export {
  outputInputs,
  type OutputInputs,
  type OutputJob,
  type OutputPorts,
  type OutputFrame,
} from './render.js'

type Receipt = { key: string; frame: number; start: number; png: string; pcm: string; aux?: string }
type Manifest = {
  schema: 'cinematic.output.1'
  job: OutputJob & { inputs: OutputInputs }
  key: string
  receipts: string[]
  audio: string
  video?: string
}
export type Publication = {
  manifest: string
  written: number
  reused: number
  frames: number
  samplesPerChannel: number
  key: string
}
type Channel = 'png' | 'pcm' | 'aux'
const hash = (v: Buffer) => createHash('sha256').update(v).digest('hex')
async function fileHash(path: string) {
  const h = createHash('sha256')
  for await (const bytes of createReadStream(path)) h.update(bytes)
  return h.digest('hex')
}
function identity(job: OutputJob) {
  const { destination: _, ...pinned } = job
  return digest(pinned)
}
const prefix = (dir: string, n: number) => join(dir, 'frames', String(n).padStart(4, '0'))
const load = (file: string) => JSON.parse(readFileSync(file, 'utf8'))
class Conflict extends Error {}
class Denied extends Error {}
function check(ports: OutputPorts) {
  if (ports.signal?.aborted || !ports.authorize()) throw new Denied()
}
function publicLink(temp: string, path: string, same: () => boolean) {
  try {
    linkSync(temp, path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err
    if (!same()) throw new Conflict()
  }
}
/** Only a completed temporary file can acquire its final name. */
function publish(path: string, data: Buffer, ports: OutputPorts, replace = false) {
  const temp = path + '.' + randomUUID() + '.tmp'
  writeFileSync(temp, data, { flag: 'wx' })
  try {
    if (!readFileSync(temp).equals(data)) throw Error('readback')
    check(ports)
    if (replace) renameSync(temp, path)
    else publicLink(temp, path, () => readFileSync(path).equals(data))
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}
function receipt(dir: string, job: OutputJob, key: string, n: number) {
  const base = prefix(dir, n)
  const r: Receipt = load(base + '.json')
  if (
    r.key !== key ||
    r.frame !== n ||
    r.start !== 2000 * n ||
    Boolean(r.aux) !== Boolean(job.auxiliary)
  )
    throw Error('metadata')
  for (const channel of (job.auxiliary ? ['png', 'pcm', 'aux'] : ['png', 'pcm']) as Channel[]) {
    const bytes = readFileSync(base + '.' + channel)
    if (hash(bytes) !== r[channel]) throw Error(channel)
    if (channel === 'png' && !validPng(bytes, job.width, job.height)) throw Error(channel)
    if (channel === 'pcm' && bytes.length !== 8000) throw Error(channel)
    if (channel === 'aux' && !validAux(job, bytes)) throw Error(channel)
  }
  return r
}

function encode(job: OutputJob, n: number, data: OutputFrame): Result<Partial<Record<Channel, Buffer>>> {
  const count = job.width * job.height
  if (!(data?.rgb instanceof Uint8Array) || data.rgb.length !== count * 3)
    return fail('missing', ['frame', n, 'rgb'])
  if (!(data.pcm instanceof Int16Array) || data.pcm.length !== 4000)
    return fail('missing', ['frame', n, 'pcm'])
  const channels: Partial<Record<Channel, Buffer>> = {
    png: png(data.rgb, job.width, job.height),
    pcm: littleEndian(data.pcm),
  }
  if (job.auxiliary) {
    if (
      !(data.linear instanceof Float32Array) ||
      data.linear.length !== count * 3 ||
      !(data.depth instanceof Float32Array) ||
      data.depth.length !== count ||
      !(data.ids instanceof Uint32Array) ||
      data.ids.length !== count
    )
      return fail('missing', ['frame', n, 'auxiliary'])
    if (
      data.linear.some((x) => !Number.isFinite(x)) ||
      data.depth.some((x) => !Number.isFinite(x) || x < 0)
    )
      return fail('corrupt', ['frame', n, 'auxiliary'])
    channels.aux = auxData(job, data as Required<OutputFrame>)
  }
  return ok(channels)
}

/** Only published frame names are fed to the codec. No shell or user-supplied switches. */
async function mux(dir: string, start: number, count: number, ports: OutputPorts) {
  const temp = join(dir, randomUUID() + '.mkv')
  try {
    await new Promise<void>((done, reject) => {
      const proc = spawn(
        'ffmpeg',
        [
          '-nostdin',
          '-loglevel',
          'error',
          '-framerate',
          '24',
          '-start_number',
          String(start),
          '-i',
          'frames/%04d.png',
          '-i',
          'audio.wav',
          '-frames:v',
          String(count),
          '-c:v',
          'ffv1',
          '-level',
          '3',
          '-pix_fmt',
          'bgr0',
          '-c:a',
          'pcm_s16le',
          '-fflags',
          '+bitexact',
          '-flags:v',
          '+bitexact',
          basename(temp),
        ],
        { cwd: dir, stdio: 'ignore', signal: ports.signal },
      )
      proc.once('error', reject)
      proc.once('close', (code) => (code === 0 ? done() : reject(Error('ffmpeg'))))
    })
    const dest = join(dir, 'review.mkv'),
      fingerprint = await fileHash(temp)
    check(ports)
    publicLink(temp, dest, () => hash(readFileSync(dest)) === fingerprint)
    return fingerprint
  } finally {
    if (existsSync(temp)) unlinkSync(temp)
  }
}

async function run(
  job: OutputJob,
  ports: OutputPorts,
  resuming: boolean,
  repair: boolean,
): Promise<Result<Publication>> {
  const checked = checkJob(job)
  if (!checked.ok) return checked
  let frame = job.frameRange[0]
  try {
    if (!validInputs(ports.inputs)) return fail('missing', ['inputs'])
    const inputs = snapshot(ports.inputs)
    if (job.inputs && digest(job.inputs) !== digest(inputs)) return fail('conflict', ['inputs'])
    if (job.edit && digest(job.edit) !== inputs.edit) return fail('conflict', ['edit'])
    const keys = Object.keys(inputs) as (keyof OutputInputs)[]
    const active = ports
    ports = {
      inputs,
      signal: active.signal,
      warmup: active.warmup?.bind(active),
      frame: active.frame.bind(active),
      authorize() {
        const current = active.inputs
        if (!current || keys.some((key) => current[key] !== inputs[key])) throw new Conflict()
        return active.authorize()
      },
    }
    const pinned = snapshot({ ...job, inputs })
    job = pinned
    check(ports)
    const dir = resolve(job.destination),
      key = identity(job),
      [first, end] = job.frameRange,
      frames = end - first
    if (frames * 8000 > 0xffffffff - 36) return fail('range', ['audio'])
    const manifest = join(dir, 'result.json'),
      identityPath = join(dir, 'job.sha256')
    mkdirSync(join(dir, 'frames'), { recursive: true })
    publish(identityPath, Buffer.from(key), ports)
    const receipts: string[] = [],
      audio: Buffer[] = [waveHeader(frames * 8000)]
    let written = 0,
      reused = 0,
      nextWarmup = true
    for (; frame < end; frame++) {
      check(ports)
      const base = prefix(dir, frame)
      let row: Receipt | undefined
      if (resuming && existsSync(base + '.json')) {
        try {
          row = receipt(dir, job, key, frame)
        } catch {
          if (!repair) return fail('corrupt', ['frame', frame])
        }
      }
      if (row) {
        reused++
        nextWarmup = true
      } else {
        if (nextWarmup) await ports.warmup?.(warmupStart(frame, job), frame)
        nextWarmup = false
        check(ports)
        const data = await ports.frame(frame, shutter(frame, job.samples, job.cuts))
        check(ports)
        const encoded = encode(job, frame, data)
        if (!encoded.ok) return encoded
        const files = Object.entries(encoded.value) as [Channel, Buffer][]
        const record: Receipt = { key, frame, start: frame * 2000, png: '', pcm: '' }
        for (const [k, bytes] of files) record[k] = hash(bytes)
        const prior = existsSync(base + '.json') ? load(base + '.json') : undefined
        if (prior && digest(prior) !== digest(record)) return fail('conflict', ['frame', frame])
        for (const [ext, bytes] of files) {
          const path = base + '.' + ext
          publish(
            path,
            bytes,
            ports,
            Boolean(repair && prior && existsSync(path) && hash(readFileSync(path)) !== record[ext]),
          )
        }
        publish(base + '.json', Buffer.from(JSON.stringify(record)), ports)
        row = receipt(dir, job, key, frame)
        if (prior) reused++
        else written++
      }
      audio.push(readFileSync(base + '.pcm'))
      receipts.push(digest(row))
    }
    const wav = Buffer.concat(audio)
    const output: Manifest = {
      schema: 'cinematic.output.1',
      job: pinned,
      key,
      receipts,
      audio: hash(wav),
    }
    publish(join(dir, 'audio.wav'), wav, ports, repair)
    if (job.mux) {
      const old = existsSync(manifest) ? (load(manifest) as Manifest) : undefined
      if (
        old?.video &&
        existsSync(join(dir, 'review.mkv')) &&
        old.video === (await fileHash(join(dir, 'review.mkv')))
      )
        output.video = old.video
      else output.video = await mux(dir, first, frames, ports)
    }
    check(ports)
    publish(manifest, Buffer.from(JSON.stringify(output)), ports)
    return ok({ manifest, written, reused, key, frames, samplesPerChannel: frames * 2000 })
  } catch (e) {
    if (ports.signal?.aborted) return fail('cancelled', ['frame', frame])
    if (e instanceof Error && /^cine\.[a-z.]+$/.test(e.message)) return fail(e.message, ['frame', frame])
    return fail(
      e instanceof Denied ? 'authority' : e instanceof Conflict ? 'conflict' : 'output',
      ['frame', frame],
      { message: e instanceof Error ? e.message : 'output' },
    )
  }
}

/** Render each frame and reject a duplicate key with different bytes. */
export function capture(job: OutputJob, ports: OutputPorts) {
  return run(job, ports, false, false)
}
/** Reopen closed receipts, optionally repairing only bytes backed by the original fingerprint. */
export function resume(job: OutputJob, ports: OutputPorts, options: { repair?: boolean } = {}) {
  return run(job, ports, true, options.repair === true)
}

/** Verify every referenced file, all decoded image dimensions and stereo chunk boundaries. */
export async function verify(manifest: string): Promise<Result<Publication>> {
  let frame = 0
  try {
    const dir = dirname(resolve(manifest)),
      m = load(manifest) as Manifest
    if (
      m.schema !== 'cinematic.output.1' ||
      !checkJob(m.job).ok ||
      !validInputs(m.job.inputs) ||
      (m.job.edit && digest(m.job.edit) !== m.job.inputs.edit) ||
      m.key !== identity(m.job) ||
      readFileSync(join(dir, 'job.sha256'), 'utf8') !== m.key
    )
      return fail('corrupt', ['job'])
    const [start, end] = m.job.frameRange,
      frames = end - start,
      wav = readFileSync(join(dir, 'audio.wav'))
    if (
      m.receipts.length !== frames ||
      hash(wav) !== m.audio ||
      wav.length !== 44 + frames * 8000 ||
      !wav.subarray(0, 44).equals(waveHeader(frames * 8000))
    )
      return fail('corrupt', ['audio'])
    for (frame = start; frame < end; frame++) {
      const row = receipt(dir, m.job, m.key, frame)
      const offset = 44 + (frame - start) * 8000
      if (
        digest(row) !== m.receipts[frame - start] ||
        hash(wav.subarray(offset, offset + 8000)) !== row.pcm
      )
        return fail('corrupt', ['frame', frame])
    }
    if (m.job.mux && (await fileHash(join(dir, 'review.mkv'))) !== m.video)
      return fail('corrupt', ['video'])
    return ok({
      manifest,
      key: m.key,
      frames,
      written: 0,
      reused: frames,
      samplesPerChannel: frames * 2000,
    })
  } catch {
    return fail('corrupt', ['frame', frame])
  }
}
