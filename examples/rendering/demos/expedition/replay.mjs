import { deepStrictEqual, ok } from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { expedition } from './index.ts'
import { explore } from '../walk.ts'

/** Reconstruct a complete expedition from the gallery download without a GPU. */
function replay(path) {
  const { id, api, size, ticks, events } = JSON.parse(readFileSync(path, 'utf8'))
  const demo = expedition.find((entry) => 'D' + entry.id === id)
  ok(demo, 'D19 또는 D20의 입력 기록이 필요합니다.')
  ok(Array.isArray(ticks) && Array.isArray(events), '요약 대신 -inputs.json 입력 기록을 전달하세요.')
  const expected = new Map(events.map((e) => [e.frame, e]))
  ok(expected.size > 0, '카메라 기록이 없습니다.')
  const frame = explore(demo)
  let time = 0,
    value,
    verified = 0,
    maxCameraDeltaMeters = 0,
    peakInstances = 0
  const states = new Set()
  for (const [index, tick] of ticks.entries()) {
    ok(Number.isFinite(tick.dt) && tick.dt >= 0 && tick.dt <= 0.1)
    time += tick.dt
    value = frame({ ...tick, time, keys: new Set(tick.keys) })
    peakInstances = Math.max(peakInstances, value.instances.length)
    states.add(value.metrics.날씨 ?? value.metrics.입수)
    const event = expected.get(index + 1)
    if (!event) continue
    deepStrictEqual(value.metrics, event.metrics, id + ' frame ' + event.frame)
    // Older downloads predate the interactive lens and contain no FOV sample.
    if (event.fov !== undefined)
      ok(Math.abs((value.fov ?? 0.83) - event.fov) < 1e-9, id + ' lens at frame ' + event.frame)
    // Math.sin/cos implementations can round differently on Chrome and Node.
    for (const key of ['eye', 'target']) {
      for (let i = 0; i < 3; i++) {
        const difference = Math.abs(value[key][i] - event[key][i])
        maxCameraDeltaMeters = Math.max(maxCameraDeltaMeters, difference)
      }
    }
    ok(maxCameraDeltaMeters < 1e-9, id + ' frame ' + event.frame)
    verified++
  }
  deepStrictEqual(verified, events.length)
  ok(
    value.note.includes(id === 'D19' ? '귀환 능선 도착' : '산길에 복귀'),
    '완주 후 저장한 입력 기록이 필요합니다.',
  )
  return {
    id,
    api,
    resolution: size,
    inputFrames: ticks.length,
    verifiedCameraAndMetrics: verified,
    maxCameraDeltaMeters,
    peakInstances,
    states: [...states],
    result: value.note,
  }
}
const paths = process.argv.slice(2)
ok(paths.length > 0, '완주 후 저장한 JSON 파일 경로를 전달하세요.')
console.log(JSON.stringify(paths.map(replay), null, 2))
