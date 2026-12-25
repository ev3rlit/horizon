// Assemble the field guide from the same files verified by the desktop
// and browser tests. No external requests, package registries or zip tool.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { parseWorld } from 'everlight-engine/core'
import { changes } from './fieldkit/changes.mjs'
import { highlands } from './fieldkit/highlands.mjs'
import { fingerprint } from './sequence/store.mjs'

const { values } = parseArgs({
  options: {
    highlands: { type: 'boolean', default: false },
    finder: { type: 'boolean', default: false },
    ridge: { type: 'boolean', default: false },
    movie: { type: 'boolean', default: false },
  },
})
if (values.movie && !values.highlands) throw Error('--movie를 사용할 때는 --highlands도 지정하세요.')

const root = process.env.INPUT ?? 'artifacts'
const motion = process.env.MOTION ?? join(root, 'motion')
const field = process.env.PHOTO_WORLDS ?? join(root, 'photo-worlds')
const light = process.env.LIGHT_DESKTOP ?? join(root, 'light-desktop')
const captures = process.env.FIELD_REFERENCE ?? join(root, 'field-reference')
const out = process.env.OUT ?? 'artifacts/Everlight-Terrain'
const text = (path) => readFile(path, 'utf8')
const { version } = JSON.parse(await text('package.json'))
const hash = (data) => createHash('sha256').update(data).digest('hex')
const manifest = new Map()
async function put(path, data) {
  assert.ok(!manifest.has(path), path)
  const output = join(out, path)
  if (path.endsWith('.json')) parseWorld(data.toString('utf8'))
  await mkdir(dirname(output), { recursive: true })
  await writeFile(output, data)
  manifest.set(path, hash(data))
}

const views = JSON.parse(await text(join(motion, 'results.json')))
const references = JSON.parse(await text(join(captures, 'results.json'))).shots
assert.equal(references.length, 4)
async function putReference(name, source, studio, player) {
  const shot = references.find((r) => r.name === name)
  assert.equal(shot?.world, hash(source))
  assert.deepEqual([shot.studio, shot.player, shot.frame], [studio, player, 0])
  assert.deepEqual([shot.width, shot.height], [2592, 1080])
  const png = await readFile(join(captures, name + '.png'))
  assert.equal(hash(png), shot.reference)
  await put('media/' + name + '.png', png)
}
let home = await text(new URL('fieldkit/index.html', import.meta.url))
assert.equal(views.version, version)
for (const [i, id] of ['03-krossa', '04-stokksnes', '05-landmannalaugar'].entries()) {
  const original = await readFile('examples/studio/worlds/' + id + '.json')
  assert.equal(hash(original), views.shots.find((s) => s.id === id).sha256)
  const world = parseWorld(original.toString('utf8'))
  const file = join(root, 'locations/downloads/Everlight-field-0' + (i + 1) + '.json')
  const detail = await readFile(file)
  const plus = parseWorld(detail.toString('utf8'))
  assert.equal(plus.bookmarks.length, world.bookmarks.length + 6)
  assert.equal(plus.terrain.elevation.detailSites.length, 6)
  assert.deepEqual(plus.camera, world.camera)
  assert.deepEqual(plus.bookmarks.slice(0, -6), world.bookmarks)
  await put('worlds/' + id + '.json', original)
  await put('worlds/' + id + '-detail.json', detail)
  await put('media/' + id + '.png', await readFile(join(root, 'capture', id + '.png')))
  const frame = 'motion-0' + [1, 3, 4][i] + '.png'
  await put('media/' + frame, await readFile(join(motion, frame)))
}
// The sample must take us from the original in Studio to the exact
// distributed world. Record the JPEG used by the picker, not a remote URL.
const report = JSON.parse(await text(join(field, 'results.json')))
const { photos } = JSON.parse(await text('docs/references/terrain.json'))
const samples = []
for (const id of ['rainline', 'cottongrass']) {
  const world = await readFile('docs/references/worlds/' + id + '.json')
  const w = parseWorld(world.toString('utf8'))
  const saved = await text(join(field, id, 'saved.json'))
  assert.deepEqual(parseWorld(saved), w)
  const result = report.find((r) => r.sha256 === hash(world))
  assert.equal(hash(saved), result.swatch.saved)
  assert.equal(w.terrain.high, result.swatch.pigment)
  assert.equal(w.bookmarks[0].frame, 0)
  const ref = w.bookmarks[0].reference
  const photo = photos.find((r) => r.serial === ref)
  const jpeg = await readFile('examples/studio/assets/references/' + ref + '.jpg')
  assert.equal(hash(jpeg), photo.sha256)
  assert.equal(photo.sha256, result.photos[0].sha256)
  await putReference(id, saved, result.shots[0].studio, result.shots[0].player)
  const draft = await readFile(join(field, id, 'unpainted.json'))
  const base = parseWorld(draft.toString('utf8'))
  assert.equal(base.terrain.high, result.swatch.original)
  base.terrain.high = w.terrain.high
  assert.deepEqual(base, w)
  const before = await readFile(join(field, id, 'before.png'))
  const after = await readFile(join(field, id, 'after.png'))
  assert.equal(hash(before), result.swatch.before)
  assert.equal(hash(after), result.swatch.after)
  const { stats, png } = changes(before, after)
  for (const key of ['width', 'height', 'mean', 'max'])
    assert.equal(stats[key], result.swatch.delta[key])
  await put('worlds/' + id + '-before.json', draft)
  await put('media/' + id + '-before.png', before)
  await put('media/' + id + '-after.png', after)
  await put('media/' + id + '-changes.png', png)
  console.log(id, stats)
  await put('media/' + ref + '.jpg', jpeg)
  await put('worlds/' + id + '.json', world)
  const { x, y, sample, pigment, amount, preserve } = result.swatch
  samples.push({
    id,
    ref,
    author: photo.author,
    license: photo.license,
    x,
    y,
    sample,
    pigment,
    amount,
    preserve,
    original: result.swatch.original,
    stats,
  })
}
home = home.replace("'__SAMPLES__'", () => JSON.stringify(samples).replaceAll('<', '\\u003c'))
const lighting = JSON.parse(await text(join(light, 'results.json')))
assert.deepEqual(
  [lighting.initial.azimuth, lighting.initial.elevation, lighting.side.azimuth, lighting.side.elevation],
  [238, 20, 12, 23],
)
const expectedLight = parseWorld(await text('docs/references/worlds/cloudbreak.json'))
for (const { name, world, studio, player } of lighting.files) {
  assert.ok(['cloudbreak', 'cloudbreak-side'].includes(name))
  const file = name + '.json'
  const bytes = await readFile(join(name === 'cloudbreak' ? 'docs/references/worlds' : light, file))
  assert.equal(hash(bytes), world)
  const expected = structuredClone(expectedLight)
  if (name === 'cloudbreak-side') Object.assign(expected.environment, { azimuth: 12, elevation: 23 })
  assert.deepEqual(parseWorld(bytes.toString('utf8')), expected)
  await putReference(name, bytes, studio, player)
  await put('worlds/' + file, bytes)
}
for (const [name, source] of Object.entries({
  'riverbank-autumn.png': 'swatch/studio.png',
  'riverbank-summer.png': 'swatch/initial.png',
  'color-studio.png': 'swatch/sampling.png',
  'riverbank-autumn.json': 'swatch/가을 강둑.json',
  'riverbank-light.json': 'field-test/강둑의 빛.json',
  'black-sand.json': 'map-test/검은 모래.json',
}))
  await put((name.endsWith('.json') ? 'worlds/' : 'media/') + name, await readFile(join(root, source)))

for (const [name, dir] of Object.entries({
  'terrain-atlas': root,
  'terrain-study': join(root, 'study'),
  locations: join(root, 'locations'),
  panorama: join(root, 'panorama'),
  motion,
})) {
  const file = 'everlight-' + name + '.ko.html'
  const bytes = await readFile(join(dir, file))
  if (name === 'motion') assert.equal(hash(bytes), views.html)
  await put('pages/' + file, bytes)
}
const finder = 'everlight-finder.ko.html'
const ridge = 'everlight-ridge.ko.html'
const buttons = []
if (values.finder) {
  const folder = process.env.FINDER ?? join(root, 'finder')
  const report = JSON.parse(await text(join(folder, 'results.json')))
  const bytes = await readFile(join(folder, finder))
  assert.equal(hash(bytes), report.html)
  assert.equal(report.version, version)
  assert.equal(report.photos.length, 156)
  await put('pages/' + finder, bytes)
  buttons.push(
    '<a id="finder" href="pages/' +
      finder +
      '">사진으로 구도 찾기 · ' +
      report.views.length +
      '개 시점 ↗</a>',
  )
}
if (values.ridge) {
  const folder = process.env.RIDGE ?? join(root, 'ridge')
  const report = JSON.parse(await text(join(folder, 'results.json')))
  const bytes = await readFile(join(folder, ridge))
  assert.equal(hash(bytes), report.html)
  assert.equal(report.engine, await fingerprint())
  assert.equal(report.photos, 156)
  const count = report.sites.reduce((n, site) => n + site.count, 0)
  assert.ok(Number.isSafeInteger(count) && count > 0)
  await put('pages/' + ridge, bytes)
  buttons.push('<a id="ridge" href="pages/' + ridge + '">능선 맞추기 · ' + count + '개 지점 ↗</a>')
}
const extra = values.highlands
  ? await highlands({ version, put, files: manifest, movie: values.movie })
  : { content: '', guide: null, notes: [] }
home = home
  .replace('<!--finder-->', () =>
    buttons.length ? '<div class="actions">' + buttons.join('') + '</div>' : '',
  )
  .replace('<!--highlands-->', () => extra.content)
  .replace('<!--summit-->', values.highlands ? '<a href="#horizon">원경과 비행</a>' : '')
  .replace("'__OUTER__'", () => JSON.stringify(extra.guide).replaceAll('<', '\\u003c'))
await put('index.html', home.replaceAll('__VERSION__', version))
await put(
  'NOTICE.txt',
  (await text('examples/studio/worlds/relief/NOTICE.txt')) +
    '\n' +
    (await text('examples/studio/assets/tundra/NOTICE.txt')),
)
await put(
  'CREDITS.txt',
  '사진은 pages 안의 HTML과 Studio 화면에 포함되어 있습니다. 사진 자료집에서 각각 저장할 수 있습니다.\n' +
    'media/lava-01.jpg와 media/grass-01.jpg는 같은 식별자의 JPEG 원본과 같습니다. 색 표본 위치는 화면에서 겹쳐 보여 줍니다.\n\n' +
    (await text(join(root, 'terrain-atlas/CREDITS.txt'))),
)
await put(
  'README.ko.txt',
  [
    'Everlight Engine ' + version + ' · 아이슬란드 지형 실습',
    '',
    '모든 파일을 같은 폴더에 풀고 index.html을 데스크톱 브라우저로 여세요.',
    'HTML과 이미지, 영상은 오프라인에서 볼 수 있습니다. 출처 페이지에는 네트워크가 필요합니다.',
    '실제 지표 고도에 절차적 변형을 가한 가상의 지형입니다. 지도로 쓰지 마세요.',
    '엔진은 별도입니다. worlds의 JSON을 Everlight Studio 창에 끌어 놓아 여세요.',
    'rainline.json과 cottongrass.json은 사진에서 색을 옮겨 만든 예입니다. 첫 북마크는 field입니다.',
    '두 월드의 이름에 -before를 붙이면 이끼색을 바꾸기 전 월드입니다. index.html에서 전후 차이를 확인하세요.',
    'cloudbreak.json과 cloudbreak-side.json에서 달라지는 값은 태양의 방위각과 고도입니다.',
    '',
    'pages/everlight-terrain-atlas.ko.html    현장 사진 156장과 출처',
    ...(values.finder
      ? ['pages/' + finder + '           현장 사진이나 내 사진과 비슷한 구도를 찾아 월드로 저장']
      : []),
    ...(values.ridge
      ? ['pages/' + ridge + '            봉우리와 고개로 카메라 위치와 화각을 찾아 월드로 저장']
      : []),
    'pages/everlight-terrain-study.ko.html    8가지 지형 실험과 월드 16개 내보내기',
    'pages/everlight-locations.ko.html        촬영 구도 31개와 지도',
    'pages/everlight-panorama.ko.html         8,192×4,096 구면 사진 5장과 시점 저장',
    'pages/everlight-motion.ko.html           16초 카메라 이동과 지형 시차 검사, MP4와 시점 저장',
    ...extra.notes,
    '',
    '참고 사진의 저자 및 라이선스는 CREDITS.txt에, 표고와 표면의 출처는 NOTICE.txt에 있습니다.',
    '',
  ].join('\n'),
)
const checksums = [...manifest].map(([path, hash]) => hash + '  ' + path).sort()
await writeFile(join(out, 'SHA256SUMS.txt'), checksums.join('\n') + '\n')
console.log('Saved', manifest.size, 'files and checksums in', out)
