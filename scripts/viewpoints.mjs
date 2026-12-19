import { frameIndex, parseWorld, serializeWorld, surfaceAt, maxDetailSites } from 'everlight-engine/core'
import { compileExample } from '../examples/compile.mjs'
import { appendViews, scout, alignViews } from './skyline.mjs'

export const scoutingOptions = {
  height: { type: 'string', default: '28' },
  ceiling: { type: 'string', default: '50000' },
  count: { type: 'string', default: '6' },
  frame: { type: 'string', default: '0' },
  sites: { type: 'string', default: '256' },
  detail: { type: 'boolean' },
}

function survey({ terrain, sections, rocks }, world, values) {
  const bounds = sections.map((s) => [...s.center, 0.5 * Math.hypot(...s.x, ...s.y, ...s.z)])
  for (const s of rocks) bounds.push([...s.center, 0.8 * Math.max(...s.scale)])
  return {
    height: (x, z) => surfaceAt(terrain, x, z),
    level: world.water?.level,
    bounds,
    clearance: Number(values.height),
    ceiling: Number(values.ceiling),
  }
}

async function refine(world, views, values) {
  const t = world.terrain.elevation
  const original = t.detailSites ?? []
  // The primary fit can change when any site is removed. Each unsuccessful
  // iteration drops at least one new site. The loop is bounded by the cap.
  while (views.length) {
    const sites = original.slice()
    for (const {
      eye: [x, , z],
    } of views)
      if (!sites.some(([u, v]) => u === x && v === z)) sites.push([x, z])
    if (sites.length > maxDetailSites)
      throw RangeError(
        '기존 정밀 지점을 포함해 ' +
          maxDetailSites +
          '곳까지 지정할 수 있습니다. --count를 줄여 보세요.',
      )
    t.detailSites = sites
    const adjusted = alignViews(views, survey(await compileExample(world), world, values))
    if (adjusted.length === views.length) return adjusted
    views = views.filter((v) => adjusted.some((a) => a.initialEye === v.eye))
  }
  return []
}
export async function scoutWorld(text, values) {
  const world = parseWorld(text)
  const frame = Number(values.frame)
  if (!Number.isSafeInteger(frame) || frame < 0 || frame > frameIndex(world.camera.at(-1).at))
    throw RangeError('카메라 경로 안의 정수 프레임을 입력하세요.')
  if (values.detail && world.terrain.elevation?.sampling !== 'adaptive')
    throw Error('--detail은 적응형 지형에서 사용하세요.')
  const fields = survey(await compileExample(world), world, values)
  const start = performance.now()
  const picks = scout({
    ...fields,
    sites: Number(values.sites),
    count: Number(values.count),
  })
  const ms = performance.now() - start
  const views = values.detail ? await refine(world, picks, values) : picks
  if (!views.length) throw Error('열린 원경을 찾지 못했습니다. 높이나 후보 수를 바꿔 보세요.')
  const doc = appendViews(world, views, frame)
  const json = serializeWorld(doc)
  if (Buffer.byteLength(json) > 1024 * 1024) throw Error('결과가 1 MiB를 넘습니다.')
  return { json, views, ms, marks: doc.bookmarks.slice(-views.length) }
}
