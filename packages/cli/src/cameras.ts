import { z } from 'zod'
import { fps, frameIndex } from './core-camera.js'
import {
  bookmark,
  bookmarkList,
  authoredPose,
  cameraPose,
  cameraSample,
  cameraTrack,
  savedView,
} from './camera-frame.js'
import { readFile } from './contracts.js'
import { text } from './protocol.js'
import { operation, type Resource } from './registry.js'
import { bookmarkNames, conditions, input, open, selection, selector } from './camera-source.js'
import { bookmarkRecipes } from './bookmark-authoring.js'
import { composeCamera } from './camera-authoring.js'
import { cameraEdit, cameraChanges } from './camera-edits.js'

const frame = z.strictObject({
  world: z.string(),
  time: z.number().nonnegative(),
  frame: bookmark.shape.frame,
  timecode: text,
  pose: cameraPose,
})
export const cameraResources: Resource[] = [
  cameraEdit,
  {
    kind: 'camera',
    aliases: ['cameras'],
    summary: 'The world camera path and saved viewpoints without geometry or simulation',
    schemas: {
      camera: cameraTrack,
      'camera-pose': cameraPose,
      'authored-camera-pose': authoredPose,
      'camera-key': cameraTrack.element,
    },
    suggestions: { bookmark: bookmarkNames },
    operations: [
      composeCamera,
      ...cameraChanges,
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
    suggestions: { bookmark: bookmarkNames },
    summary: 'A saved camera pose and its world frame',
    schemas: { bookmark, bookmarks: bookmarkList },
    operations: [
      ...bookmarkRecipes,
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
