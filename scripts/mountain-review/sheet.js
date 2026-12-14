const $ = (id) => document.getElementById(id)
const { report, manifest, maps, images, worlds, labels, csv } = JSON.parse($('study').textContent)
$('study').remove()
const names = {
  regional: '광역 격자',
  sandstone: '사암 공식 비교군',
  survey: '실측 기복',
  sediment: '퇴적물 이동',
  incision: '융기와 하각',
}
const hints = {
  regional:
    '31.25 m 광역 표고만 사용한 결과입니다. 미세한 골짜기와 좁은 안부가 얼마나 남는지 비교하세요.',
  sandstone:
    '같은 산에 기존 사암 공식을 적용했습니다. 이곳의 퇴적면과 산지에는 이 공식의 규칙적인 절리가 과하게 드러납니다.',
  survey:
    '4 m 격자를 추가하고 침식과 시드 변형을 끈 상태입니다. 삼각형 수 제한 때문에 일부 작은 봉우리는 사라집니다.',
  sediment: '실측 기복에서 토사 이동만 적용했습니다. 경사면에서 떼어낸 물질이 낮은 지점으로 모입니다.',
  incision: '세 번의 융기와 하각 계산만 적용했습니다. 물길을 따라 밝기와 경사가 달라집니다.',
}
const modes = {
  beauty: '재질 적용',
  relief: '단색 지형',
  materials: '재질 분포',
  sediment: '침식과 퇴적',
}
const notes = {
  beauty: '실시간 렌더 · 고정 광원',
  relief: '표면 요철, 돌, 대기를 끄고 메시의 법선만 표시',
  materials: '',
  sediment: '',
}
const colors = {
  materials: [
    ['암석', '#ff6542'],
    ['자갈', '#21d9f2'],
    ['모래', '#ffcd39'],
    ['마른땅', '#b562f1'],
  ],
  sediment: [
    ['침식', '#ff973c'],
    ['퇴적', '#44e2ff'],
    ['변화 적음', '#555e67'],
  ],
}
const stat = (name) => report.results.find((r) => r.name === name)
const number = (n) => n.toLocaleString('ko-KR')
let mode = 'beauty'
function addOption(id, value, title) {
  $(id).add(new Option(title, value))
}
for (const { name, seed } of report.results) {
  if (name.startsWith('variant')) {
    names[name] = '시드 ' + seed
    hints[name] =
      '실측 기복에 수평 변형, 융기와 하각, 토사 이동을 모두 적용했습니다. 시드를 바꾸면 물길의 위치와 퇴적도 달라집니다.'
  }
  if (name !== 'sandstone' && name !== 'survey') addOption('candidate', name, names[name])
  for (const field of ['compare', 'world']) addOption(field, name, names[name])
}
for (const id of manifest.ground) addOption('site', id, labels[id])
for (const [key, title] of Object.entries(modes)) {
  const b = document.createElement('button')
  b.textContent = title
  b.value = key
  b.onclick = () => {
    mode = key
    wipe()
  }
  $('modes').append(b)
}
function slide() {
  const n = Number($('split').value)
  $('stage').style.setProperty('--split', n + '%')
  $('leftTag').hidden = n < 27
  $('rightTag').hidden = n > 73
}
function wipe() {
  const id = $('view').value,
    name = $('candidate').value
  for (const [side, which] of [
    ['left', 'survey'],
    ['right', name],
  ]) {
    const key = [which, id, mode].join('-')
    $(side).src = images[key]
    $(side).alt = [names[which], labels[id], modes[mode]].join(' · ')
  }
  for (const b of $('modes').children) b.setAttribute('aria-pressed', String(b.value === mode))
  $('rightTag').textContent = 'B · ' + names[name]
  $('sheetNote').textContent = hints[name]
  $('legend').textContent = notes[mode]
  for (const [label, tint] of colors[mode] ?? []) {
    const chip = document.createElement('span')
    chip.className = 'chip'
    const i = document.createElement('i')
    i.style.backgroundColor = tint
    chip.append(i, label)
    $('legend').append(chip)
  }
  slide()
}
function count({ above8m, above25m }) {
  return '8 m 이상 ' + above8m + '개 · 25 m 이상 ' + above25m + '개'
}
function drawMaps() {
  const name = $('compare').value
  const suffix = $('water').checked ? 'flow' : 'shade'
  $('source').src = maps['input-' + suffix + '.png']
  $('result').src = maps[name + '-' + suffix + '.png']
  $('result').alt = names[name] + '의 음영 기복도'
  $('meshName').textContent = names[name]
  $('refCount').textContent = count(report.network.divides)
  $('peakCount').textContent = count(stat(name).divides)
  $('meshNote').textContent = $('water').checked
    ? '파란색은 D8 방식으로 추정한 집수 경로입니다. 평탄부에서 나타나는 직선과 계단은 격자 방향의 영향입니다. 실제 하천이나 토사 이동 모형의 출력과 구분하세요.'
    : hints[name]
  for (const tr of $('stats').children) tr.classList.toggle('focus', tr.dataset.name === name)
}
function gallery() {
  const id = $('site').value
  $('still').src = images['variant0-' + id + '-beauty']
  $('still').alt = labels[id]
  $('caption').textContent = [
    names.variant0,
    id,
    manifest.width + ' × ' + manifest.height,
    manifest.device.api,
  ].join(' · ')
}
function row(table, key, cells) {
  const tr = $(table).insertRow()
  tr.dataset.name = key
  for (const cell of cells) tr.insertCell().textContent = cell
}
for (const r of report.results) {
  row('stats', r.name, [
    names[r.name],
    number(r.triangles),
    r.divides.above8m,
    r.divides.above25m,
    r.d8Overlap.toFixed(3),
    ...r.skylineDegrees.map((i) => i.p95.toFixed(3) + '°'),
  ])
}
for (const name of ['regional', 'sandstone', 'survey', 'input']) {
  const data = name === 'input' ? report.inset1mError : stat(name).check1m
  row('errors', name, [names[name] ?? '4 m 격자', ...data.map((d) => d.mean.toFixed(3) + ' m')])
}
function save(text, name, type = 'application/json') {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}
$('getWorld').onclick = () => save(worlds[$('world').value], 'black-' + $('world').value + '.json')
$('getStats').onclick = () => save(JSON.stringify(report, null, 2) + '\n', 'measurements.json')
$('getCsv').onclick = () => save(csv, 'black-check.csv', 'text/csv')
$('signature').textContent =
  'ASTRA  /  09    •    ' +
  manifest.device.api +
  '    •    ' +
  Object.keys(images).length +
  ' VIEWS    •    ' +
  manifest.engine.slice(0, 12)
$('reset').onclick = () => {
  $('split').value = 50
  slide()
}
$('split').oninput = slide
$('world').value = $('candidate').value = 'variant0'
$('compare').value = 'sandstone'
$('view').onchange = wipe
$('candidate').onchange = () => {
  $('world').value = $('compare').value = $('candidate').value
  drawMaps()
  wipe()
}
$('site').onchange = gallery
$('compare').onchange = () => {
  $('world').value = $('compare').value
  drawMaps()
}
$('water').onchange = drawMaps
drawMaps()
gallery()
wipe()
