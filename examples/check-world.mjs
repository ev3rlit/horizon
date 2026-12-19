import { compileExample } from './compile.mjs'
import { parseArgs } from 'node:util'
import { readWorld } from '../desktop/files.cjs'
import { parseWorld, evaluate, frameIndex, frameTime, surveyCamera, fps } from 'everlight-engine/core'

const usage = '사용법  node examples/check-world.mjs <월드.json> [--frame=240] [--json]'
async function inspect() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { frame: { type: 'string', default: '0' }, json: { type: 'boolean' } },
  })
  if (positionals.length !== 1) throw new Error(usage)
  const file = await readWorld(positionals[0])
  const world = parseWorld(file.text)
  const index = Number(values.frame)
  const last = frameIndex(world.camera.at(-1).at)
  if (!/^\d+$/.test(values.frame) || !Number.isSafeInteger(index) || index > last)
    throw new Error('프레임 번호는 0~' + last + ' 사이의 정수여야 합니다.')
  const { terrain, sections, rocks, plants } = await compileExample(world)
  const { t, pose, sun } = evaluate(world, frameTime(index))
  const path = surveyCamera(world, terrain)
  const report = {
    name: world.name,
    seed: world.seed,
    triangles: terrain.indices.length / 3,
    surroundTriangles: terrain.surround
      ? (terrain.surround.indices.length - terrain.indices.length) / 3
      : 0,
    sections: sections.length,
    rocks: rocks.length,
    plants: plants.length,
    frame: index,
    seconds: t,
    pose,
    sun,
    path,
  }
  if (values.json) {
    console.log(JSON.stringify(report, null, 2))
    return
  }
  const fmt = (values) => '[' + values.map((value) => value.toFixed(4)).join(', ') + ']'
  console.log(world.name + ' · 시드 ' + world.seed + ' · ' + fps + 'fps')
  console.log(
    '지형 삼각형',
    report.triangles,
    '· 건축 부재',
    report.sections,
    '· 바위',
    report.rocks,
    '· 풀',
    report.plants,
  )
  if (report.surroundTriangles) console.log('원경 삼각형 추가', report.surroundTriangles)
  console.log('#' + index + ' · ' + t.toFixed(4) + '초 · 수직 화각 ' + pose.fov.toFixed(3) + '°')
  console.log('위치', fmt(pose.eye), '· 주시점', fmt(pose.target), '· 태양 방향', fmt(sun))
  const low = path.minimum
  console.log('경로 표본', path.frames, '개')
  if (low)
    console.log(
      '최소 수직 간격',
      low.meters.toFixed(3) + 'm',
      '·',
      low.surface === 'terrain' ? '지형' : '수면',
      '· #' + low.frame,
    )
  for (const [key, label] of [
    ['outside', '지형 범위 밖'],
    ['submerged', '지형 또는 수면과 접촉하거나 그 아래에 위치'],
    ['noDirection', '카메라와 주시점의 거리가 1cm 미만'],
  ]) {
    const issue = path[key]
    if (issue) console.log('경고 ·', label, '· ' + issue.count + '개 프레임 · 처음 #' + issue.firstFrame)
  }
}
try {
  await inspect()
} catch (error) {
  console.error('월드 검사 실패 · ' + error.message)
  process.exitCode = 1
}
