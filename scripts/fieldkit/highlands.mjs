// Optional second pass after the short field exercises. The section
// viewer depends on the original fifteen documents in the basic kit.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseWorld, serializeWorld } from 'everlight-engine/core'
import { sha, number } from '../sequence/store.mjs'

const read = (path) => readFile(path, 'utf8')
const report = async (root, file = 'results.json') => JSON.parse(await read(join(root, file)))

export async function highlands({ version, put, files, movie }) {
  const surround = process.env.SURROUND ?? 'artifacts/surround'
  const study = process.env.CROSSING_STUDY ?? 'artifacts/crossing/study'
  const pilots = process.env.PILOTS ?? 'artifacts/pilots'
  const sections = process.env.SECTIONS ?? 'artifacts/sections'
  const edges = await report(surround)
  const route = await report(study, movie ? 'results.json' : 'pairs.json')
  const section = await report(sections)
  const article = movie ? 'everlight-crossing.ko.html' : 'everlight-crossing-pairs.ko.html'
  assert.equal(Boolean(route.movie), movie)
  assert.equal(version, route.version)
  assert.equal(version, section.version)
  assert.equal(route.shots.length, 2)
  assert.equal(section.shots.length, 24)
  assert.equal(edges.results.length, 3)
  async function verified(to, from, hash) {
    const bytes = await readFile(from)
    assert.equal(sha(bytes), hash, to)
    await put(to, bytes)
    return bytes
  }
  await verified('pages/everlight-sections.ko.html', join(sections, 'everlight-sections.ko.html'), section.html)
  await verified('pages/' + article, join(study, article), route.html)
  for (const [i, id] of ['crossing', 'crossing-detail'].entries()) {
    const file = id + '.json'
    await verified('worlds/' + file, 'docs/references/worlds/' + file, route.worlds[i])
  }
  for (const frame of [0, 1440, 2880]) {
    const plate = route.shots[1].hashes.find((hash) => hash.frame === frame)
    await verified(
      'media/crossing-' + number(frame) + '.png',
      join(pilots, 'detail-actual', 'frames', number(frame) + '.png'),
      plate.png,
    )
  }
  const guide = []
  for (const row of edges.results) {
    const { id, source, mark } = row
    assert.equal(mark.id, 'outer')
    assert.equal(files.get('worlds/' + id + '.json'), source)
    const detail = section.shots.find((s) => s.id === id + '-detail')
    assert.equal(files.get('worlds/' + id + '-detail.json'), detail.world)
    const file = 'surround-' + id.slice(3) + '.json'
    const bytes = await verified('worlds/' + file, 'docs/references/worlds/' + file, row.on)
    const world = parseWorld(bytes.toString('utf8'))
    assert.equal(world.terrain.elevation.surround, true)
    assert.deepEqual(world.bookmarks.at(-1), mark)
    delete world.terrain.elevation.surround
    assert.equal(sha(serializeWorld(world)), row.off)
    for (const name of ['centre', 'surround']) {
      const image = id + '-' + name + '.png'
      await verified('media/' + image, join(surround, image), row[name].sha)
    }
    guide.push({ id, label: mark.label, photo: mark.reference, file })
  }
  const template = await read(new URL('highlands.html', import.meta.url))
  return {
    content: template
      .replaceAll('__ARTICLE__', article)
      .replace('__TITLE__', movie ? '연속 비행과 지형 비교' : '비행 경로와 지형 비교')
      .replace(
        '__SUBTITLE__',
        movie
          ? '2분 비행을 재생하거나 같은 시각의 두 화면을 겹쳐 보세요.'
          : '2초 간격으로 두 화면을 겹쳐 보세요.',
      ),
    guide,
    notes: [
      'pages/everlight-sections.ko.html        24개 시선에서 측정한 지형 단면과 실제 거리',
      'pages/' + article + '    21.12 km의 비행 경로와 같은 구도의 지형 비교 61쌍',
      'surround-로 시작하는 월드 세 개는 원경을 켠 예입니다. outer 북마크를 선택하세요.',
      'crossing-detail.json의 카메라는 120초 동안 설산을 넘습니다. 두 월드가 같은 경로를 사용합니다.',
    ],
  }
}
