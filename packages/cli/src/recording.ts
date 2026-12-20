import { z } from 'zod'
import { asIssue, EngineFault, issue } from './core.js'
import { fps, frameIndex, frameTime } from './core-camera.js'
import { cameraFields, selectedFrame } from './camera-frame.js'
import { edit } from './documents.js'
import { elapsed } from './program.js'
import { reject, text } from './protocol.js'
import { operation } from './registry.js'
import {
  publishView,
  viewConditions,
  viewOptions,
  viewReport,
  type CaptureHost,
  type FrameSource,
} from './viewport-output.js'

/** Each write settles before the next readback. finish returns the complete
 * MP4, and dispose runs on success, cancellation and every error path. */
export type FrameEncoder = {
  write(png: Uint8Array<ArrayBuffer>, frame: number): void | Promise<void>
  finish(): Uint8Array | Promise<Uint8Array>
  dispose(): void | Promise<void>
}
export type RecordingHost = (
  request: Readonly<{
    width: number
    height: number
    frames: number
    fps: number
    signal: AbortSignal
  }>,
) => FrameEncoder | Promise<FrameEncoder>

const mp4 = text.regex(/\.mp4$/i).describe('Project-relative MP4 destination')
const count = z
  .int()
  .min(1)
  .max(fps * 3600 + 1)
const options = viewOptions.extend({
  output: mp4,
  frame: cameraFields.frame,
  frames: count.describe('Exact number of frames, including the first').optional(),
  duration: text.describe('Positive duration rounded up to whole frames').optional(),
})
export const recordingReport = viewReport.omit({ bookmark: true }).extend({
  file: mp4,
  lastFrame: viewReport.shape.frame,
  frames: count,
  duration: z.number().positive(),
  fps: z.literal(fps),
})

function malformed(offset: number): never {
  throw new EngineFault(issue('record.mp4', { phase: 'effect', context: { offset } }))
}
// Check bounded ISO BMFF framing only. The trusted encoder owns the codec,
// sample tables and timing. Keep an independent copy across device disposal.
function movie(raw: Uint8Array) {
  if (!(raw instanceof Uint8Array) || raw.length > 16 * 1024 * 1024) malformed(0)
  const data = Uint8Array.from(raw),
    view = new DataView(data.buffer)
  let header = false,
    payload = false,
    offset = 0
  while (offset < data.length) {
    if (data.length - offset < 8) malformed(offset)
    let length = view.getUint32(offset),
      start = 8
    const type = String.fromCharCode(...data.subarray(offset + 4, offset + 8))
    if (length === 1) {
      start = 16
      if (data.length - offset < start) malformed(offset)
      length = Number(view.getBigUint64(offset + 8))
    } else if (!length) length = data.length - offset
    if (length < start || length > data.length - offset) malformed(offset)
    if (!offset && (type !== 'ftyp' || length < start + 8)) malformed(offset)
    if (type === 'moov') {
      if (header || length === start) malformed(offset)
      header = true
    }
    if (type === 'mdat' && length > start) payload = true
    offset += length
  }
  if (!header || !payload) malformed(offset)
  return data
}
async function encode(
  { read, signal, defer }: FrameSource,
  open: RecordingHost,
  frame: number,
  frames: number,
) {
  const first = await read(frame)
  const { width, height } = first
  try {
    signal.throwIfAborted()
    const encoder = await open({ width, height, frames, fps, signal })
    defer(() => encoder.dispose())
    for (let index = frame; index < frame + frames; index++) {
      signal.throwIfAborted()
      const image = index === frame ? first : await read(index)
      if (image.width !== width || image.height !== height)
        throw new EngineFault(
          issue('record.dimensions', {
            phase: 'effect',
            context: { frame: index, width: image.width, height: image.height },
          }),
        )
      await encoder.write(image.data, index)
    }
    signal.throwIfAborted()
    const bytes = await encoder.finish()
    signal.throwIfAborted()
    return { data: movie(bytes), width, height }
  } catch (error) {
    throw new EngineFault(asIssue(error, 'effect', 'record.encode'))
  }
}
export function recording(create: CaptureHost, open: RecordingHost) {
  return operation({
    ...edit,
    verb: 'record',
    id: 'required',
    identifier: z.string().regex(/^main$/),
    summary: 'Record consecutive world frames as a revision-checked MP4',
    permissions: [...edit.permissions, 'execute'],
    previewPermissions: [...edit.previewPermissions, 'execute'],
    args: options,
    conditions: [
      ...viewConditions,
      { when: 'frames', then: { exclude: ['duration'] }, otherwise: { require: ['duration'] } },
    ],
    result: recordingReport,
    async run(call, args) {
      const frames =
        args.frames ?? Math.ceil(elapsed(args.duration!, undefined, ['arguments', 'duration']) * fps)
      if (frames < 1) reject('record.duration', ['arguments', 'duration'], '0보다 긴 시간을 입력하세요.')
      return publishView(call, args, create, (world) => {
        const frame = selectedFrame(world, args)?.index ?? 0
        const lastFrame = frame + frames - 1,
          end = frameIndex(world.camera.at(-1)!.at)
        if (lastFrame > end)
          reject(
            'record.range',
            ['arguments', args.frames === undefined ? 'duration' : 'frames'],
            '녹화 구간이 카메라 경로를 벗어납니다.',
            { frame, lastFrame, end },
          )
        return {
          frame,
          render: (source) => encode(source, open, frame, frames),
          report: (candidate) =>
            recordingReport.parse({ ...candidate, frames, lastFrame, fps, duration: frameTime(frames) }),
        }
      })
    },
  })
}
