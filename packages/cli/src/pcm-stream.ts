import { z } from 'zod'
import { asIssue, EngineFault, issue, replaySchema, compileMeterResult } from './core.js'
import { checkCancelled, reject, unwrap, type Environment } from './protocol.js'

const path = ['arguments', 'pcm']
const byteLimit = 256 * 1024 * 1024
const blockFrames = 1024

export function readMeter(raw: unknown) {
  return unwrap(compileMeterResult(raw))
}

export function binaryLayout(args: { encoding?: string; sampleRate?: number; channels?: number }) {
  if (args.encoding !== 'f32le') {
    for (const key of ['sampleRate', 'channels'] as const)
      if (args[key] !== undefined)
        reject(
          'input.conflict',
          ['arguments', key],
          '바이너리 표본의 형식을 --encoding f32le로 지정하세요.',
        )
    return
  }
  if (args.sampleRate === undefined)
    reject('input.required', ['arguments', 'sampleRate'], '--sample-rate로 초당 프레임 수를 지정하세요.')
  if (args.channels === undefined)
    reject('input.required', ['arguments', 'channels'], '--channels로 채널 수를 지정하세요.')
  return { sampleRate: args.sampleRate, channels: args.channels }
}
type Layout = NonNullable<ReturnType<typeof binaryLayout>>

async function* bytes(env: Environment, file: string, signal: AbortSignal) {
  try {
    if (file === '-') {
      if (!env.stdinBytes)
        reject('input.stdin', path, '바이너리 표준 입력을 제공하는 호스트가 필요합니다.')
      yield* env.stdinBytes(signal)
    } else if (env.readChunks) yield* env.readChunks(file, byteLimit, signal)
    else if (env.readBinary) yield await env.readBinary(file)
    else reject('input.binary', path, '바이너리 파일을 읽을 수 있는 호스트가 필요합니다.')
  } catch (error) {
    if (error instanceof EngineFault) throw new EngineFault({ ...error.data, path })
    throw new EngineFault(
      issue('input.read', {
        phase: 'validation',
        path,
        context: { file },
        cause: asIssue(error, 'validation', 'file.read'),
      }),
    )
  }
}

/** Decode fixed-size blocks, independent of the host pipe's chunk boundaries.
 * Keep the final incomplete window in the meter and never publish partial
 * readings after an I/O, input or measurement failure. */
export async function measureInterleaved(
  env: Environment,
  file: string,
  meter: ReturnType<typeof readMeter>,
  { sampleRate, channels }: Layout,
) {
  const stream = unwrap(meter.stream(sampleRate, channels))
  const stride = channels * Float32Array.BYTES_PER_ELEMENT
  const buffer = new Uint8Array(stride * blockFrames)
  const view = new DataView(buffer.buffer)
  const planar = Array.from({ length: channels }, () => new Float32Array(blockFrames))
  const inputs: z.output<typeof replaySchema> = []
  const capacity = z.toJSONSchema(replaySchema, { io: 'input' }).maxItems
  let size = 0,
    used = 0,
    frames = 0,
    pending = 0
  function consume() {
    const count = used / stride
    for (let i = 0, offset = 0; i < count; i++)
      for (const samples of planar) {
        samples[i] = view.getFloat32(offset, true)
        offset += 4
      }
    const result = stream.push(
      ...(count === blockFrames ? planar : planar.map((c) => c.subarray(0, count))),
    )
    if (!result.ok && result.error.code === 'audio.sample') {
      const { context, path: address } = result.error
      const channel = address[1],
        frame = context.frame
      if (typeof frame === 'number' && typeof channel === 'number')
        throw new EngineFault({
          ...result.error,
          context: { ...context, file, byteOffset: frame * stride + channel * 4 },
        })
    }
    const page = unwrap(result)
    if (capacity !== undefined && inputs.length + page.inputs.length > capacity)
      reject('audio.capacity', path, '측정한 이벤트 수가 재생 기록 한도를 초과했습니다.', {
        limit: capacity,
      })
    inputs.push(...page.inputs)
    frames = page.frames
    pending = page.pending
    used = 0
  }

  checkCancelled(env.signal)
  const controller = new AbortController()
  const stop = () => controller.abort()
  const timeout = env.timeoutMs ?? 10000
  const timer = file === '-' ? setTimeout(stop, timeout) : undefined
  env.signal?.addEventListener('abort', stop, { once: true })
  function check() {
    checkCancelled(env.signal)
    if (controller.signal.aborted)
      reject('input.timeout', path, '바이너리 표준 입력 대기 시간이 지났습니다.', { timeout })
  }
  try {
    for await (const chunk of bytes(env, file, controller.signal)) {
      check()
      if (!(chunk instanceof Uint8Array))
        reject('input.binary', path, 'PCM 입력에는 바이트 배열이 필요합니다.')
      size += chunk.length
      if (size > byteLimit)
        reject('input.limit', path, 'PCM 크기가 한도를 초과했습니다.', { limit: byteLimit })
      for (let i = 0; i < chunk.length;) {
        const n = Math.min(buffer.length - used, chunk.length - i)
        buffer.set(chunk.subarray(i, i + n), used)
        used += n
        i += n
        if (used === buffer.length) consume()
      }
    }
    check()
    if (used % stride)
      reject('pcm.truncated', path, '마지막 PCM 프레임이 완성되지 않았습니다.', {
        bytes: size,
        frameBytes: stride,
      })
    if (used) consume()
    return { inputs, frames, pending }
  } catch (error) {
    check()
    throw error
  } finally {
    clearTimeout(timer)
    env.signal?.removeEventListener('abort', stop)
  }
}
