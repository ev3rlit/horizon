import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { cameraAt, fps, parseWorld } from 'everlight-engine/core'

export const width = 1152,
  height = 480
export const hash = (data) => createHash('sha256').update(data).digest('hex')

// Run after assembling the field kit. These are the exact files the other
// viewers exported, including each panorama and motion bookmark.
const locations = [
  ['rainline', 'field', '비구름 아래 이끼밭'],
  ['cottongrass', 'field', '황새풀 습지'],
  ['04-stokksnes', 'still', '두 개의 산'],
  ['05-landmannalaugar', 'divide', '고원의 분수령'],
  ['03-krossa', 492, '갈라진 물길'],
  ['cloudbreak', 'field', '구름 사이의 빛'],
  ['cloudbreak-side', 'field', '고개의 측면광'],
  ['04-stokksnes-detail', 'vista-6', '해안 절벽 아래'],
  ['03-krossa-detail', 'vista-6', '설산 너머의 골짜기'],
  ['05-landmannalaugar-detail', 'vista-1', '잔설의 경계'],
  ['black-sand', 'view-1', '검은 모래와 사구'],
  ['riverbank-light', 192, '강둑의 빛'],
  ['riverbank-autumn', 'view-1', '가을 강둑'],
  ['rainline-before', 'field', '이끼색 적용 전'],
  ['cottongrass-before', 'field', '습지색 적용 전'],
]
const spheres = ['빛이 드는 강둑', '상공에서 본 강', '구름이 비치는 석호', '유문암 산맥', '눈이 남은 골']
const motion = [
  ['03-krossa', 95, '자갈밭을 따라'],
  ['03-krossa', 515, '모래톱 위로'],
  ['04-stokksnes', 287, '물가에 낮게'],
  ['05-landmannalaugar', 191, '겹친 능선'],
]
export async function views(base, kit, movie) {
  const files = [
    ...locations.map(([id, at, label]) => [join(kit, 'worlds'), id, at, label]),
    ...spheres.map((label, i) => [
      join(base, 'panorama/downloads'),
      'Everlight-panorama-0' + (i + 1),
      'pano-1',
      label,
    ]),
    ...motion.map(([id, frame, label]) => [
      join(movie, 'downloads'),
      'Everlight-' + id + '-' + String(frame).padStart(3, '0'),
      'motion-' + frame,
      label,
    ]),
  ]
  return Promise.all(
    files.map(async ([dir, id, at, label]) => {
      const file = id + '.json',
        path = join(dir, file)
      const source = await readFile(path, 'utf8')
      const world = parseWorld(source)
      const mark = typeof at === 'string' ? world.bookmarks?.find((b) => b.id === at) : null
      if (typeof at === 'string' && !mark) throw Error('북마크를 찾지 못했습니다. ' + file + ' · ' + at)
      const frame = mark?.frame ?? at
      const flag = mark ? '--bookmark=' + at : '--frame=' + frame
      const { eye, target, fov } = mark ?? cameraAt(world.camera, frame / fps)
      const pose = { eye, target, fov }
      const info = {
        id,
        label,
        file,
        flag,
        frame,
        pose,
        mark: mark?.label,
        place: world.terrain.elevation.id,
        sha256: hash(source),
      }
      return { path, world, source, info }
    }),
  )
}
