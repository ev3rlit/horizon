import { z } from 'zod'
import { worldSchema, type World } from './core.js'
import {
  cameraAt,
  FlyCamera,
  Transport,
  frameIndex,
  frameTime,
  timecode,
  type Bookmark,
  type Pose,
} from './core-camera.js'
import { elapsed } from './program.js'
import { reject, text } from './protocol.js'

export const cameraTrack = worldSchema.shape.camera
export const authoredPose = cameraTrack.element.omit({ at: true })
export const bookmarkList = worldSchema.shape.bookmarks.unwrap()
export const bookmark = bookmarkList.element
const point = z.tuple([z.number(), z.number(), z.number()])
// Interpolation can overshoot the declaration bounds on individual keys.
export const cameraPose = z.strictObject({
  eye: point,
  target: point,
  fov: bookmark.shape.fov,
}) satisfies z.ZodType<Pose>
export const cameraFields = {
  at: text.describe('Elapsed seconds or duration').optional(),
  frame: bookmark.shape.frame.describe('Zero-based frame index on the world timeline').optional(),
  bookmark: bookmark.shape.id.describe('Recall a named saved view').optional(),
}
export const cameraConditions = [
  { when: 'at', then: { exclude: ['frame', 'bookmark'] } },
  { when: 'frame', then: { exclude: ['bookmark'] } },
]
type Selector = z.output<z.ZodObject<typeof cameraFields>>

export function worldTime(world: World, at?: string) {
  const duration = world.camera.at(-1)!.at
  const t = at === undefined ? duration : elapsed(at)
  if (t > duration)
    reject('world.duration', ['arguments', 'at'], '카메라 타임라인의 끝을 초과합니다.', {
      duration,
      requested: t,
    })
  return t
}

export function savedView(world: World, id: string, byId = false) {
  const value = world.bookmarks?.find((item) => item.id === id)
  if (!value)
    reject(
      'bookmark.missing',
      byId ? ['resource', 'id'] : ['arguments', 'bookmark'],
      '저장한 시점의 이름을 확인하세요.',
      { id },
    )
  return value
}

function seek(world: World, seconds: number) {
  const clock = new Transport(world.camera.at(-1)!.at)
  clock.seek(seconds)
  return clock.time
}

// Validate discrete selectors before loading relief, replay or clock files.
// Continuous time has different defaults for each caller.
export function selectedFrame(world: World, args: Selector, mark?: Bookmark) {
  const duration = world.camera.at(-1)!.at
  const lastFrame = frameIndex(duration)
  if (args.frame !== undefined && args.frame > lastFrame)
    reject('camera.frame', ['arguments', 'frame'], '카메라 경로의 마지막 프레임을 초과합니다.', {
      lastFrame,
      requested: args.frame,
    })
  const selected = mark ?? (args.bookmark ? savedView(world, args.bookmark) : undefined)
  const index = selected?.frame ?? args.frame
  if (index === undefined) return
  return { index, time: seek(world, frameTime(index)), bookmark: selected }
}

export function cameraSample(world: World, args: Selector, mark?: Bookmark) {
  const selection = selectedFrame(world, args, mark)
  const selected = selection?.bookmark
  const time = selection?.time ?? seek(world, worldTime(world, args.at ?? '0'))
  const pose = selected ? new FlyCamera(selected).pose() : cameraAt(world.camera, time)
  return {
    time,
    frame: frameIndex(time),
    timecode: timecode(time),
    pose,
    ...(selected && { bookmark: selected }),
  }
}
