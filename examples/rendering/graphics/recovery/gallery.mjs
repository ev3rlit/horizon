// Export exact screen bytes. A clean checkout verifies PNGs without the GPU or ignored captures.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { PNG } from 'pngjs'
import { readFrame } from '../verify/rgb.mjs'
import { sha } from '../verify/records.mjs'
import { readTurns } from './turn-check.mjs'
import { effects } from './exposures.mjs'
import { rgb, plane, unpack, within } from './pixels.mjs'

const base = 'docs/features/graphics/v1/measurements/recovery/'
const dir = base + 'frames/'
const save = process.argv.includes('--export')
const local = save || process.argv.includes('--local')
if (save) mkdirSync(dir, { recursive: true })
const open = (id) => JSON.parse(gunzipSync(readFileSync(base + id + '.json.gz')))
const files = new Set()
const groups = []

function keep(name, bytes) {
  const f = dir + name
  if (save && !existsSync(f)) writeFileSync(f, bytes, { flag: 'wx' })
  if (save && name === 'data.js' && !readFileSync(f).equals(bytes)) {
    const prefix = 'const groups = '
    const old = readFileSync(f, 'utf8')
    assert(old.startsWith(prefix))
    // Only append comparisons. An edit of an earlier measurement must be explicit.
    const prior = JSON.parse(old.slice(prefix.length))
    assert.deepEqual(prior, groups.slice(0, prior.length))
    writeFileSync(f, bytes)
  }
  assert.deepEqual(readFileSync(f), bytes, name)
  files.add(name)
}

function check(label, width, height, pixels, digest = sha(pixels)) {
  const file = digest + '.png'
  if (pixels) {
    assert.equal(pixels.length, width * height * 3)
    assert.equal(sha(pixels), digest)
    if (save && !existsSync(dir + file)) {
      const data = new PNG({ width, height })
      for (let i = 0, j = 0; i < pixels.length;) {
        for (let channel = 0; channel < 3; channel++) data.data[j++] = pixels[i++]
        data.data[j++] = 255
      }
      writeFileSync(dir + file, PNG.sync.write(data, { colorType: 2 }), { flag: 'wx' })
    }
  }
  const decoded = PNG.sync.read(readFileSync(dir + file))
  assert.deepEqual([decoded.width, decoded.height], [width, height])
  assert.equal(sha(rgb(decoded.data, width, height)), digest, file)
  files.add(file)
  return { label, file }
}

function displayed(s, width, height) {
  const values = plane(s['display.color'], width, height, 4)
  const pixels = Buffer.alloc(width * height * 3)
  for (let i = 0, j = 0; i < values.length; i++) {
    const code = Math.round(values[i] * 255)
    assert(code >= 0 && code <= 255)
    within(values[i], code / 255, 1e-6, 'display attachment')
    if (i % 4 === 3) assert.equal(code, 255)
    else pixels[j++] = code
  }
  return pixels
}

function moving(api) {
  const raw = open('motion-' + api)
  const final = open('trailing-' + api)
  for (const [seq, mode, x] of [
    [199, 'taa', 213],
    [200, 'up', 215],
    [227, 'taa', 246],
    [240, 'up', 270],
  ]) {
    const title = mode === 'taa' ? 'TAA' : '⅔ 시간축'
    const edges = seq < 220 ? '새 가림' : '가림 해제'
    const take = (label, source) => {
      const row = source.data.rows[seq]
      assert.equal(row.seq, seq)
      return check(label, 320, 180, rgb(unpack(row.capture).rgb, 320, 180))
    }
    groups.push({
      api,
      title: title + ' · ' + edges + ' · ' + seq,
      initial: [1, seq < 220 ? 2 : 3],
      note:
        seq < 220
          ? '등속 이동의 첫 보정이 새로 가려진 전경에 밝은 벽을 남겼습니다. 방향 검사 결과도 선택할 수 있습니다.'
          : '등속 이동의 방향 검사 후에도 참조보다 어두운 위치가 남았습니다.',
      x,
      y: 54,
      views: [
        take('참조', raw.reference),
        take('기존', raw[mode]),
        take('첫 보정', raw[mode + 'Fresh']),
        take('방향 검사', final[mode + 'Fresh']),
        ...(mode === 'taa' ? [take('셔터 180°', final.shutter)] : []),
      ],
    })
  }
}
function probes(api) {
  const survey = open('survey-' + api)
  const projected = open('projected-' + api)
  const air = open('air-' + api)
  const view = (label, src, seq, w = 320, h = 180) => {
    const row = src.data.rows[seq]
    assert.equal(row.seq, seq)
    return check(label, w, h, displayed(unpack(row.captures), w, h))
  }
  groups.push(
    {
      api,
      title: '급경사와 자갈',
      note: '자갈을 뺀 화면과 넣은 화면입니다. 2.8 km 이동과 격자 이동 후 출발점으로 복귀한 원본도 선택할 수 있습니다.',
      initial: [0, 1],
      x: 160,
      y: 90,
      views: [
        view('바닥', survey.plain, 0),
        view('자갈', survey.stones, 0),
        view('2.8 km', survey.stones, 1),
        view('격자 이동', survey.stones, 2),
        view('복귀', survey.stones, 4),
      ],
    },
    {
      api,
      title: '교차와 수광',
      note: '근평면을 가로지르는 구와 메시입니다. 정순·역순 제출과 광량을 ¼로 줄인 결과를 대조합니다.',
      initial: [0, 2],
      x: 128,
      y: 76,
      views: [
        view('정순', survey.mixed, 0),
        view('역순', survey.reverse, 0),
        view('조도 ¼', survey.dim, 0),
      ],
    },
    {
      api,
      title: '투영한 거칠기',
      note:
        api === 'webgpu'
          ? '기존 역순에서 거칠기 9곳과 선형 색 5곳이 달라졌습니다. 보정 후 7개 출력이 정순과 일치했습니다. 표시 화면에서 이 차이가 보이지 않을 수 있습니다.'
          : 'WebGL 2에서는 보정 전후 모두 제출 순서를 바꿔도 7개 출력이 같았습니다.',
      initial: [1, 3],
      x: 8,
      y: 131,
      views: [
        view('기존 정순', survey.mixed, 0),
        view('기존 역순', survey.reverse, 0),
        view('투영 정순', projected.mixed, 0),
        view('투영 역순', projected.reverse, 0),
      ],
    },
    {
      api,
      title: '공중 원근',
      initial: [2, 3],
      note: '구름 그림자를 읽는 32층 공중 원근의 기존 적분과 중간 합 재사용입니다. 이 장면에서는 표시 바이트가 같습니다.',
      x: 80,
      y: 45,
      views: [
        view('기존 · 0', air.airFull, 0, 160, 90),
        view('중간 합 · 0', air.airPrefix, 0, 160, 90),
        view('기존 · 40', air.airFull, 40, 160, 90),
        view('중간 합 · 40', air.airPrefix, 40, 160, 90),
      ],
    },
  )
}

function turning(api, rows) {
  for (const [seq, mode, x, y] of [
    [150, 'taa', 199, 164],
    [180, 'up', 32, 131],
  ]) {
    const view = (label, key) => {
      const r = rows[key].data.rows[seq]
      assert.equal(r.seq, seq)
      return check(label, 320, 180, displayed(unpack(r.captures), 320, 180))
    }
    groups.push({
      api,
      x,
      y,
      title: '방향 전환 · ' + (mode === 'taa' ? 'TAA' : '⅔ 시간축') + ' · ' + seq,
      note: '네 상자가 방향을 바꾼 직후입니다. 선택한 점에서 배경이 다시 드러날 때 밝기를 참조와 대조합니다.',
      initial: [1, 2],
      views: [view('참조', 'reference'), view('기존', mode), view('깊이 검사', mode + 'Fresh')],
    })
  }
}

async function road(height, mode, title, hit) {
  const { seq, x, y, age, a, b } = hit
  const width = (height * 16) / 9
  const api = 'webgl2'
  const views = []
  for (const [label, kind, version] of [
    ['참조', 'native', 'baseline'],
    ['기존', mode, 'baseline'],
    ['깊이 검사', mode, 'covered'],
  ]) {
    const record = open([api, height, kind, version].join('-')).capture
    const p = record.data.pixels[seq - 60]
    assert.equal(p.seq, seq)
    const file = [
      'artifacts/graphics-v1-04/staged',
      version,
      api,
      height,
      kind,
      'capture.json.frames',
      seq + '.gz',
    ].join('/')
    const pixels = local ? await readFrame(file, width * height * 3, p.digest) : null
    views.push(check(label, width, height, pixels, p.digest))
  }
  groups.push({
    api,
    title: height + 'p · ' + (mode === 'temporal' ? '⅔ 시간축' : 'TAA') + ' · ' + title + ' · ' + seq,
    initial: [1, 2],
    note:
      '가림 해제' +
      (age ? ' ' + age + '장 뒤' : ' 순간') +
      '에 관측한 지점입니다. 초기 좌표에서 참조 대비 선형 휘도 절대오차는 ' +
      a.toFixed(3) +
      ' → ' +
      b.toFixed(3) +
      ' cd/m²입니다.',
    x,
    y,
    views,
  })
}

for (const height of [720, 1080])
  for (const mode of ['temporal', 'taa']) {
    const pair = effects(height, mode)
    await road(height, mode, '개선 최대', pair.best)
    await road(height, mode, '악화 최대', pair.worst)
  }
// Keep the visible regression in the same source frame as the largest
// improvement. At this second point neither resolve corrects the bright trace.
const approach = groups.find((s) => s.title === '720p · ⅔ 시간축 · 개선 최대 · 239')
assert(approach)
groups.push({
  api: 'webgl2',
  x: 607,
  y: 505,
  title: '720p · 구 아래 밝은 줄 · 239',
  note: '해제 지점이 개선된 239번째 화면에서도 구 아래 바닥에는 밝은 줄이 남습니다. 초기 좌표의 빨강 값은 참조 78, 기존과 깊이 검사는 모두 112입니다.',
  initial: [0, 2],
  views: approach.views.map((v) => ({ ...v })),
})
const turns = readTurns()
for (const api of ['webgpu', 'webgl2']) {
  turning(api, turns[api])
  moving(api)
  probes(api)
}
async function wet(api) {
  const base = open('approach-' + api).records
  const treatment = open('limited-' + api).records
  for (const [seq, x, y, title, note] of [
    [
      96,
      198,
      178,
      '전진 · 화면 최대 개선',
      '이동 중 표시 색이 참조에 가장 가까워진 위치입니다. 빨강이 117에서 참조와 같은 31이 됩니다.',
    ],
    [
      99,
      179,
      133,
      '전진 · 누적 휘도 초과',
      '누적 휘도와 현재 3×3 최대의 차가 가장 큰 점입니다. 보정 후 1,074.78 cd/m²이며 참조는 1,095.06 cd/m²입니다.',
    ],
    [
      120,
      161,
      131,
      '후진 · 남은 오차',
      '후진을 시작하며 생긴 어두운 오차입니다. 밝은 이력만 제한하기 때문에 기존 화면과 같습니다. 참조와 비교해 보세요.',
    ],
  ]) {
    const views = []
    for (const [label, version, source] of [
      ['참조', 'approach', base.full],
      ['⅔ 공간', 'approach', base.coarse],
      ['⅔ 시간축', 'approach', base.reprojected],
      ['밝은 이력 제한', 'limited', treatment.reprojected],
    ]) {
      const row = source.data.rows[seq]
      assert.equal(row.seq, seq)
      const file = [
        'artifacts/graphics-v1-04',
        source.driver,
        'validation',
        api,
        version,
        source.data.mode + '.json.frames',
        seq + '.gz',
      ].join('/')
      const pixels = local ? await readFrame(file, 320 * 180 * 3, row.digest) : null
      views.push(check(label, 320, 180, pixels, row.digest))
    }
    if (seq === 120) assert.equal(views[2].file, views[3].file)
    groups.push({
      api,
      title: '젖은 바닥 · ' + title + ' · ' + seq,
      initial: seq === 120 ? [0, 3] : [2, 3],
      note,
      x,
      y,
      views,
    })
  }
}
for (const api of ['webgpu', 'webgl2']) await wet(api)
const rides = { webgpu: open('combined-webgpu'), webgl2: open('combined-webgl2') }
const labels = { webgpu: 'WebGPU', webgl2: 'WebGL 2' }
function shot(api, shift, seq) {
  const row = rides[api][shift].data.rows[seq]
  assert.equal(row.seq, seq)
  const label = labels[api] + ' · ' + seq + ' · ' + row.inner.join('×')
  return check(label, 320, 180, Buffer.from(row.capture.rgb, 'base64'), row.digest)
}
for (const api of ['webgpu', 'webgl2']) {
  for (const [shift, seq, title, note] of [
    [
      'down',
      18,
      '카메라 컷',
      '카메라가 6 m 앞쪽으로 이동합니다. 18번에서 이력과 셔터가 초기화되고 19번부터 다시 움직입니다.',
    ],
    [
      'down',
      24,
      '배율 하향과 날씨',
      '풍향과 운량을 바꾸며 내부 크기가 줄어듭니다. 이전 색과 표면 이력은 유지됩니다.',
    ],
    [
      'up',
      90,
      '원본 해상도 복귀',
      '내부 크기가 214×120에서 320×180으로 돌아옵니다. 같은 경로의 연속된 세 프레임입니다.',
    ],
  ])
    groups.push({
      api,
      title: '통합 · ' + title,
      note,
      x: 160,
      y: 114,
      initial: [0, 1],
      views: [seq - 1, seq, seq + 1].map((n) => shot(api, shift, n)),
    })
  const other = api === 'webgpu' ? 'webgl2' : 'webgpu'
  groups.push({
    api,
    title: '통합 · 두 API의 최대 차이 · 32',
    x: 167,
    y: 113,
    initial: [0, 1],
    note: '같은 시각과 배율에서 두 API를 대조했습니다. 빨강은 WebGPU 146, WebGL 2 141입니다. 이 지점의 5단계가 144쌍에서 가장 큰 채널 차이입니다.',
    views: [shot(api, 'up', 32), shot(other, 'up', 32)],
  })
}

for (const api of ['webgpu', 'webgl2']) {
  const run = (name) => open(name + '-' + api).data.rows
  const original = run('sky'),
    rejected = run('skyGeometry'),
    limited = run('skyLimited')
  const sample = (label, rows, i = 30) => {
    const r = rows[i]
    assert.equal(r.seq, i)
    assert.equal(sha(Buffer.from(r.rgb, 'base64')), r.digest)
    return check(label + ' · ' + i, 320, 180, rgb(r.rgb, 320, 180))
  }
  groups.push(
    {
      api,
      title: '하늘 · 배율 상승 · 30',
      note: '고정 카메라에서 내부 크기를 160×90에서 189×106으로 바꾼 순간입니다. 이곳의 표시 밝기는 115에서 161.25가 됩니다. 1차 보정은 전체 화면의 색 변화가 커서 채택하지 않았습니다.',
      initial: [0, 2],
      x: 146,
      y: 4,
      views: [sample('원본', original), sample('1차 보정', rejected), sample('고립값 제한', limited)],
    },
    {
      api,
      title: '하늘 · 남은 점 · 30',
      note: '보정 후에도 이 위치의 밝기와 상하좌우 이웃 범위의 차이는 6.75단계입니다. 앞뒤 프레임에서 같은 위치를 확인할 수 있습니다.',
      initial: [0, 2],
      x: 208,
      y: 25,
      views: [sample('원본', original), ...[29, 30, 31].map((i) => sample('고립값 제한', limited, i))],
    },
  )
}
for (const group of groups) {
  const { x, y, initial, views } = group
  assert(initial.every((i) => views[i]))
  let size = null
  for (const view of views) {
    const { width, height, data } = PNG.sync.read(readFileSync(dir + view.file))
    size ??= [width, height]
    assert.deepEqual([width, height], size)
    assert(x >= 0 && y >= 0 && x < width && y < height)
    const k = (x + y * width) * 4
    view.rgb = [...data.subarray(k, k + 3)]
  }
}
assert.deepEqual(
  groups.find((g) => g.title.includes('밝은 줄')).views.map((v) => v.rgb[0]),
  [78, 112, 112],
)
for (const group of groups.filter((g) => g.title.includes('화면 최대 개선'))) {
  const [ref, , before, after] = group.views
  assert.deepEqual([ref.rgb[0], before.rgb[0], after.rgb[0]], [31, 117, 31])
}
for (const g of groups.filter((v) => v.title === '하늘 · 배율 상승 · 30')) {
  assert.deepEqual(
    g.views.map((v) => v.rgb),
    [
      [102, 114, 130],
      [166, 164, 163],
      [163, 161, 160],
    ],
  )
}
keep('data.js', Buffer.from('const groups = ' + JSON.stringify(groups, null, 2) + '\n'))
assert.deepEqual(readdirSync(dir).sort(), [...files].sort())
console.log(groups.length, 'comparisons,', files.size - 1, 'unique RGB captures')
