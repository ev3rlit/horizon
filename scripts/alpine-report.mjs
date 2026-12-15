import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { auditReport, hash } from './alpine-audit.mjs'
import { heights, sites } from '../tests/alpine-cases.mjs'

const root = process.env.OUT ?? 'artifacts/alpine'
const { report, evidence, checks } = await auditReport(root)
console.log('verified original frames and timing samples', checks)
const [ch, no] = sites
const world = evidence.worlds
const labels = {
  instanced: '기존 인스턴스 초지',
  mineral: '피복 0 · 바탕',
  surface: '표면 피복',
  body: '융기한 지표',
  shell: '9겹 셸',
  trace: '이끼층만',
  hybrid: '최종 조합',
  cards: '중원경 카드',
  coarse: '미세 격자 끔',
  straight: '잎 세분화 끔',
  unculled: '식생 컬링 끔',
  perVertex: '정점마다 생육 계산',
  periodic: '반복 완화 끔',
  unshadowed: '근접 그림자 끔',
  fullSky: '반사 하늘 고해상도',
  noReflection: '식생 반사 끔',
  singleTile: '반복 타일',
  scatterTiles: '삼각 분할 혼합',
  before: '이전 대표 컷',
  after: '다시 촬영한 컷',
  reference: '현장 사진',
  render: '런타임',
}
const pictures = {}
const catalog = {}
const canWebP = (() => {
  try {
    execFileSync('cwebp', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()
const preview = async (id, file, keepJpeg = false) => {
  if (pictures[id]) return id
  const options = { maxBuffer: 48 * 1024 * 1024 }
  const type = canWebP && !keepJpeg ? 'webp' : 'jpeg'
  const bytes = keepJpeg
    ? await readFile(file)
    : canWebP
      ? execFileSync('cwebp', ['-quiet', '-q', '94', '-m', '3', '-sharp_yuv', file, '-o', '-'], options)
      : execFileSync(
          'ffmpeg',
          [
            '-loglevel',
            'error',
            '-i',
            file,
            '-frames:v',
            '1',
            '-q:v',
            '2',
            '-pix_fmt',
            'yuvj444p',
            '-f',
            'image2pipe',
            '-vcodec',
            'mjpeg',
            '-',
          ],
          options,
        )
  const digest = hash(bytes)
  catalog[id] = { file, sha256: digest }
  pictures[id] = 'data:image/' + type + ';base64,' + bytes.toString('base64')
  return id
}
const png = async (id, name) => {
  assert.ok(world[id].shots[name], id + '/' + name)
  const key = id + '-' + name
  return preview(key, join(root, key + '.png'))
}
const pages = []
async function layer(id, k, title, initial, body, modes) {
  const frames = {}
  for (const m of modes) {
    const shot = m + '-' + k
    if (!world[id].shots[shot]) continue
    frames[m] = await png(id, shot)
  }
  const keys = Object.keys(frames)
  const pose = world[id].shots['hybrid-' + k]
  for (const m of keys) {
    const view = world[id].shots[m + '-' + k]
    assert.deepEqual(view.pose, pose.pose)
    assert.equal(view.seconds, pose.seconds)
  }
  assert.ok(frames[initial] && frames.hybrid, title)
  const stats = {}
  for (const a of keys)
    for (const b of keys) {
      const p = world[id].pairs[a + '-' + k + '__' + b + '-' + k]
      if (p) stats[a + '-' + b] = { mean: p.mean, p99: p.p99, max: p.max }
    }
  pages.push({
    group: typeof k === 'string' && /^h\d/.test(k) ? 'height' : id,
    id,
    k,
    title,
    initial,
    end: 'hybrid',
    body,
    frames,
    stats,
    clearance: pose.clearance,
  })
}
const common = ['instanced', 'mineral', 'surface', 'body', 'shell', 'trace', 'hybrid']
await layer(
  ch,
  'field',
  '설산 아래 초지',
  'instanced',
  '설산 아래에서 바위 사이의 빈자리와 풀 끝이 겹치는 모양을 살펴보세요.',
  [...common, 'cards', 'periodic', 'unculled', 'perVertex'],
)
await layer(
  ch,
  'cushion',
  '이끼 둔덕',
  'surface',
  '풀잎을 끄고 지표를 한 단계씩 쌓을 수 있습니다. 이끼층만 선택하면 긴 잎과 꽃이 모두 사라집니다.',
  [...common, 'periodic', 'coarse', 'straight', 'unshadowed'],
)
await layer(
  ch,
  'underleaf',
  '잎 아래',
  'trace',
  '지면에서 약 29cm 위입니다. 잎의 굴곡과 바람에 휘는 줄기, 이끼 사이의 접점을 확대해 보세요.',
  [...common, 'coarse', 'straight', 'unshadowed'],
)
await layer(
  ch,
  'heath',
  '들판 안쪽',
  'instanced',
  '윤곽을 가리는 긴 풀과 낮게 깔린 식생을 구분해 보세요. 줄기만 꺼도 둔덕은 남습니다.',
  [...common, 'cards'],
)
await layer(
  ch,
  'pass',
  '구름 위 고개',
  'instanced',
  '능선의 가장자리와 바위틈에 유의하세요. 경사와 돌 노출에 따라 피복과 색이 함께 변합니다.',
  [...common, 'periodic'],
)
for (const [key, title, initial, desc] of [
  [
    'riverside',
    '강가에서',
    'instanced',
    '유로에 접근하면 식생의 높이와 양이 줄고 젖은 흙이 드러납니다.',
  ],
  ['stones', '물가의 바위', 'trace', '낮은 이끼와 풀포기가 돌의 밑면을 감싸는 모양을 비교하세요.'],
  ['reach', '굽은 물길', 'surface', '화면 오른쪽 강둑의 노출된 퇴적층을 보세요.'],
  ['trail', '계곡 길', 'cards', '중거리에서 휜 잎이 만드는 윤곽과 교차 카드의 차이를 보세요.'],
  [516, '수면 가까이', 'noReflection', '반사 패스에서 풀만 껐을 때 물가에 생기는 작은 차이입니다.'],
  ['pass', '계곡 전경', 'instanced', '물의 굽이와 두 계곡 벽이 만나는 곳까지 시선을 옮겨 보세요.'],
])
  await layer(no, key, title, initial, desc, [
    ...common,
    'cards',
    'fullSky',
    'noReflection',
    'unculled',
    'perVertex',
  ])
for (const h of heights)
  await layer(
    ch,
    'h' + h,
    h + ' m',
    'trace',
    '같은 땅의 같은 좌표를 수직으로 내려다봅니다. 고도는 지표면 기준입니다. 실제 잎이 사라진 뒤 두 사진이 얼마나 가까워지는지 보세요.',
    ['instanced', 'trace', 'hybrid'],
  )
const [singleTile, scatterTiles] = await Promise.all(
  ['singleTile', 'scatterTiles'].map((k) => png(ch, k)),
)
pages.push({
  group: 'lab',
  id: ch,
  k: 'tiling',
  title: '반복 무늬',
  initial: 'singleTile',
  end: 'scatterTiles',
  frames: { singleTile, scatterTiles },
  body: '지형을 평평하게 한 가로 324m 시험 구역입니다. 같은 무늬가 8.1m와 29m 주기로 되풀이되는지 검사합니다.',
})
for (const [id, label, name] of [
  ['rainline', '비구름 아래 이끼밭', 'rainline'],
  ['05-landmannalaugar', '설산의 능선', 'landmannalaugar'],
]) {
  const before = await preview('old-' + id, 'docs/stills/ta-' + name + '-before.jpg', true)
  const after = await png(id, 'hybrid-0')
  pages.push({
    group: 'archive',
    id,
    k: name,
    side: true,
    title: label,
    initial: 'before',
    end: 'after',
    frames: { before, after },
    body: '이전 대표 사진과 새 월드의 첫 장면을 함께 놓았습니다. 구도와 지형, 빛이 함께 달라져 성능이나 픽셀 차이를 비교하는 용도로 쓰지 않습니다.',
  })
}
const sources = JSON.parse(await readFile('docs/references/alpine/photos.json'))
for (const [stem, id, cut, title, body] of [
  [
    'scheidegg',
    ch,
    'field',
    '클라이네 샤이데크',
    '실사에서는 풀밭의 따뜻한 마른 부분과 젖은 곳이 나뉩니다. 연출한 초지에는 길과 시설을 생략했습니다.',
  ],
  [
    'rauma',
    no,
    'reach',
    '라우마강',
    '사진 속 관목과 나무를 생략하고 강둑의 높이와 유로, 계곡의 빛을 다시 설계했습니다.',
  ],
  [
    'eiger',
    ch,
    'pass',
    '아이거 북벽',
    '암벽의 층과 눈이 모이는 틈을 비교하세요. 위치와 시각, 초점 거리가 다릅니다.',
  ],
]) {
  const photo = sources.find((p) => p.path.endsWith('/' + stem + '.jpg'))
  const reference = await preview('photo-' + stem, photo.path, true)
  assert.equal(catalog[reference].sha256, photo.sha256)
  const render = await png(id, 'hybrid-' + cut)
  pages.push({
    group: 'photos',
    id,
    k: stem,
    side: true,
    title,
    initial: 'reference',
    end: 'render',
    frames: { reference, render },
    body,
    photo,
  })
}
const payload = {
  report,
  evidence: { cuts: world[ch].cuts, pattern: world[ch].pattern },
  checks,
  labels,
  pages,
  pictures,
  codec: canWebP ? 'WebP' : 'JPEG',
}
const template = await readFile(new URL('./alpine.html', import.meta.url), 'utf8')
const marker = /<script id="payload" type="application\/json">\s*null\s*<\/script>/
assert.ok(marker.test(template))
const html = template.replace(marker, (m) =>
  m.replace('null', () => JSON.stringify(payload).replaceAll('<', '\\u003c')),
)
await writeFile(join(root, 'compare.ko.html'), html)
const verification = {
  ...checks,
  bytes: Buffer.byteLength(html),
  sha256: hash(html),
  samplesSha256: report.samplesSha256,
  pages: pages.length,
  catalog,
}
await writeFile(join(root, 'verification.json'), JSON.stringify(verification, null, 2) + '\n')
console.log(
  'saved',
  pages.length,
  'views,',
  Object.keys(catalog).length,
  'images,',
  verification.bytes,
  'bytes',
)
