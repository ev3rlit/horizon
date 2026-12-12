'use strict'
const find = (id) => document.getElementById(id)
const set = (id, value) => {
  find(id).textContent = value
}
const { version, profiles, precision, terrain } = JSON.parse(find('records').textContent)
const profile = () => profiles[find('api').value]
const probes = () => precision[find('api').value]
const number = (value, digits = 1) =>
  Number(value).toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const ms = (n, digits = 1) => (n == null ? '미측정' : number(n, digits) + 'ms')
const names = {
  base: '기준',
  half: '가로·세로 절반',
  'air-off': '안개 끔',
  'shadows-off': '그림자 끔',
  'instances-half': '인스턴스 절반',
  'contact-off': '근접 그림자 끔',
  'reflection-off': '반사 끔',
  'bloom-off': '블룸 끔',
  'cells-192': '지형 192칸',
}
function draw(id, series, { low, high, tick, unit, label, selected, budget }) {
  const svg = find(id)
  svg.replaceChildren()
  const node = (kind, attributes, text) => {
    const element = document.createElementNS('http://www.w3.org/2000/svg', kind)
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value))
    if (text != null) element.textContent = text
    svg.append(element)
  }
  const max = series[0].values.length - 1
  const width = Math.min(960, Math.max(245, svg.clientWidth))
  const compact = width < 500
  svg.setAttribute('viewBox', '0 0 ' + width + ' 245')
  const left = compact ? 41 : 66,
    right = width - (compact ? 20 : 28)
  const x = (i) => left + (i * (right - left)) / max
  const y = (value) => 202 - (177 * (value - low)) / (high - low)
  const line = (x1, y1, x2, y2, stroke, dash = '') =>
    node('line', { x1, y1, x2, y2, stroke, 'stroke-dasharray': dash })
  for (let n = low; n <= high; n += tick) {
    const py = y(n)
    line(left, py, right, py, '#35414d')
    node('text', { x: left - 7, y: py + 5, 'text-anchor': 'end' }, n)
  }
  node('text', { x: 5, y: 11 }, unit)
  for (let i = 0; i <= max; i += compact ? 8 : 4)
    node('text', { x: x(i), y: 231, 'text-anchor': 'middle' }, label(i))
  if (max % (compact ? 8 : 4)) node('text', { x: x(max), y: 231, 'text-anchor': 'middle' }, label(max))
  if (budget) line(left, y(budget), right, y(budget), '#d68b46', '3 4')
  line(x(selected), 12, x(selected), 207, '#8392a6', '3 3')
  for (const { values, color, dashed } of series) {
    const points = values.map((v, i) => x(i) + ',' + y(v)).join(' ')
    node('polyline', {
      points,
      fill: 'none',
      stroke: color,
      'stroke-width': dashed ? 1.7 : 2.5,
      'stroke-dasharray': dashed ? '5 5' : '',
      'stroke-linejoin': 'round',
    })
    if (!dashed)
      values.forEach((v, i) =>
        node('circle', {
          cx: x(i),
          cy: y(v),
          r: selected === i ? 6 : 2.8,
          fill: color,
          stroke: selected === i ? '#101317' : color,
        }),
      )
  }
}
const rows = () => profile().rows.filter((r) => r.id === find('world').value)
function frame() {
  const i = Number(find('sample').value)
  const base = rows().find((r) => r.variant === 'base')
  const row = rows().find((r) => r.variant === find('variant').value)
  const { cpu, gpu, fps, frame } = row.summary
  set('p50', ms(frame.p50))
  set('p95', ms(frame.p95))
  set('fps', number(fps, 2))
  set('cpu', ms(cpu.p50, 2))
  set('gpu', ms(gpu?.p50))
  const diff = 100 * (frame.p50 / base.summary.frame.p50 - 1)
  const text =
    row === base
      ? rows().length === 1
        ? 'WebGPU에서는 기준 조건만 측정했습니다.'
        : '조건을 바꿔 같은 시각의 비용을 비교하세요.'
      : '기준 중앙값 대비 ' + number(Math.abs(diff)) + '% ' + (diff < 0 ? '감소' : '증가') + '했습니다.'
  set(
    'variant-info',
    row.width +
      ' × ' +
      row.height +
      ' · 시드 ' +
      row.seed +
      ' · GPU 타이머 ' +
      row.queries +
      '개 표본. ' +
      text,
  )
  const peak = Math.max(...row.intervals, ...base.intervals)
  const tick = Math.max(100, Math.ceil(peak / 400) * 100)
  draw(
    'times',
    [
      { values: base.intervals, dashed: true, color: '#97a6b9' },
      { values: row.intervals, color: '#81e3ce' },
    ],
    { low: 0, high: tick * 4, tick, unit: 'ms', label: (i) => i + 's', selected: i, budget: 33.3 },
  )
  set('position', i + '초 · #' + (profile().first + i * profile().step))
  set(
    'frame-value',
    ms(row.intervals[i]) +
      ' · 기준 ' +
      ms(base.intervals[i]) +
      ' · CPU ' +
      ms(row.cpu[i], 2) +
      ' · 드로우콜 ' +
      row.calls[i] +
      '회 · 삼각형 ' +
      number(row.triangles[i], 0) +
      '개',
  )
}
function chooseWorld() {
  const select = find('variant')
  const previous = select.value
  const variants = rows().map((r) => r.variant)
  select.replaceChildren(...variants.map((key) => new Option(names[key], key)))
  select.value = variants.includes(previous) ? previous : 'base'
  select.disabled = variants.length === 1
  frame()
}
function motion() {
  const distance = Number(find('offset').value)
  const table = probes().jitter.filter((r) => r.offset === distance)
  const abs = table.find((r) => r.mode === 'world'),
    rel = table.find((r) => r.mode === 'engine')
  const mm = Number(find('movement').value)
  const selected = mm + 12
  const x = 192
  const expected = abs.samples.map((s) => s.expected - x)
  draw(
    'motion',
    [
      { values: expected, color: '#97a6b9', dashed: true },
      { values: abs.samples.map((s) => s.measured - x), color: '#f5b867' },
      { values: rel.samples.map((s) => s.measured - x), color: '#81e3ce' },
    ],
    { low: -10, high: 10, tick: 5, unit: 'px', label: (i) => i - 12 + 'mm', selected },
  )
  set('distance', mm + 'mm')
  const px = (v) => number(v, 3) + 'px'
  set(
    'motion-value',
    '중심으로부터 절대 좌표 ' +
      px(abs.samples[selected].measured - x) +
      ' · 상대 좌표 ' +
      px(rel.samples[selected].measured - x) +
      ' · 예측 ' +
      px(expected[selected]),
  )
  for (const [name, row] of [
    ['abs', abs],
    ['rel', rel],
  ]) {
    set(name + '-count', row.distinct + ' / 25 위치')
    set(name + '-error', 'RMS ' + px(row.rms) + ' · 최대 오차 ' + px(row.max))
  }
}
function depth() {
  const [normal, reversed] = probes().depths
  const format = (m) =>
    m == null ? '범위 초과' : m < 1 ? number(m * 1000, 0) + 'mm' : number(m, 0) + 'm'
  const body = find('gaps')
  body.replaceChildren()
  for (const [i, [m, gap]] of normal.entries()) {
    const tr = body.insertRow()
    for (const s of [m >= 1000 ? m / 1000 + 'km' : m + 'm', format(gap), format(reversed[i][1])])
      tr.insertCell().textContent = s
  }
  set(
    'mirror-value',
    profile().label +
      ' · 보정 전 RGB 오차 ' +
      number(probes().control, 3) +
      ' → 보정 후 ' +
      number(probes().corrected, 3),
  )
}
function update() {
  set('version', 'v' + version)
  set(
    'machine',
    profile().os + ' · ' + profile().cpu + ' · Chromium ' + profile().browser + ' · SwiftShader',
  )
  set('source', profile().label + ' · ' + profile().revision)
  chooseWorld()
  motion()
  depth()
}
find('api').onchange = update
find('world').onchange = chooseWorld
find('variant').onchange = frame
find('sample').oninput = frame
find('offset').onchange = motion
find('movement').oninput = motion
for (const input of document.querySelectorAll('.reveal input'))
  input.oninput = (e) =>
    e.currentTarget.parentElement.style.setProperty('--seam', e.currentTarget.value + '%')
function contact() {
  const row = terrain.comparisons[0]
  const sample = find('band').value
  const data = sample === 'all' ? row.bothPx : row.distancePx[sample]
  const pct = (100 * data.over5) / data.n
  set('contact-value', '거리별 투영 표본 ' + number(data.n, 0) + '개 · 5px 초과 ' + number(pct) + '%')
  set('jump', '중앙값 ' + number(data.p50, 2) + 'px')
  set('jump-detail', 'p95 ' + number(data.p95, 2) + 'px · 최대 ' + number(data.max, 2) + 'px')
}
find('band').onchange = contact
contact()
update()

let chartWidth = find('times').clientWidth
new ResizeObserver(() => {
  const width = find('times').clientWidth
  if (chartWidth === width) return
  chartWidth = width
  frame()
  motion()
}).observe(find('times'))
