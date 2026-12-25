// Bundle the eye-height study as a folder of static files. No server,
// JavaScript, fonts or external image requests are needed to view it.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { parseWorld, cameraAt, fps } from 'everlight-engine/core'
import { compileExample } from '../../compile.mjs'
import { sha, number, fingerprint } from './sequence/store.mjs'
import { floor } from './rail/guard.mjs'
import { places } from './rail/notes.mjs'

const input = process.env.RAIL ?? 'artifacts/rail'
const pilot = process.env.PILOTS ?? 'artifacts/rail-pilot'
const player = process.env.RAIL_PLAYER ?? 'artifacts/rail-player'
const out = process.env.OUT ?? 'artifacts/Everlight-Ground'
const text = (path) => readFile(path, 'utf8')
const html = (str) =>
  String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
const measurements = await readFile(join(input, 'results.json'))
const proof = await readFile(join(player, 'results.json'))
const { results } = JSON.parse(measurements)
const { views, archive, engine } = JSON.parse(proof)
assert.deepEqual(
  results.map((r) => r.name),
  Object.keys(places),
)
assert.deepEqual(
  views.map((r) => r.name),
  Object.keys(places),
)
assert.equal(engine, await fingerprint())
const files = new Map()
async function put(name, bytes) {
  assert.ok(!files.has(name))
  files.set(name, sha(bytes))
  const path = join(out, name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, bytes)
}
await put('checks/rails.json', measurements)
await put('checks/player.json', proof)
const { photos } = JSON.parse(await text('docs/references/terrain.json'))
const credits = [
  'Everlight Engine · 눈높이 실습',
  'Wikimedia Commons에서 받은 960 px JPEG를 변경 없이 수록했습니다. 사진별 원본, 저작자와 사용 조건은 아래와 같습니다.',
  '',
]
async function photo(serial) {
  const entry = photos.find((p) => p.serial === serial)
  const path = 'photos/' + serial + '.jpg'
  assert.ok(entry && entry.file.startsWith('https://commons.wikimedia.org/wiki/File:'))
  assert.ok(entry.licenseURL.startsWith('https://creativecommons.org/licenses/'))
  if (!files.has(path)) {
    const bytes = await readFile('examples/studio/assets/references/' + serial + '.jpg')
    assert.equal(sha(bytes), entry.sha256)
    await put(path, bytes)
    credits.push(path, entry.title, '저자 · ' + entry.author)
    if (entry.attribution) credits.push(entry.attribution)
    credits.push(
      entry.file,
      entry.license + ' · ' + entry.licenseURL,
      '수록본 · ' + entry.thumb,
      'SHA-256 · ' + entry.sha256,
      '',
    )
  }
  return { path, entry }
}

const sections = [],
  links = []
for (const [i, r] of results.entries()) {
  const { name, world, independent, stats } = r
  const { label, region, guide } = places[name]
  const num = String(i + 1).padStart(2, '0')
  const view = views[i]
  const content = await readFile(join(input, name + '.json'))
  const doc = parseWorld(content.toString('utf8'))
  assert.equal(view.archive, archive)
  assert.equal(view.world, world)
  assert.equal(sha(content), world)
  assert.deepEqual([r.frames, r.height, r.speed, fps], [192, 1.7, 1.5, 24])
  assert.equal(independent.hz, 408)
  const file = 'worlds/' + name + '.json'
  await put(file, content)
  const folder = join(pilot, name)
  const manifest = await readFile(join(folder, 'results.json'))
  const job = JSON.parse(manifest)
  assert.equal(job.engine, engine)
  assert.equal(job.world, world)
  await put('checks/' + name + '.json', manifest)
  const digest = createHash('sha256')
  const cells = []
  for (const [j, m] of doc.bookmarks.entries()) {
    assert.equal(m.frame, j * 96)
    const stem = number(m.frame)
    const path = 'frames/' + name + '-' + stem + '.png'
    const png = await readFile(join(folder, 'frames', stem + '.png'))
    const proofPNG = await readFile(join(player, name, stem + '.png'))
    const check = view.checks[j]
    assert.deepEqual(
      [check.id, check.frame, check.source, check.player],
      [m.id, m.frame, sha(png), sha(proofPNG)],
    )
    digest.update(sha(png))
    assert.equal(r.photos[j], m.reference)
    const { path: src, entry: p } = await photo(m.reference)
    await put(path, png)
    const desc = html(label + ' · ' + m.label)
    cells.push(`<article>
    <a class="picture" href="${path}"><img width="1152" height="480" src="${path}" alt="${desc} 엔진 화면" loading="lazy"/></a>
    <div class="meta"><time datetime="PT${4 * j}S">00:0${4 * j} · ${html(m.label)}</time><span>엔진 #${m.frame} ↗</span></div>
    <div class="motif">
      <a href="${src}"><img src="${src}" alt="${html(p.title)}" loading="lazy"/></a>
      <div>
        <span class="code">${html(m.reference.toUpperCase())}</span>
        <p>${html(guide[j])}</p>
        <small><a target="_blank" rel="noreferrer" href="${html(p.file)}">${html(p.author)}</a> · <a target="_blank" rel="noreferrer" href="${html(p.licenseURL)}">${html(p.license)}</a></small>
      </div>
    </div>
   </article>`)
  }
  assert.equal(cells.length, 3)
  assert.equal(digest.digest('hex'), job.sequenceHash)
  const data = await compileExample(doc)
  const height = floor(data.terrain, doc)
  const profile = []
  const intervals = (r.frames * independent.hz) / fps
  assert.equal(intervals + 1, independent.samples)
  for (let sample = 0; sample <= intervals; sample++) {
    const {
      eye: [x, y, z],
    } = cameraAt(doc.camera, sample / independent.hz)
    const gap = y - height(x, z)
    assert.ok(gap >= stats.lower && gap <= stats.upper)
    profile.push(
      ((960 * sample) / intervals).toFixed(4) + ',' + ((r.height + r.tolerance - gap) * 200).toFixed(4),
    )
  }
  links.push(`<a href="#${name}"><span class="code">${num}</span>${html(label)}</a>`)
  sections.push(`<section id="${name}">
   <div class="title">
     <p class="tag">${num} / 06</p><h2>${html(label)}</h2>
     <span class="code">${html(region)}</span>
     <a class="action" download="${name}.json" href="data:application/json;base64,${content.toString('base64')}">월드 JSON ↓</a>
   </div>
   <div class="plates">${cells.join('\n')}</div>
   <div class="chart">
    <div>
     <p>눈높이 <span class="value">${independent.low.toFixed(3)} ~ ${independent.high.toFixed(3)} m</span></p>
     <p>가속도 <span class="value">${stats.rawAcceleration.toFixed(3)} → ${stats.fittedAcceleration.toFixed(3)} m/s²</span></p>
     <p>수평 이동 <span class="value">${stats.distance.toFixed(2)} m</span></p>
    </div>
    <figure>
     <figcaption>눈높이 · 기준선 1.70 m<a href="#top">위로 ↑</a></figcaption>
     <svg class="profile" role="img" aria-label="${html(label)}의 눈높이. 위는 1.9 m, 아래는 1.5 m" viewBox="0 0 960 80" preserveAspectRatio="none">
       <path d="M0 .5H960M0 79.5H960M0 40H960M480 0V80" stroke="#435350" stroke-dasharray="3 3" stroke-width="1" fill="none"/>
       <polyline class="trace" points="${profile.join(' ')}"/>
     </svg>
     <div class="scale"><span>0 s</span><span>4 s</span><span>8 s</span></div>
    </figure>
   </div>
 </section>`)
}
const template = await text('examples/studio/scripts/rail/album.html')
const css = await text('examples/studio/scripts/rail/album.css')
const page = template
  .replace('/*STYLE*/', () => css)
  .replace('__INDEX__', () => links.join('\n'))
  .replace('<!--ROUTES-->', () => sections.join('\n'))
await put('index.html', page)
await put('CREDITS.txt', credits.join('\n'))
await put(
  'NOTICE.txt',
  (await text('examples/studio/worlds/relief/NOTICE.txt')) + '\n' + (await text('examples/studio/assets/tundra/NOTICE.txt')),
)
await put(
  'README.ko.txt',
  [
    'Everlight Engine · 사람의 눈높이에서',
    '폴더를 통째로 풀고 index.html을 브라우저에서 엽니다. 각 그림을 누르면 원래 파일을 볼 수 있습니다.',
    'worlds 폴더의 JSON을 Everlight Studio로 끌어 놓습니다. 세 북마크마다 참고 사진을 연결했습니다.',
    '각 월드에서 첫 시각은 0, 중간은 96, 마지막은 192 프레임입니다. Player에서 B로 옮길 수 있습니다.',
    'Everlight-Ground 폴더를 빌드한 엔진 저장소 루트에 두었다면 아래 명령으로 중간에서 열 수 있습니다.',
    '',
    ...results.map(
      (r) =>
        'npm run player -- --open=./Everlight-Ground/worlds/' + r.name + '.json --bookmark=middle --gate',
    ),
    '',
    'checks/rails.json은 경로 구성과 검사 결과이고 checks/player.json은 독립 앱에서 같은 시각을 다시 그린 결과입니다.',
    '나머지 여섯 검사 파일은 각 장면의 시퀀스 기록입니다. 3개 시점의 무손실 PNG가 frames 폴더에 있습니다.',
    '사진별 저자와 라이선스는 CREDITS.txt, 지형과 재질은 NOTICE.txt를 확인하세요.',
    '실제 지형에 절차적 변형을 한 가상 공간입니다. 항법과 측량에 사용할 수 없습니다.',
    '',
  ].join('\n'),
)
const sums =
  [...files.keys()]
    .sort()
    .map((name) => files.get(name) + '  ' + name)
    .join('\n') + '\n'
await writeFile(join(out, 'SHA256SUMS.txt'), sums)
console.log('Everlight Ground', files.size, 'records', files.get('index.html'))
