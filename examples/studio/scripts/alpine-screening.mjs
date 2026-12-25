// Assemble an offline screening room from verified renderer outputs. No
// server, fetched font, hot-linked photograph or video transcoding required.
import assert from 'node:assert/strict'
import { constants } from 'node:fs'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hash } from './alpine-audit.mjs'

const base = resolve(process.env.EXPEDITION ?? 'artifacts')
const root = resolve(process.env.OUT ?? 'artifacts/Everlight-Alpine')
const cinema = resolve(process.env.CINEMA ?? join(base, 'alpine-sound'))
const live = resolve(process.env.LIVE ?? join(base, 'alpine-paced'))
const photos = join(base, 'alpine-stills')
const lab = join(base, 'alpine')
const json = async (...path) => JSON.parse(await readFile(join(...path), 'utf8'))
const shots = (await json(photos, 'stills.json')).shots
const tracks = (await json(cinema, 'mix.json')).tracks
const survey = await json(base, 'alpine-ascent', 'motion.json')
const playback = await json(live, 'results.json')
const replay = await json(live, 'replay.json')
const viewer = await json(lab, 'viewer-test.json')
const report = await json(lab, 'results.json')
const assets = {}
const target = (path) => join(root, path)
for (const folder of ['films', 'frames', 'previews', 'records'])
  await mkdir(target(folder), { recursive: true })

async function keep(file, to, expected) {
  await copyFile(file, target(to), constants.COPYFILE_FICLONE)
  const sum = hash(await readFile(target(to)))
  if (expected) assert.equal(sum, expected, to)
  assets[to] = sum
}
async function emit(to, bytes) {
  await writeFile(target(to), bytes)
  assets[to] = hash(bytes)
}
const entries = [
  ['07-jungfrau-hybrid-underleaf', '풀잎 사이로', '스위스'],
  ['07-jungfrau-hybrid-0', '아이거의 아침', '스위스'],
  ['07-jungfrau-trace-cushion', '잎과 꽃을 끈 이끼 둔덕', '스위스'],
  ['07-jungfrau-hybrid-cushion', '같은 자리의 풀과 꽃', '스위스'],
  ['07-jungfrau-hybrid-pass', '목초지 너머', '스위스'],
  ['07-jungfrau-hybrid-ridge', '산등성이', '스위스'],
  ['08-romsdalen-hybrid-0', '라우마강의 굽이', '노르웨이'],
  ['08-romsdalen-hybrid-516', '여울', '노르웨이'],
  ['08-romsdalen-hybrid-stones', '돌 사이', '노르웨이'],
  ['08-romsdalen-hybrid-wall', '계곡의 벽', '노르웨이'],
  ['rainline-hybrid-0', '비구름 아래', '습윤 초지'],
  ['05-landmannalaugar-hybrid-0', '잔설이 남은 고원', '아이슬란드'],
]
async function preview(file, name, time) {
  const data = execFileSync(
    'ffmpeg',
    [
      '-v',
      'error',
      '-fflags',
      '+noparse+nofillin',
      '-i',
      file,
      ...(time === undefined ? [] : ['-ss', String(time)]),
      '-an',
      '-frames:v',
      '1',
      '-vf',
      'scale=1920:800:flags=lanczos',
      '-pix_fmt',
      'yuvj444p',
      '-q:v',
      '2',
      '-threads',
      '1',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      '-',
    ],
    { maxBuffer: 6 * 1024 * 1024 },
  )
  assert.ok(data.length > 24000)
  const to = 'previews/' + name + '.jpg'
  await emit(to, data)
  return to
}
const gallery = []
for (const [key, label, region] of entries) {
  const original = key + '.png'
  const src = 'frames/' + original
  await keep(join(photos, original), src, shots[original].sha256)
  const header = await readFile(target(src))
  assert.deepEqual([header.readUInt32BE(16), header.readUInt32BE(20)], [3840, 1600])
  const poster = await preview(target(src), key)
  gallery.push({ label, region, src, poster })
}
const films = []
for (const [file, label, kind, subtitle, cover] of [
  [
    'Underleaf.mp4',
    '풀잎 아래',
    '근접 비교',
    '처음에는 낮은 이끼층만 보입니다. 오른쪽에서 긴 풀잎과 꽃이 들어옵니다. 돌 옆 이끼의 그림자를 따라가 보세요.',
    0,
  ],
  [
    'Ascent.mp4',
    '지면에서 510m까지',
    '거리 비교',
    '왼쪽은 기존 잔디 인스턴스, 오른쪽은 이끼층과 잎입니다. 같은 풀밭 위로 22초 동안 올라간 뒤 아이거를 바라봅니다.',
    4,
  ],
  [
    'Alpine.mp4',
    '아이거와 라우마강',
    '경관 영상',
    '스위스의 초원에서 시작해 30초에 노르웨이의 협곡으로 건너갑니다. 바람과 물소리는 카메라 위치에 따라 바뀝니다.',
    6,
  ],
  [
    '07-jungfrau.webm',
    '설산을 바라보며',
    '스위스 보행',
    '스위스의 초원에서 시선을 좌우로 돌리며 걷습니다. 키보드와 마우스 입력을 자동화해 Player 화면과 바람 소리를 한 번에 녹화했습니다.',
    null,
  ],
  [
    '08-romsdalen.webm',
    '강을 따라서',
    '노르웨이 보행',
    '라우마강에 다가가며 움직이다가 멈춰 섭니다. Player에서 움직이는 동안 들리는 물소리와 바람을 화면과 함께 녹화했습니다.',
    null,
  ],
]) {
  const walk = file.endsWith('.webm')
  const id = file.split('.')[0]
  const record = walk ? playback[id] : tracks.find((t) => t.file === file)
  if (walk) {
    assert.equal(replay.recordings[id].sha256, record.sha256)
    assert.equal(replay.recordings[id].data.corrupted, 0)
    assert.equal(record.audio.codec_name, 'opus')
  } else {
    assert.equal(record.videoBefore, record.videoAfter)
    if (id === 'Ascent') assert.equal(record.input, survey.streams.compare.sha256)
  }
  const src = 'films/' + file
  await keep(join(walk ? live : cinema, file), src, record.sha256)
  const poster = walk ? await preview(target(src), id, 8) : gallery[cover].poster
  films.push({ src, label, kind, subtitle, poster, seconds: Math.round(record.duration), walk })
}

await keep(join(lab, 'compare.ko.html'), 'compare.html', viewer.hash)
await keep(join(cinema, 'NOTICE.txt'), 'films/NOTICE.txt')
for (const [folder, name, file = name] of [
  [cinema, 'mix.json'],
  [live, 'results.json', 'walk.json'],
  [live, 'replay.json'],
  [photos, 'stills.json'],
  [lab, 'results.json', 'benchmark.json'],
  [lab, 'viewer-test.json'],
  [join(base, 'alpine-ascent'), 'motion.json', 'lift.json'],
  [join(base, 'alpine-ascent'), 'audit.json', 'ascent.json'],
  [join(base, 'alpine-detail'), 'motion.json'],
])
  await keep(join(folder, name), 'records/' + file)
for (const [from, to] of [
  ['examples/studio/assets/alpine/NOTICE.txt', 'surface'],
  ['examples/studio/worlds/relief/NOTICE.txt', 'relief'],
])
  await keep(from, 'records/' + to + '.txt')
assert.equal(survey.versions.hybrid.frames.length, survey.count)
const audit = await json(base, 'alpine-ascent', 'audit.json')
assert.equal(audit.sha256, survey.document)
const marks = audit.modes.hybrid.cuts.map(({ distance, i, name }) => {
  const frame = survey.versions.hybrid.frames.findIndex((f) => f.clearance >= distance)
  assert.equal(i, frame)
  return { frame, name, distance }
})
marks.push({ frame: audit.last, name: 'vista', distance: audit.modes.hybrid.stop.clearance })
const data = {
  marks,
  films,
  gallery,
  flight: survey.versions.hybrid.frames.map((row) => row.clearance),
  fps: survey.fps,
  cpu: report.system.cpu,
  settings: report.settings,
  pages: viewer.pages,
  worlds: ['07-jungfrau', '08-romsdalen'].map((id) => {
    const world = report.worlds[id]
    return {
      fps: world.playback.fps,
      p95: world.playback.interval.p95,
      shell: world.layers.shell.interval.p50,
      trace: world.layers.trace.interval.p50,
      hybrid: world.layers.hybrid.interval.p50,
      instanced: world.layers.instanced.interval.p50,
      frames: playback[id].frames,
      dropped: replay.recordings[id].data.dropped,
    }
  }),
}
const html = await readFile(new URL('./alpine-screening.html', import.meta.url), 'utf8')
assert.ok(html.includes('__EVERLIGHT_ALPINE__'))
await emit(
  'index.html',
  html.replace('__EVERLIGHT_ALPINE__', () => JSON.stringify(data).replaceAll('<', '\\u003c')),
)
await writeFile(
  target('SHA256SUMS'),
  Object.entries(assets)
    .sort()
    .map(([path, sum]) => sum + '  ' + path + '\n')
    .join(''),
)
console.log(root, films.length, gallery.length, Object.keys(assets).length, assets['index.html'])
