'use strict'
const $ = (selector) => document.querySelector(selector)
const {
  views,
  assets,
  marks,
  device,
  width,
  height,
  temporal,
  video,
  frames,
  clearance,
  hash,
  notices,
} = JSON.parse($('#record').textContent)
const [sea, rum] = marks
const sand = rum.geometry.sand
const info = [
  {
    title: '바람이 남긴 지형',
    tab: '사구 능선',
    labels: ['기존 지형', '세부 지형'],
    note: '나미브의 등성이를 따라 시선을 옮겨 보세요. 세부 중심을 카메라 쪽으로 옮기고, 두 사면이 만나는 좁은 구간에 정점을 더 배정했습니다. 능선에서 밝은 면과 그늘의 경계가 매끄럽게 이어집니다.',
    stats: [
      ['능선 오차 P95', (sea.geometry.crest.errorM.p95 * 1000).toFixed(2), 'mm'],
      ['중앙 지형', sea.geometry.triangles.toLocaleString('ko-KR'), '면'],
      ['전체 드로우콜', sea.resources.calls, '회'],
    ],
  },
  {
    title: '사암과 모래의 경계',
    tab: '바위 접지',
    labels: ['기존 배치', '경사면에 안착'],
    note: '와디럼의 큰 낙석 아래를 보세요. 바위 바닥 여러 지점에서 지표를 읽어 기울기와 매립 깊이를 정하고, 바위의 아래쪽에 주변 모래색과 같은 먼지층을 입혔습니다.',
    stats: [
      ['전체 삼각형', rum.resources.triangles.toLocaleString('ko-KR'), '면'],
      ['텍스처', rum.resources.textures, '장'],
      ['전체 드로우콜', rum.resources.calls, '회'],
    ],
  },
  {
    title: '깎인 곳과 쌓인 곳',
    tab: '침식과 퇴적',
    labels: ['지표', '실제 높이 변화'],
    note: '우세풍이 사암을 만나면 앞쪽은 얕고 넓게 깎이고 뒤쪽에는 좁은 꼬리가 생깁니다. 표시한 변화량은 실제 삼각형에 반영되며 카메라 높이와 지표 탐색에 쓰입니다. 좁은 길과 급경사는 보호합니다.',
    keys: [
      ['#ff9850', '침식'],
      ['#4ae4fb', '퇴적'],
      ['#454e59', '변화 미미'],
    ],
    stats: [
      ['침식량', sand.removedM3.toFixed(2), 'm³'],
      ['퇴적량', sand.depositedM3.toFixed(2), 'm³'],
      ['순변화', sand.netM3.toFixed(3), 'm³'],
    ],
  },
  {
    title: '바람 그늘을 읽는 법',
    tab: '바람 마스크',
    labels: ['지표', '세 가지 마스크'],
    note: '풍하 쪽의 붉은 영역에서는 바람이 약해집니다. 화면에 남는 모래결과 지표 비산이 겹치는 풍상면은 청록색으로 보입니다. 이 마스크는 바람의 영향을 보여 줍니다. 실제 높이는 침식과 퇴적에서 확인하세요.',
    keys: [
      ['#ff5b6a', '바람 그늘'],
      ['#51db7b', '모래결'],
      ['#628aff', '지표 비산'],
    ],
    stats: [
      ['이동 방위', views[3].heading, '°'],
      ['프레임', views[3].frame, ''],
      ['세로 화각', views[3].fov, '°'],
    ],
  },
  {
    title: '잔물결의 크기',
    tab: '모래결',
    labels: ['모래결 끔', '모래결 켬'],
    note: '가까운 그늘에서는 두 계열의 모래결이 뚜렷하고 먼 등성이에서는 점차 사라집니다. 아래 수치는 낮은 시점 grains에서 이전 필터와 현재 필터를 비교한 결과입니다. 좌우 화면에서는 모래결 강도만 바뀝니다.',
    stats: [
      ['기존 잔여 오차', temporal.previous.meanTemporal.toFixed(2), ''],
      ['현재 잔여 오차', temporal.filtered.meanTemporal.toFixed(2), ''],
      [
        '오차 감소',
        ((1 - temporal.filtered.meanTemporal / temporal.previous.meanTemporal) * 100).toFixed(1),
        '%',
      ],
    ],
  },
  {
    title: '능선 너머로 나는 모래',
    tab: '모래 비산',
    labels: ['비산 끔', '비산 켬'],
    note: '풍속을 고정하고 비산 효과만 바꿨습니다. 능선 위의 옅은 모래 띠와 지표를 스치는 입자를 비교해 보세요. 비산 위치는 완성된 지형에서 뽑고, 재생 시각에 맞춰 날아가는 거리를 계산합니다.',
    stats: [
      ['풍속', 11, 'm/s'],
      ['발생 지점', sea.geometry.crestSources, '곳'],
      ['추가 드로우콜', 1, '회'],
    ],
  },
]
const pad = (n) => String(n).padStart(2, '0')
let index = 0
const wipe = $('#wipe')
function position(value) {
  wipe.value = value
  $('#screen').style.setProperty('--cut', value + '%')
  $('#lt').hidden = value < 18
  $('#rt').hidden = value > 82
  $('#divider').hidden = value === 0 || value === 100
  wipe.setAttribute(
    'aria-valuetext',
    info[index].labels[0] + ' ' + value + '%, ' + info[index].labels[1] + ' ' + (100 - value) + '%',
  )
}
const buttons = info.map((item, i) => {
  const b = document.createElement('button')
  const img = new Image()
  img.alt = ''
  img.src = assets[views[i].keys[1]]
  const text = document.createElement('span')
  const num = document.createElement('small')
  num.textContent = pad(i + 1)
  text.append(num, item.tab)
  b.append(img, text)
  b.onclick = () => show(i)
  $('#views').append(b)
  return b
})
function show(i) {
  index = (i + views.length) % views.length
  const view = views[index],
    item = info[index]
  $('#title').textContent = item.title
  $('#location').textContent =
    (view.id === '08-namib' ? 'NAMIB' : 'WADI RUM') +
    '  /  ' +
    view.bookmark.toUpperCase() +
    '  ·  ' +
    view.fov +
    '°'
  $('#count').textContent = pad(index + 1) + ' / ' + pad(views.length)
  buttons.forEach((b, j) => b.setAttribute('aria-pressed', String(j === index)))
  $('#left').src = assets[view.keys[0]]
  $('#right').src = assets[view.keys[1]]
  $('#lt').textContent = $('#left').alt = item.labels[0]
  $('#rt').textContent = $('#right').alt = item.labels[1]
  $('#note').textContent = item.note
  $('#legend').replaceChildren(
    ...(item.keys ?? []).map(([color, name]) => {
      const s = document.createElement('span'),
        dot = document.createElement('i')
      dot.style.background = color
      s.className = 'key'
      s.append(dot, name)
      return s
    }),
  )
  $('dl').replaceChildren(
    ...item.stats.map(([name, value, unit]) => {
      const group = document.createElement('div'),
        key = document.createElement('dt'),
        data = document.createElement('dd'),
        u = document.createElement('small')
      key.textContent = name
      u.textContent = unit
      data.append(String(value), u)
      group.append(key, data)
      return group
    }),
  )
  position(42)
}
$('#prev').onclick = () => show(index - 1)
$('#next').onclick = () => show(index + 1)
$('#onlyLeft').onclick = () => position(100)
$('#onlyRight').onclick = () => position(0)
$('#split').onclick = () => position(50)
wipe.oninput = () => position(+wipe.value)
const movie = $('video'),
  modal = $('dialog')
$('#play').onclick = () => {
  modal.showModal()
  if (!movie.hasAttribute('src')) movie.src = video
  movie.play().catch(() => {
    if (movie.error) $('#movieNote').textContent = '이 브라우저에서 H.264 영상을 재생할 수 없습니다.'
  })
}
$('#close').onclick = () => modal.close()
modal.onclose = () => movie.pause()
$('#movieNote').textContent =
  'NAMIB  /  1920 × 800  ·  24 FPS  ·  ' +
  frames +
  ' FRAMES  ·  최소 지상고 ' +
  clearance.toFixed(2) +
  ' m'
$('#conditions').textContent =
  'WebGPU · ' +
  device +
  ' · ' +
  width +
  ' × ' +
  height +
  ' px. 능선 오차는 절차적 높이 함수와 메시 사이의 차이입니다. 능선 주변 20 × 20 m에서 지점 1,681개를 측정했습니다. 지형 측량의 정확도는 별도로 평가해야 합니다.'
$('#credits').textContent = 'MP4 SHA-256  ' + hash + '\n\n' + notices
show(0)
