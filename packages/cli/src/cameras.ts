import { z } from 'zod'
import { defineWorld } from './core.js'
import { fps, frameIndex } from './core-camera.js'
import {
  bookmark,
  bookmarkList,
  cameraConditions,
  cameraFields,
  cameraPose,
  cameraSample,
  cameraTrack,
  savedView,
} from './camera-frame.js'
import { passThrough, readFile } from './contracts.js'
import { readSource, source, type Source } from './input.js'
import { text, type Environment } from './protocol.js'
import { operation, type IdentifierQuery, type Resource } from './registry.js'
import { worldPath } from './world.js'

const input = z.strictObject({
  ...source,
  world: text.describe('World path or ID under worlds/').optional(),
  passThrough,
})
const conditions = [{ when: 'world', then: { exclude: ['file', 'stdin', 'inputFormat'] } }]
const selector = input.extend(cameraFields)
const selection = [...conditions, ...cameraConditions]

async function open(env: Environment, args: Source & { world?: string }) {
  const doc = await readSource(env, args.world ? { file: worldPath(args) } : args)
  return doc.interpret(defineWorld)
}

export async function bookmarkNames({ file, world, env }: IdentifierQuery) {
  if ((!file && !world) || file === '-') return []
  return (await open(env, { file, world })).bookmarks?.map(({ id }) => id) ?? []
}
const frame = z.strictObject({
  world: z.string(),
  time: z.number().nonnegative(),
  frame: bookmark.shape.frame,
  timecode: text,
  pose: cameraPose,
})
export const cameraResources: Resource[] = [
  {
    kind: 'camera',
    aliases: ['cameras'],
    summary: 'The world camera path and saved viewpoints without geometry or simulation',
    schemas: { camera: cameraTrack, 'camera-pose': cameraPose, 'camera-key': cameraTrack.element },
    suggestions: { bookmark: bookmarkNames },
    operations: [
      operation({
        ...readFile,
        verb: 'get',
        summary: 'Return camera keys in time order',
        args: input,
        conditions,
        result: cameraTrack,
        async run({ env }, args) {
          return (await open(env, args)).camera
        },
      }),
      operation({
        ...readFile,
        verb: 'query',
        summary: 'Read the camera pose at a time, frame or bookmark (default initial frame)',
        args: selector,
        conditions: selection,
        result: cameraPose,
        async run({ env }, args) {
          return cameraSample(await open(env, args), args).pose
        },
      }),
      operation({
        ...readFile,
        verb: 'inspect',
        summary: 'Show the frame, timecode, pose and timeline limits',
        args: selector,
        conditions: selection,
        result: frame.extend({
          fps: z.literal(fps),
          duration: z.number().nonnegative(),
          lastFrame: bookmark.shape.frame,
          keys: z.int().positive(),
          bookmarks: z.int().nonnegative(),
          bookmark: bookmark.optional(),
        }),
        async run({ env }, args) {
          const world = await open(env, args)
          const duration = world.camera.at(-1)!.at
          return {
            world: world.name,
            fps,
            duration,
            lastFrame: frameIndex(duration),
            keys: world.camera.length,
            bookmarks: world.bookmarks?.length ?? 0,
            ...cameraSample(world, args),
          }
        },
      }),
    ],
  },
  {
    kind: 'bookmark',
    aliases: ['bookmarks'],
    identifier: bookmark.shape.id,
    identifiers: bookmarkNames,
    summary: 'A saved camera pose and its world frame',
    schemas: { bookmark, bookmarks: bookmarkList },
    operations: [
      operation({
        ...readFile,
        verb: 'get',
        summary: 'List the original saved views',
        args: input,
        conditions,
        result: bookmarkList,
        async run({ env }, args) {
          return (await open(env, args)).bookmarks ?? []
        },
      }),
      operation({
        ...readFile,
        verb: 'export',
        id: 'required',
        summary: 'Extract one authored bookmark',
        args: input,
        conditions,
        result: bookmark,
        async run({ env, command }, args) {
          return savedView(await open(env, args), command.resource.id!, true)
        },
      }),
      operation({
        ...readFile,
        verb: 'inspect',
        id: 'required',
        summary: 'Recall a bookmark and show the resulting camera and timecode',
        args: input,
        conditions,
        result: frame.extend({ bookmark }),
        async run({ env, command }, args) {
          const world = await open(env, args)
          const mark = savedView(world, command.resource.id!, true)
          return { world: world.name, ...cameraSample(world, {}, mark) }
        },
      }),
    ],
  },
]
