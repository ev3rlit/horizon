/**
 * Add image and video capture to the CLI.
 * @module
 */
import { z } from 'zod'
import { bookmark, cameraFields, savedView, selectedFrame } from './camera-frame.js'
import { bookmarkNames } from './camera-source.js'
import { recording, recordingReport, type RecordingHost } from './recording.js'
import { edit } from './documents.js'
import { text } from './protocol.js'
import { operation, Registry, type Resource } from './registry.js'
import {
  viewReport,
  viewOptions,
  viewConditions,
  publishView,
  type CaptureHost,
} from './viewport-output.js'
export type { CaptureHost } from './viewport-output.js'
export type { RecordingHost, FrameEncoder } from './recording.js'

const pngFile = text.regex(/\.png$/i).describe('Project-relative PNG destination')

const report = viewReport.extend({ file: pngFile })
const options = viewOptions.extend({ output: pngFile })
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
      ...viewConditions,
      ...(camera ? [] : [{ when: 'frame', then: { exclude: ['bookmark'] } }]),
    ],
    result: report,

    async run(call, args: z.output<typeof frameOptions>) {
      return publishView(call, args, create, (world) => {
        const mark = camera ? savedView(world, call.command.resource.id!, true) : undefined
        const selected = selectedFrame(world, args, mark)
        const frame = selected?.index ?? 0
        return {
          frame,
          mark: selected?.bookmark?.id,
          render: ({ read }) => read(frame),
          report: report.parse,
        }
      })
    },
  })
}

/** Build an isolated registry snapshot. Existing camera commands,
 * optional workspace tools and the caller's registry stay intact. */
export function withCapture(base: Registry, create: CaptureHost, encode?: RecordingHost): Registry {
  if (encode && base.schemas().has('recording-report'))
    throw Error('Schema name collision: recording-report')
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
        query.verb === 'capture' || (encode && query.verb === 'record')
          ? ['main']
          : (target.identifiers?.(query) ?? []),
      schemas: {
        ...target.schemas,
        'capture-report': report,
        ...(encode && { 'recording-report': recordingReport }),
      },
      suggestions: { ...target.suggestions, bookmark: bookmarkNames },
      operations: [
        ...target.operations,
        capture(create, false),
        ...(encode ? [recording(create, encode)] : []),
      ],
    },
  )
}
