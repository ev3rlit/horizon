'use strict'
const el = (id) => document.getElementById(id)
const { version, regions, stops, notices, size, device, captureCount } = JSON.parse(
  el('data').textContent,
)
el('data').remove()
const text = (id, value) => (el(id).textContent = value)
const pressed = (id, value) => el(id).setAttribute('aria-pressed', String(value))
const bind = (id, fn) => el(id).addEventListener('click', fn)
const pad = (n) => String(n).padStart(2, '0')
const number = (n) => n.toLocaleString('ko-KR')
const degrees = (rad) => ((rad * 180) / Math.PI + 360) % 360
const radians = (deg) => (deg * Math.PI) / 180
const book = [
  {
    tag: 'ISLE OF SKYE　/　SCOTLAND',
    heading: '초원 너머 현무암 능선',
    notes: [
      '풀이 시작되는 위치와 먼 절벽을 번갈아 보세요. 어두운 앞 사면이 햇빛을 받은 넓은 안부를 감싸도록 잡았습니다.',
      '어느 쪽으로 길이 이어질지 먼저 눈으로 짚어 보세요. 가장 가까운 능선이 골짜기 일부를 가려 다음 고개의 크기를 짐작하게 합니다.',
      '작고 밝은 목화풀을 어두운 바위 앞에 모았습니다. 큰 덩어리 사이에 손바닥 크기의 기준이 생기면 뒤쪽 거리도 더 길게 읽힙니다.',
      '카메라를 옆으로 돌려 풀의 뿌리와 바위가 맞닿는 부분을 봅니다. 바람에 흔들릴 때도 뿌리는 같은 지면에 남습니다.',
      '빛이 비탈을 가로지르는 자리에서 멈췄습니다. 언덕 바깥선과 벽의 윗선이 잠시 만나지 않도록 위치를 골랐습니다.',
      '그늘진 첫 굴곡을 지나자 길 너머로 여러 겹의 비탈이 나타납니다. 뒤쪽으로 갈수록 대비를 줄여 거리를 표현했습니다.',
      '발밑의 잎과 황록색으로 이어지는 중거리를 함께 보세요. 멀어지면 개별 잎의 움직임보다 초지의 큰 명암이 더 오래 남습니다.',
      '절벽을 비스듬히 따라가며 볼 때 가까운 골과 먼 골의 간격이 다르게 보입니다. 단단한 바위의 하단에 얕은 퇴적층을 넣었습니다.',
      '산이 끝나는 윤곽과 안쪽에서 끊기는 능선을 분리해 보세요. 젖은 골짜기는 빛을 받는 암릉보다 채도와 명도가 낮습니다.',
      '멀리 비구름 아래 보이는 푸른 면이 시선의 종점입니다. 그 앞에 있는 부드러운 언덕에는 더 따뜻한 빛이 걸립니다.',
      '낮은 고개 뒤의 가파른 봉우리가 단번에 드러나는 지점을 골랐습니다. 짧은 바위 틈과 세로로 긴 골의 크기를 비교해 보세요.',
      '골짜기가 열린 쪽으로 고개를 돌렸습니다. 가장 먼 능선에서 하늘과 산의 색이 가까워집니다.',
      '높은 곳에서 짙은 골의 흐름과 볕이 드는 평탄면을 따라가 보세요. 작은 돌은 이 거리에서 거의 사라집니다.',
      '긴 절벽이 멀수록 낮고 부드럽게 보입니다. 가까운 구릉과 멀리 있는 절벽의 명암 경계가 겹치지 않는 시점입니다.',
      '초지의 색이 변화하는 폭을 관찰하세요. 구름 사이로 넓게 퍼지는 빛이 능선 일부에만 닿습니다.',
      '능선이 서로 포개질 때 색이 얼마나 옅어지는지 봅니다. 낮은 곳에 남은 안개가 골짜기의 깊이를 드러냅니다.',
      '길을 위에서 되짚어 보세요. 가까이에서는 커 보이는 돌과 둔덕이 산의 전체 크기와 어떻게 이어지는지 살펴볼 수 있습니다.',
    ],
    walk: '길은 사면을 비스듬히 가로지른 뒤 어두운 고개를 돕니다. 같은 자리에서 돌아보며 초지와 암벽이 서로를 가리는 순서를 비교하세요.',
  },
  {
    tag: 'WADI RUM　/　JORDAN',
    heading: '붉은 사암과 모래의 길',
    notes: [
      '바위의 어두운 면을 지나 가장자리만 빛나는 암벽을 따라가 보세요. 먼 봉우리가 보이는 왼쪽은 비워 두었습니다.',
      '길을 오를 때 앞의 모래턱이 낮은 산기슭을 잠시 가립니다. 바람을 타는 잔물결은 큰 사구와 같은 축을 따릅니다.',
      '낮은 그림자와 낙석 사이의 틈을 봅니다. 모래가 깊이 쌓이는 경계에는 드문드문 마른 풀을 두었습니다.',
      '낮은 빛이 잔물결의 짧은 비탈을 가릅니다. 먼 쪽에서 잔물결이 너무 촘촘해지면 명암을 줄여 떨림을 억제합니다.',
      '밝은 사면이 오른쪽으로 기울며 긴 벽을 만나는 지점입니다. 비탈 중간에도 일부 어두운 돌이 드러납니다.',
      '너덜이 드문드문 끊기는 곳을 골랐습니다. 모래와 암석 사이에서 기울기와 표면의 거칠기가 함께 바뀝니다.',
      '모래턱 뒤가 처음으로 보이는 곳입니다. 앞쪽의 부드러운 곡선과 먼 사암의 날카로운 능선을 비교하세요.',
      '그늘진 벽이 하늘을 차지하고 먼 협곡 입구에는 먼지 낀 빛이 남습니다. 옅어지는 산의 겹을 세어 보세요.',
      '낮은 빛을 받는 사암 절벽입니다. 위아래로 이어진 골과 완만히 기울어진 지층이 만나는 지점을 관찰하세요.',
      '빛을 받는 벽을 옆에서 보며 긴 골짜기의 폭을 가늠합니다. 멀리 있는 산은 상대적으로 차갑고 옅게 남겼습니다.',
      '혼자 솟은 산 아래에 낙석이 남긴 완만한 비탈을 두었습니다. 그늘진 쪽의 큰 면을 따라가며 산의 단면을 읽어 보세요.',
      '수직으로 패인 골 사이에서 바위 기둥이 겹칩니다. 낮은 해가 작은 턱 하나까지 번갈아 밝고 어둡게 만듭니다.',
      '산과 산 사이의 빈 공간으로 시선을 유도합니다. 강한 역광 속에서 앞뒤 암벽은 가장자리의 밝기로 구별됩니다.',
      '평평한 정상부를 옆에서 봅니다. 정상의 폭과 그 아래의 가파른 경사가 어떻게 한 덩어리로 이어지는지 비교해 보세요.',
      '넓은 모래 바닥에서 산기슭까지 시선을 옮겨 보세요. 먼 암벽에서는 작은 돌보다 반복되는 밝은 면의 간격이 중요합니다.',
      '굽은 협곡을 가로지르는 긴 그늘입니다. 밝은 틈이 남는 위치에 작은 봉우리가 보이도록 렌즈 방향을 잡았습니다.',
      '시야의 양 끝에서 가까운 그림자와 먼 산의 밝기가 얼마나 다른지 비교합니다. 낮은 빛을 색과 명암의 변화로 드러냈습니다.',
      '높이 올라가면 길 양쪽의 낙석과 사구가 한눈에 들어옵니다. 가파른 벽이 햇빛을 받는 구간을 길 위 시점과 비교하세요.',
      '앞쪽 사암의 아래 모서리를 따라가 보세요. 비탈에 묻힌 면에는 모래가 묻고, 바람을 등진 쪽에서는 모래결이 약해집니다.',
      '암릉 양쪽의 높낮이를 내려다봅니다. 이 시점을 Studio에서 열고 사막 지표의 침식과 퇴적 마스크로 깎인 곳과 쌓인 곳을 구분해 보세요.',
    ],
    walk: '낮은 모래턱을 지난 뒤 시야가 좁아졌다가 협곡 바닥이 드러납니다. 돌아보면 입구를 가리던 암대가 길의 방향을 알려 줍니다.',
  },
]
const state = {
  region: 0,
  mode: 'places',
  scale: 0.75,
  marks: [0, 0],
  walks: [0, 0],
  back: false,
  magnify: false,
  crop: [0.5, 0.5],
}
const group = () => regions[state.region]
const modes = ['places', 'walk', 'compare']
const walking = () => state.mode === 'walk'
const comparing = () => state.mode === 'compare'
const list = () =>
  group().views.filter(
    (v) =>
      v.kind === (walking() ? (state.back ? 'back' : 'walk') : 'bookmark') &&
      (!comparing() || v.scales.length > 1),
  )
function selected() {
  if (walking()) return state.walks[state.region]
  return Math.max(
    0,
    list().findIndex((v) => v.mark.id === group().world.bookmarks[state.marks[state.region]].id),
  )
}
const current = () => list()[selected()]
const pick = (v) => v.frames.find((f) => f.scale === state.scale) ?? v.frames[0]
const shown = () => (comparing() ? pick(current()) : current().frames[0])
const select = (i) => {
  const option = list()[i]
  if (!option) return
  if (walking()) state.walks[state.region] = i
  else state.marks[state.region] = group().world.bookmarks.findIndex((b) => b.id === option.mark.id)
  draw()
}
const delta = () => (walking() && state.back ? -1 : 1)
const step = (k) => select(selected() + k * delta())
function markPosition(m) {
  const [x, y, z] = m.eye,
    [u, , v] = m.target
  return {
    x,
    y,
    z,
    yaw: degrees(Math.atan2(u - x, z - v)),
    fov: (2 * Math.atan(2.4 * Math.tan(radians(m.fov) / 2)) * 180) / Math.PI,
  }
}
function definitions(id, rows) {
  const pairs = Object.entries(rows).flatMap(([label, value]) => {
    const a = document.createElement('dt'),
      b = document.createElement('dd')
    a.textContent = label
    b.textContent = value
    return [a, b]
  })
  el(id).replaceChildren(...pairs)
}
function plot() {
  const { map } = group()
  const points = map.profile
  el('map').src = map.url
  text('span', map.span + ' × ' + map.span + ' m')
  const xy = ([x, z]) => [((x - map.left) * 512) / map.span, ((z - map.top) * 512) / map.span]
  const track = points.map((p) => xy(p).join(',')).join(' ')
  for (const id of ['path', 'outline']) el(id).setAttribute('points', track)
  const alt = points.map((t) => t[2])
  const min = Math.min(...alt),
    max = Math.max(...alt)
  const y = (h) => 65 - (57 * (h - min)) / Math.max(0.01, max - min)
  const data = 'M' + alt.map((h, i) => [(800 * i) / (points.length - 1), y(h)].join(',')).join('L')
  el('line').setAttribute('d', data)
  el('area').setAttribute('d', data + 'L800 72H0Z')
  text('elevations', min.toFixed(1) + ' – ' + max.toFixed(1) + ' m')
  text('end', Math.round(map.length) + ' m')
  el('station').max = stops - 1
  el('plot').onclick = (event) => {
    const box = el('plot').getBoundingClientRect()
    const x = ((event.clientX - box.left) * 512) / box.width,
      z = ((event.clientY - box.top) * 512) / box.height
    const distances = points.map((p) => {
      const [u, v] = xy(p)
      return (u - x) ** 2 + (v - z) ** 2
    })
    select(Math.round((distances.indexOf(Math.min(...distances)) * (stops - 1)) / (points.length - 1)))
  }
  return (index, v) => {
    const { mark } = v
    const [x, z] = xy([mark.eye[0], mark.eye[2]])
    const { yaw, fov } = markPosition(mark)
    const edge = (sign) => [
      x + 74 * Math.sin(radians(yaw + (sign * fov) / 2)),
      z - 74 * Math.cos(radians(yaw + (sign * fov) / 2)),
    ]
    el('pin').setAttribute('cx', x)
    el('pin').setAttribute('cy', z)
    el('sight').setAttribute('d', 'M' + x + ',' + z + 'L' + edge(-1) + 'A74 74 0 0 1 ' + edge(1) + 'Z')
    el('station').value = index
    const t = index / (stops - 1),
      px = t * 800
    el('cursor').setAttribute('d', 'M' + px + ' 0V72')
    el('dot').setAttribute('cx', px)
    el('dot').setAttribute('cy', y(mark.eye[1] - v.clearance))
    const at = t * (points.length - 1)
    const i = Math.max(0, Math.round(at) - 2),
      j = Math.min(points.length - 1, Math.round(at) + 2)
    const percent =
      ((state.back ? -1 : 1) * 100 * (alt[j] - alt[i])) / ((map.length * (j - i)) / (points.length - 1))
    text(
      'stationGrade',
      (t * map.length).toFixed(1) +
        ' m 지점 · ' +
        (percent > 0 ? '오르막 ' : percent < 0 ? '내리막 ' : '평지 ') +
        Math.abs(percent).toFixed(1) +
        '%',
    )
    text('journey', book[state.region].walk)
    pressed('reverse', state.back)
    text('reverse', state.back ? '출발점을 보는 중' : '도착점을 보는 중')
  }
}
function wipe() {
  el('split').style.setProperty('--mark', el('wipe').value + '%')
}
// For 3× magnification, let q be the top-left corner in normalized
// full-image coordinates. The origin o must obey 3q+(1-3)o=0.
// The clip plane stays on the parent, in screen space.
const overview = el('overview')
function magnification() {
  const enabled = comparing() && state.magnify
  const field = el('frame').style
  pressed('zoom', enabled)
  overview.hidden = el('zoom-hint').hidden = !enabled
  field.setProperty('--magnification', enabled ? 3 : 1)
  if (!enabled) return
  const percent = (v) => (v * 100).toFixed(6) + '%'
  const [left, top] = state.crop.map((v) => Math.min(2 / 3, Math.max(0, v - 1 / 6)))
  state.crop = [left + 1 / 6, top + 1 / 6]
  const box = el('window').style
  box.left = percent(left)
  box.top = percent(top)
  field.setProperty('--pivot', percent(1.5 * left) + ' ' + percent(1.5 * top))
}
function magnify() {
  state.magnify = !state.magnify
  magnification()
}
bind('zoom', magnify)
function moveCrop(e) {
  const { left, top, width, height } = overview.getBoundingClientRect()
  state.crop = [(e.clientX - left) / width, (e.clientY - top) / height]
  magnification()
}
overview.onpointerdown = (e) => {
  if (e.button !== 0) return
  overview.setPointerCapture(e.pointerId)
  moveCrop(e)
}
overview.onpointermove = (e) => {
  if (overview.hasPointerCapture(e.pointerId)) moveCrop(e)
}
overview.onkeydown = (e) => {
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]
  if (!delta) return
  e.stopPropagation()
  e.preventDefault()
  state.crop = state.crop.map((v, i) => v + delta[i] / 24)
  magnification()
}
// A keyboard activation recentres the inspection area.
overview.onclick = (e) => {
  if (e.detail === 0) {
    state.crop = [0.5, 0.5]
    magnification()
  }
}
function comparison(v, c) {
  const full = v.frames.find((f) => f.scale === 1).url
  el('mini').src = full
  for (const [id, f] of [
    ['draft', 0.5],
    ['balanced', 0.75],
    ['full', 1],
  ])
    pressed(id, c.scale === f)
  const pct = c.scale * 100 + '%'
  text('leftLabel', pct)
  text(
    'qualityNote',
    c.scale < 1
      ? '구분선 왼쪽은 ' + pct + '로 그린 뒤 확대했습니다. 선을 움직여 오른쪽 원본과 비교하세요.'
      : '100% 렌더링을 보고 있습니다. 50% 또는 75%를 선택하면 구분선이 나타납니다.',
  )
  const { metrics: m, width: w, height: h } = c
  definitions('measure', {
    크기: w + ' × ' + h,
    '픽셀 수': number(w * h),
    '원본 대비': ((100 * w * h) / (size.width * size.height)).toFixed(2) + '%',
    '평균 휘도 오차': m.lumaMae.toFixed(2) + ' / 255',
    '휘도 오차 p99': m.lumaP99 + ' / 255',
    SSIM: m.ssim8.toFixed(4),
  })
  if (c.scale < 1) {
    el('native').src = full
    wipe()
  }
}
let pointer
function refresh() {
  document.body.dataset.region = state.region
  pressed('island', !state.region)
  pressed('basin', !!state.region)
  for (const mode of modes) pressed(mode, state.mode === mode)
  el('profile').hidden = el('route').hidden = !walking()
  el('strip').hidden = walking()
  el('reference').hidden = state.mode !== 'places'
  el('quality').hidden = !comparing()
  const info = book[state.region]
  text('regionName', info.tag)
  text('title', info.heading)
  const strip = el('strip')
  strip.replaceChildren()
  if (walking()) pointer = plot()
  else {
    const items = list().map((v, i) => {
      const button = document.createElement('button')
      button.onclick = () => select(i)
      button.title = v.mark.label
      button.setAttribute('aria-label', v.mark.label)
      const img = document.createElement('img')
      img.alt = ''
      img.src = v.frames[0].url
      button.append(img)
      return button
    })
    strip.replaceChildren(...items)
    strip.scrollLeft = 0
  }
  draw()
}
function pageName() {
  return group().id + '-' + current().mark.id + '-' + shown().scale * 100 + '.json'
}
function draw() {
  const groupData = group(),
    set = list(),
    i = selected(),
    v = set[i],
    m = v.mark,
    c = shown()
  const { x, y, z, yaw } = markPosition(m)
  magnification()
  el('land').src = c.url
  el('land').alt = groupData.world.name + ' · ' + m.label
  el('split').hidden = !comparing() || c.scale === 1
  for (const [id, dir] of [
    ['prev', -1],
    ['next', 1],
  ]) {
    const k = i + dir * delta()
    el(id).disabled = k < 0 || k >= set.length
  }
  text('place', m.label)
  text('counter', pad(i + 1) + ' / ' + pad(set.length))
  text('time', '#' + m.frame + ' · 24 Hz')
  definitions('lens', {
    높이: v.clearance.toFixed(2) + ' m',
    '수직 화각': m.fov.toFixed(1) + '°',
    방위: yaw.toFixed(1) + '°',
    'X · Y · Z': [x, y, z].map((n) => n.toFixed(1)).join('　'),
  })
  const spans = [
    c.width + ' × ' + c.height,
    c.scale * 100 + '%',
    'MSAA ' + (device.samples || 1) + '×',
    c.calls + ' draws',
    number(c.triangles) + ' tris',
  ].map((value) => {
    const span = document.createElement('span')
    span.textContent = value
    return span
  })
  el('facts').replaceChildren(...spans)
  text('launch', '북마크 ' + m.id + ' · ' + c.scale * 100 + '%로 저장')
  text('command', 'npm run player -- --open="' + pageName() + '" --bookmark=' + m.id + ' --gate')
  if (walking()) pointer(i, v)
  else {
    const strip = el('strip')
    for (const [j, b] of [...strip.children].entries()) b.setAttribute('aria-pressed', String(j === i))
    const selected = strip.children[i]
    const point = selected.getBoundingClientRect(),
      rail = strip.getBoundingClientRect()
    if (point.left < rail.left || point.right > rail.right)
      strip.scrollLeft += point.left - rail.left - (rail.width - point.width) / 2
    if (comparing()) comparison(v, c)
    else {
      const ref = v.photo
      el('photo').src = ref.url
      el('photo').alt = ref.title
      el('photoPage').href = ref.file
      el('photoPage').title = ref.title + ' · Wikimedia Commons'
      text('serial', ref.serial)
      text('attribution', ref.attribution || ref.author)
      text('licence', ref.license)
      el('licence').href = ref.licenseURL
      text('article', '시선이 머무는 곳')
      text('note', book[state.region].notes[i])
    }
  }
}
function save() {
  const w = structuredClone(group().world)
  const v = current()
  if (walking()) w.bookmarks.push(structuredClone(v.mark))
  w.render.resolution = shown().scale
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(w, null, 2) + '\n'], { type: 'application/json' }),
  )
  link.download = pageName()
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 3000)
}
const expand = () => {
  const enabled = document.body.classList.toggle('immersion')
  el('expand').title = enabled ? '답사 노트로 돌아가기 (Esc)' : '풍경만 보기 (F)'
  el('expand').setAttribute('aria-label', enabled ? '답사 노트로 돌아가기' : '풍경만 보기')
  for (const n of ['header', '.lead', 'aside', 'footer', '.caption', '#profile', '#strip', '#save'])
    document.querySelector(n).inert = enabled
  if (enabled) el('expand').focus({ preventScroll: true })
}
bind('save', save)
bind('expand', expand)
bind('help', () => el('guide').showModal())
bind('island', () => {
  state.region = 0
  refresh()
})
bind('basin', () => {
  state.region = 1
  refresh()
})
for (const id of modes)
  bind(id, () => {
    state.mode = id
    if (comparing() && current().mark.id !== group().world.bookmarks[state.marks[state.region]].id)
      state.marks[state.region] = 0
    refresh()
  })
for (const [id, scale] of [
  ['draft', 0.5],
  ['balanced', 0.75],
  ['full', 1],
])
  bind(id, () => {
    state.scale = scale
    draw()
  })
bind('prev', () => step(-1))
bind('next', () => step(1))
bind('reverse', () => {
  state.back = !state.back
  draw()
})
el('station').oninput = (e) => select(+e.target.value)
el('wipe').value = 50
el('wipe').oninput = wipe
document.addEventListener('keydown', (e) => {
  if (el('guide').open || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.code === 'KeyF' && !e.repeat) return expand()
  if (e.code === 'KeyZ' && comparing() && !e.repeat) return magnify()
  if (e.code === 'Escape' && document.body.classList.contains('immersion')) return expand()
  if (e.target instanceof HTMLInputElement) return
  if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
    e.preventDefault()
    step(e.code === 'ArrowLeft' ? -1 : 1)
  }
})
text('version', 'FIELD NOTES　/　' + version)
text(
  'source',
  'Astra Engine　·　' +
    captureCount +
    '장　·　' +
    device.api +
    (device.software ? ' 소프트웨어 렌더링' : ''),
)
const photos = regions.flatMap((g) =>
  g.views
    .filter((v) => v.photo)
    .map((v) => {
      const p = v.photo
      return [
        p.serial + '　' + p.title,
        p.author + '　' + (p.attribution || ''),
        p.file,
        p.license + '　' + p.licenseURL,
      ].join('\n')
    }),
)
text(
  'credits',
  device.name +
    '\n\n' +
    notices +
    '\n\nWikimedia Commons · 원본의 축소본, 파일별 라이선스 적용\n\n' +
    photos.join('\n\n'),
)
refresh()
