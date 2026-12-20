import { z } from 'zod'
import {
  Runtime,
  type Renderer,
  type World,
  asIssue,
  EngineFault,
  issue,
  milliseconds,
  ok,
  runTask,
  task,
  timeout,
  using,
} from './core.js'
import { reference } from './core-camera.js'
import { bookmark, cameraPose } from './camera-frame.js'
import { conditions, input, open } from './camera-source.js'
import { relief } from './elevation.js'
import { prepareGeometry } from './headless.js'
import { pngReadback } from './png-readback.js'
import { checkCancelled, identifier, reject, text, unwrap, type Environment } from './protocol.js'
import type { Call } from './registry.js'

const quality = z.enum(['preview', 'reference'])
const dimension = z.int().min(1).max(8192)
const viewport = z.strictObject({ width: dimension, height: dimension })
export const viewReport = z.strictObject({
  name: text,
  file: text,
  frame: bookmark.shape.frame,
  time: z.number().nonnegative(),
  pose: cameraPose,
  bookmark: bookmark.shape.id.optional(),
  quality,
  viewport,
  ...viewport.shape,
  bytes: z.int().positive(),
  baseRevision: identifier.nullable(),
  nextRevision: identifier,
  applied: z.boolean(),
})
export const viewOptions = input.omit({ passThrough: true }).extend({
  output: text,
  relief,
  width: dimension.describe('Logical viewport width, defaults to 960').optional(),
  height: dimension.describe('Logical viewport height, defaults to 540').optional(),
  quality: quality.optional(),
  dryRun: z.boolean().optional(),
})

export const viewConditions = [
  ...conditions,
  { when: 'width', then: { require: ['height'] } },
  { when: 'height', then: { require: ['width'] } },
  { when: 'quality', is: 'reference', then: { exclude: ['width', 'height'] } },
]

type Size = z.output<typeof viewport>
type Quality = z.output<typeof quality>
type Image = ReturnType<typeof pngReadback>
export type FrameSource = {
  read(frame: number): Promise<Image>
  signal: AbortSignal
  defer(cleanup: () => void | Promise<void>): void
}
type View = { frame: number; mark?: string; render(source: FrameSource): Promise<Image> }
type Shot = View & { world: World; quality: Quality; size: Size; relief?: string }
type Rendered = Image & { time: number; pose: z.output<typeof cameraPose> }

/** Supply an exclusive renderer per request. The request's Runtime owns
 * it from acquisition until release, including aborted or failed frames. */
export type CaptureHost = (
  request: Readonly<Size & { quality: Quality; signal: AbortSignal }>,
) => Renderer | Promise<Renderer>

function readback(create: CaptureHost, env: Environment, shot: Shot) {
  const { world, frame, mark, quality, size } = shot
  return using<Runtime, Rendered>(
    async ({ signal }) => {
      let device: Renderer
      try {
        device = await create({ ...size, quality, signal })
      } catch (error) {
        throw new EngineFault(asIssue(error, 'effect', 'capture.open'))
      }
      return new Runtime(device, async (candidate, pending) => {
        const prepared = await prepareGeometry(candidate, { ...env, signal }, shot.relief, pending)
        return prepared.data
      })
    },
    async (runtime, { signal, defer }) => {
      if (!runtime.renderer.capture)
        reject('capture.unavailable', ['verb'], 'PNG를 지원하는 렌더러가 필요합니다.')
      try {
        runtime.renderer.resize(size.width, size.height)
        const loaded = await runtime.load(world, mark ? { bookmark: mark } : { frame })
        signal.throwIfAborted()
        const shown = runtime.displayed
        if (!loaded || !shown) throw new EngineFault(issue('world.presentation', { kind: 'invariant' }))
        const { t: time, pose } = shown.frame
        let current = frame
        async function read(index: number) {
          signal.throwIfAborted()
          if (index !== current) {
            runtime.seekFrame(index)
            current = index
          }
          const raw = await runtime.capture({ frame: index, quality, manual: !!mark })
          signal.throwIfAborted()
          const image = pngReadback(raw)
          if (quality === 'reference' && (image.width !== size.width || image.height !== size.height))
            throw new EngineFault(
              issue('capture.dimensions', {
                phase: 'effect',
                context: { width: image.width, height: image.height },
              }),
            )

          return image
        }
        const image = await shot.render({ read, signal, defer })
        return ok({ ...image, time, pose: cameraPose.parse(pose) })
      } catch (error) {
        throw new EngineFault(asIssue(error, 'effect', 'capture.render'))
      }
    },
    (runtime) => runtime.dispose(),
  )
}

// The Node file port is also used for document edits. Retain the
// underlying cause while pointing an output error at the output argument.
async function destination(action: () => Promise<void>) {
  try {
    await action()
  } catch (error) {
    if (
      error instanceof EngineFault &&
      error.data.path[0] === 'arguments' &&
      error.data.path[1] === 'file'
    )
      throw new EngineFault(issue(error.data.code, { ...error.data, path: ['arguments', 'output'] }))
    throw error
  }
}

/** Validate the destination before acquiring a renderer. Validate the report and
 * close the renderer and any attached devices before the single atomic write. */
export async function publishView<T>(
  { env, command }: Call,
  args: z.output<typeof viewOptions>,
  create: CaptureHost,
  select: (world: World) => View & { report(candidate: z.output<typeof viewReport>): T },
): Promise<T> {
  const storage =
    env.binaryFiles ??
    reject('storage.unavailable', ['arguments', 'output'], '바이너리 저장소를 연결하세요.')
  const file = args.output,
    baseRevision = command.context.expectedRevision ?? null
  const world = await open(env, args)

  const view = select(world)
  const { frame, mark } = view
  const quality = args.quality ?? 'preview'
  const size =
    quality === 'reference' ? reference : { width: args.width ?? 960, height: args.height ?? 540 }
  await destination(() => storage.check(file, baseRevision, new Uint8Array()))
  checkCancelled(env.signal)
  // Only the readback runs inside the time-limited task. A late image
  // cannot race disposal or commit any bytes after a cancelled request.
  const image = unwrap(
    await runTask<Rendered>(
      task('viewport.' + command.verb, timeout(milliseconds(env.timeoutMs ?? 10000))),
      {
        mode: 'read',
        run: readback(create, env, {
          world,
          frame,
          mark,
          render: view.render,
          quality,
          size,
          relief: args.relief,
        }),
      },
      { signal: env.signal },
    ),
  )
  checkCancelled(env.signal)
  const result = view.report({
    name: world.name,
    file,
    frame,
    time: image.time,
    pose: image.pose,
    ...(mark && { bookmark: mark }),
    quality,
    viewport: size,
    width: image.width,
    height: image.height,
    bytes: image.data.length,
    baseRevision,
    nextRevision: await storage.revision(image.data),
    applied: !args.dryRun,
  })
  checkCancelled(env.signal)
  await destination(() =>
    args.dryRun
      ? storage.check(file, baseRevision, image.data)
      : storage.commit(file, baseRevision, image.data),
  )

  return result
}
