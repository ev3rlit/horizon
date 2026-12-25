import { cameraAt, fps, parseWorld, serializeWorld } from 'everlight-engine/core'
import { altitudeFit, heightKeys, resample } from './fit.mjs'
import { floor, inspect, surveyBounds, trackBox } from './guard.mjs'

const safeRadius = 0.18
const tolerance = 0.2

// Create a new, short camera track. Do not mutate the original viewpoints
// or scene. Retiming applies only to travel, never to wind and lighting.
export function groundPath(
  world,
  data,
  { frames = 8 * fps, speed = 1.5, height = 1.7, smooth = 0.22, shift = 4, photos } = {},
) {
  if (!Number.isSafeInteger(frames) || frames < 2 || frames > 3600 * fps)
    throw RangeError('마지막 프레임 번호는 2~86400 사이의 정수여야 합니다.')
  if (
    ![speed, height, smooth, shift].every(Number.isFinite) ||
    height <= tolerance ||
    speed <= 0 ||
    smooth < 0 ||
    shift < 0 ||
    shift > 32
  )
    throw RangeError('속도, 높이, 평활 시간, 옆으로 이동할 수 있는 거리(0~32 m)를 확인하세요.')
  if (photos && photos.length !== 3) throw Error('세 시점에 쓸 사진 식별자를 지정하세요.')
  const base = resample(world.camera, frames, speed)
  const a = base[0].eye,
    b = base.at(-1).eye
  const dx = b[0] - a[0],
    dz = b[2] - a[2],
    length = Math.hypot(dx, dz)
  if (shift > 0 && length < 1e-5)
    throw Error('경로의 양 끝이 같습니다. 이동 거리나 옆으로 이동할 범위를 조절하세요.')
  const bounds = surveyBounds(data, base, shift)
  const ground = floor(data.terrain, world)
  const fit = altitudeFit(base, frames, smooth)
  const schedule = Array.from({ length: frames + 1 }, (_, i) => cameraAt(base, i / fps).eye)
  const extent = trackBox(base)
  const report = {
    frames,
    speed,
    height,
    smooth,
    shift,
    safeRadius,
    tolerance,
    keys: base.length,
    terrain: { triangles: bounds.patches, maxGradient: bounds.slope, proxies: bounds.nearby.length },
    trials: [],
  }

  function candidate(offset) {
    // Positive offsets are to the right when looking down the track in
    // the engine's +X east, +Z south map.
    const sx = offset ? (-offset * dz) / length : 0,
      sz = offset ? (offset * dx) / length : 0
    if (
      extent.left + sx < -16000 ||
      extent.right + sx > 16000 ||
      extent.near + sz < -16000 ||
      extent.far + sz > 16000
    ) {
      report.trials.push({ offset, outside: true })
      return
    }
    const values = fit(schedule.map(([x, , z]) => ground(x + sx, z + sz) + height))
    const camera = heightKeys(base, values, [sx, sz])
    const stats = inspect(camera, frames, ground, bounds)
    const acceptable =
      stats.targetXZ > 0.01 &&
      stats.lower >= height - tolerance &&
      stats.upper <= height + tolerance &&
      stats.separation >= safeRadius
    report.trials.push({
      offset,
      lower: stats.lower,
      upper: stats.upper,
      separation: stats.separation,
      acceptable,
    })
    if (acceptable) return { offset, camera, stats }
  }

  // Search both sides at the same distance. For a tie keep the track with
  // less measured vertical acceleration. A larger shift is never preferred.
  for (let i = 0; i <= Math.ceil(shift * 4); i++) {
    const d = Math.min(shift, i / 4)
    const options = (d ? [d, -d] : [0]).map(candidate).filter(Boolean)
    if (!options.length) continue
    const { offset, camera, stats } = options.sort(
      (a, b) => a.stats.fittedAcceleration - b.stats.fittedAcceleration,
    )[0]
    const label = world.name + ' · 낮은 시점'
    const name = label.length <= 60 ? label : world.name
    const marks = [0, Math.floor(frames / 2), frames].map((frame, i) => {
      const pose = cameraAt(camera, frame / fps)
      const reference = photos?.[i] ?? world.bookmarks?.find((b) => b.reference)?.reference
      return {
        ...pose,
        frame,
        id: ['entry', 'middle', 'exit'][i],
        label: ['출발', '중간', '도착'][i],
        ...(reference ? { reference } : {}),
      }
    })
    const output = parseWorld(JSON.stringify({ ...world, name, camera, bookmarks: marks }))
    return { file: serializeWorld(output), report: { ...report, offset, stats } }
  }
  throw RangeError(
    '지면과 장애물 간격을 만족하는 경로가 없습니다. 높이나 이동 범위를 늘리거나 경로를 줄이세요.',
  )
}
