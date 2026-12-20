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
import { bookmark, cameraFields, cameraPose, savedView, selectedFrame } from './camera-frame.js'
import { bookmarkNames, conditions, input, open } from './camera-source.js'
import { edit } from './documents.js'
import { relief } from './elevation.js'
import { prepareGeometry } from './headless.js'
import { pngReadback } from './png-readback.js'
import { checkCancelled, identifier, reject, text, unwrap, type Environment } from './protocol.js'
import { operation, Registry, type Resource } from './registry.js'

const quality = z.enum(['preview', 'reference'])
const dimension = z.int().min(1).max(8192)
const viewport = z.strictObject({ width: dimension, height: dimension })
const pngFile = text.regex(/\.png$/i).describe('Project-relative PNG destination')
const report = z.strictObject({
  name: text,
  file: pngFile,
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
const options = input.omit({ passThrough: true }).extend({
  output: pngFile,
  relief,
  width: dimension.describe('Logical viewport width, defaults to 960').optional(),
  height: dimension.describe('Logical viewport height, defaults to 540').optional(),
  quality: quality.optional(),
  dryRun: z.boolean().optional(),
})

type Size = z.output<typeof viewport>
type Quality = z.output<typeof quality>
type Shot = { world: World; frame: number; mark?: string; quality: Quality; size: Size; relief?: string }
type Image = ReturnType<typeof pngReadback> & { time: number; pose: z.output<typeof cameraPose> }

/** Supply an exclusive renderer per request. The request's Runtime owns
 * it from acquisition until release, including aborted or failed frames. */
export type CaptureHost = (
  request: Readonly<Size & { quality: Quality; signal: AbortSignal }>,
) => Renderer | Promise<Renderer>

function readback(create: CaptureHost, env: Environment, shot: Shot) {
  const { world, frame, mark, quality, size } = shot
  return using<Runtime, Image>(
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
    async (runtime, { signal }) => {
      if (!runtime.renderer.capture)
        reject('capture.unavailable', ['verb'], 'PNG를 지원하는 렌더러가 필요합니다.')
      try {
        runtime.renderer.resize(size.width, size.height)
        const loaded = await runtime.load(world, mark ? { bookmark: mark } : { frame })
        signal.throwIfAborted()
        const shown = runtime.displayed
        if (!loaded || !shown) throw new EngineFault(issue('world.presentation', { kind: 'invariant' }))
        const raw = await runtime.capture({ frame, quality, manual: !!mark })
        signal.throwIfAborted()
        const image = pngReadback(raw)
        if (quality === 'reference' && (image.width !== size.width || image.height !== size.height))
          throw new EngineFault(
            issue('capture.dimensions', {
              phase: 'effect',
              context: { width: image.width, height: image.height },
            }),
          )
        return ok({ ...image, time: shown.frame.t, pose: cameraPose.parse(shown.frame.pose) })
      } catch (error) {
        throw new EngineFault(asIssue(error, 'effect', 'capture.render'))
      }
    },
    (runtime) => runtime.dispose(),
  )
}

// The Node file port is also used for document edits. Retain the
// underlying cause while pointing an output error at the PNG argument.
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

const frameOptions = options.extend({ frame: cameraFields.frame, bookmark: cameraFields.bookmark })
function capture(create: CaptureHost, camera: boolean) {
  return operation({
    ...edit,
    verb: 'capture',
    id: 'required',
    identifier: camera ? bookmark.shape.id : z.string().regex(/^main$/),
    summary: camera
      ? 'Capture a saved camera as a revision-checked PNG'
      : 'Capture a world frame as a revision-checked PNG',
    permissions: [...edit.permissions, 'execute'],
    previewPermissions: [...edit.previewPermissions, 'execute'],
    args: camera ? options : frameOptions,
    conditions: [
      ...conditions,
      { when: 'width', then: { require: ['height'] } },
      { when: 'height', then: { require: ['width'] } },
      { when: 'quality', is: 'reference', then: { exclude: ['width', 'height'] } },
      ...(camera ? [] : [{ when: 'frame', then: { exclude: ['bookmark'] } }]),
    ],
    result: report,
    async run({ env, command }, args: z.output<typeof frameOptions>) {
      const storage =
        env.binaryFiles ??
        reject('storage.unavailable', ['arguments', 'output'], '바이너리 저장소를 연결하세요.')
      const file = args.output,
        baseRevision = command.context.expectedRevision ?? null
      const world = await open(env, args)
      const mark = camera ? savedView(world, command.resource.id!, true) : undefined
      const selected = selectedFrame(world, args, mark)
      const frame = selected?.index ?? 0
      const quality = args.quality ?? 'preview'
      const size =
        quality === 'reference' ? reference : { width: args.width ?? 960, height: args.height ?? 540 }
      await destination(() => storage.check(file, baseRevision, new Uint8Array()))
      checkCancelled(env.signal)
      // Only the readback runs inside the time-limited task. A late image
      // cannot race disposal or commit any bytes after a cancelled request.
      const image = unwrap(
        await runTask<Image>(
          task('viewport.capture', timeout(milliseconds(env.timeoutMs ?? 10000))),
          {
            mode: 'read',
            run: readback(create, env, {
              world,
              frame,
              mark: selected?.bookmark?.id,
              quality,
              size,
              relief: args.relief,
            }),
          },
          { signal: env.signal },
        ),
      )
      checkCancelled(env.signal)
      const result = report.parse({
        name: world.name,
        file,
        frame,
        time: image.time,
        pose: image.pose,
        ...(selected?.bookmark && { bookmark: selected.bookmark.id }),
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
    },
  })
}

/** Build an isolated registry snapshot. Existing camera commands,
 * optional workspace tools and the caller's registry stay intact. */
export function withCapture(base: Registry, create: CaptureHost): Registry {
  if (base.schemas().has('capture-report')) throw Error('Schema name collision: capture-report')
  const resources = base.list()
  const camera = base.resource('camera')
  const view = resources.find((r) => r.kind === 'viewport')
  const target: Resource = view ?? {
    kind: 'viewport',
    aliases: ['viewports'],
    summary: 'An isolated runtime viewport',
    operations: [],
  }
  return new Registry(
    ...resources.filter((r) => r !== camera && r !== view),
    {
      ...camera,
      identifiers: (query) =>
        query.verb === 'capture' ? bookmarkNames(query) : (camera.identifiers?.(query) ?? []),
      operations: [...camera.operations, capture(create, true)],
    },
    {
      ...target,
      identifiers: (query) =>
        query.verb === 'capture' ? ['main'] : (target.identifiers?.(query) ?? []),
      schemas: { ...target.schemas, 'capture-report': report },
      suggestions: { ...target.suggestions, bookmark: bookmarkNames },
      operations: [...target.operations, capture(create, false)],
    },
  )
}
