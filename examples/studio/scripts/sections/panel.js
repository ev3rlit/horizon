const el = (name) => document.getElementById(name)
const model = JSON.parse(el('data').textContent)
const { rows, height, steps } = model
const places = { krossa: 'Krossá', stokksnes: 'Stokksnes', landmannalaugar: 'Landmannalaugar' }
const point = el('point'),
  filter = el('filter'),
  chart = el('profile')
const list = el('list'),
  scales = Array.from(el('scales').children)
const uri = (row) => 'data:image/jpeg;base64,' + row.preview
const n = (value, decimals = 1) =>
  value.toLocaleString('ko-KR', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
const m = (v, decimals = 1) => n(v, decimals) + ' m'
const metres = (v) => m(v, v < 100 ? 2 : v < 1000 ? 1 : 0)
const label = (x, y, s, align = 'start') =>
  '<text x="' + x + '" y="' + y + '" fill="#bbc6ce" text-anchor="' + align + '">' + s + '</text>'
const line = (x, y, u, v, color, dash, weight = 1) =>
  '<line x1="' +
  x +
  '" y1="' +
  y +
  '" x2="' +
  u +
  '" y2="' +
  v +
  '" stroke="' +
  color +
  '" stroke-dasharray="' +
  (dash || 'none') +
  '" stroke-width="' +
  weight +
  '"/>'
const dot = (x, y, tint, size = 4) =>
  '<circle cx="' +
  x +
  '" cy="' +
  y +
  '" r="' +
  size +
  '" fill="' +
  tint +
  '" stroke="#111517" stroke-width="1.5"/>'
let current = rows.find((row) => row.info.id === location.hash.slice(1)) || rows[0]
let sorted = false,
  zoom = 1,
  localURL,
  layout
const scan = el('scan')
let picked = null

function draw() {
  const { intervals, info, level } = current
  const { range, samples } = intervals[zoom]
  const w = chart.clientWidth,
    h = chart.clientHeight
  const left = 51,
    right = w - 11,
    top = 12,
    bottom = h - 23
  const ys = samples.map((s) => s[0])
  const eyeY = info.pose.eye[1],
    sea = level ?? -Infinity
  const reading = picked === null ? null : current.sight[picked]
  const extra = reading && reading[0] <= range ? reading : null
  const max = Math.max(...ys, eyeY, extra?.[1] ?? -Infinity),
    min = Math.min(...ys, eyeY, extra?.[1] ?? Infinity)
  const pad = Math.max((max - min) * 0.1, 0.5)
  const lo = min - pad,
    hi = max + pad
  const X = (r) => left + ((right - left) * r) / range
  const Y = (y) => bottom - ((bottom - top) * (y - lo)) / (hi - lo)
  const spacing = range / steps
  const values = (xs, water) => {
    const coords = xs.map((v, i) => X(i * spacing) + ',' + Y(v))
    if (extra) {
      const i = extra[0] / spacing
      const corner = X(extra[0]) + ',' + Y(water ? Math.max(sea, extra[1]) : extra[1])
      if (Number.isInteger(i)) coords[i] = corner
      else coords.splice(Math.ceil(i), 0, corner)
    }
    return coords.join(' ')
  }
  const edge = X(spacing * (ys.length - 1))
  const bank = (xs, bg, fg, water = false) => {
    const a = values(xs, water)
    return (
      '<polygon points="' +
      left +
      ',' +
      bottom +
      ' ' +
      a +
      ' ' +
      edge +
      ',' +
      bottom +
      '" fill="' +
      bg +
      '"/><polyline points="' +
      a +
      '" fill="none" stroke="' +
      fg +
      '" stroke-width="1.4"/>'
    )
  }
  let svg = ''
  for (let j = 0; j < 3; j++) {
    const y = lo + ((hi - lo) * j) / 2
    svg += line(left, Y(y), right, Y(y), '#374045', '3 4')
    svg += label(left - 8, Y(y) + 4, n(y, hi - lo < 10 ? 1 : 0), 'end')
  }
  const count = w > 440 ? 4 : 2
  for (let k = 0; k <= count; k++) {
    const r = (range * k) / count
    svg += line(X(r), top, X(r), bottom, '#30383e')
    svg += label(
      X(r),
      h - 4,
      r >= 1000 ? n(r / 1000, r % 1000 === 0 ? 0 : 1) + ' km' : n(r, 0) + ' m',
      k === count ? 'end' : k === 0 ? 'start' : 'middle',
    )
  }
  if (sea > min)
    svg += bank(
      ys.map((v) => Math.max(v, sea)),
      '#24455a',
      'var(--water)',
      true,
    )
  svg += bank(ys, '#2d4943', 'var(--turf)')
  svg += dot(left, Y(eyeY), 'var(--gold)', 5)
  el('static').innerHTML = svg
  layout = { X, Y, eyeY, bottom, spacing }
  point.max = ys.length - 1
  point.style.left = left + 'px'
  point.style.width = edge - left + 'px'
  const stretch = ((bottom - top) * range) / ((hi - lo) * (right - left))
  el('exaggeration').textContent = '월드 Y (m)  ·  세로 ' + n(stretch, 2) + '배'
  update()
}

function update() {
  const { X, Y, eyeY, spacing, bottom } = layout
  const { intervals, level } = current
  const hit = picked === null ? null : current.sight[picked]
  if (picked !== null && !hit) {
    el('active').replaceChildren()
    el('pin').hidden = true
    el('height').textContent = '—'
    el('surface').textContent = '지표 Y'
    el('distance').textContent = '—'
    el('state').dataset.kind = 'sky'
    el('state').textContent = '지형 안에 교점 없음'
    scan.setAttribute('aria-valuetext', picked + '행 · 지형 안에 교점 없음')
    return
  }
  const [bed, py, stop] = hit
    ? [hit[1], picked + 0.5, null]
    : intervals[zoom].samples[point.valueAsNumber]
  const distance = hit ? hit[0] : point.valueAsNumber * spacing
  const beyond = distance > intervals[zoom].range
  const elevation = Math.max(bed, level ?? -Infinity)
  const isWater = bed < elevation
  const visible = py !== null && stop === null
  const x = X(distance),
    y = Y(elevation)
  const amber = 'var(--gold)',
    red = 'var(--red)'
  let svg = line(x, y, x, bottom, '#e9f2f2', '2 3')
  if (stop !== null) {
    const cross = Y(eyeY + ((elevation - eyeY) * stop) / distance)
    svg +=
      line(X(0), Y(eyeY), X(stop), cross, amber, '', 1.6) +
      line(X(stop), cross, x, y, red, '5 4', 1.6) +
      dot(X(stop), cross, red)
  } else svg += line(X(0), Y(eyeY), x, y, amber, '', 1.6)
  el('active').innerHTML = beyond ? '' : svg + dot(x, y, stop === null ? amber : red, 4.5)
  el('pin').hidden = !visible
  if (visible) el('pin').style.top = (100 * py) / height + '%'
  el('height').textContent = m(elevation, 2)
  el('distance').textContent = metres(distance)
  el('surface').textContent = isWater ? '수면 Y' : '지표 Y'
  const state = el('state')
  state.dataset.kind = visible ? 'open' : stop !== null ? 'blocked' : 'outside'
  state.textContent = visible ? '화면 안' : stop !== null ? metres(stop) + ' 앞에서 가림' : '화각 밖'
  if (beyond) {
    state.textContent = '단면 범위 밖'
    state.dataset.kind = 'beyond'
  }
  if (isWater) state.textContent += ' · 수심 ' + m(elevation - bed, 2)
  const reading =
    metres(distance) +
    ' 앞, ' +
    el('surface').textContent +
    ' ' +
    m(elevation, 2) +
    ', ' +
    state.textContent
  if (hit) scan.setAttribute('aria-valuetext', picked + '행 · ' + reading)
  else {
    point.setAttribute('aria-valuetext', reading)
    scan.setAttribute('aria-valuenow', visible ? Math.floor(py) : height / 2)
    scan.removeAttribute('aria-valuetext')
  }
}

function focusPoint() {
  picked = null
  const samples = current.intervals[zoom].samples
  // Favour a visible point away from the image border.
  let best = Infinity,
    index = 0
  for (const [i, [, pixel, stop]] of samples.entries()) {
    const cost =
      Math.abs(i / steps - 0.57) +
      (stop === null ? 0 : 2) +
      (pixel === null ? 4 : Math.abs(pixel / height - 0.59) * 0.35)
    if (cost < best) {
      index = i
      best = cost
    }
  }
  point.max = samples.length - 1
  point.value = index
  scales.forEach((button, i) => button.setAttribute('aria-pressed', String(i === zoom)))
  draw()
}
function select(row, fromList = false) {
  current = row
  const { info, source, clearance } = row
  const world = JSON.parse(source)
  const env = world.environment
  if (location.hash.slice(1) !== info.id) location.hash = info.id
  el('scene').src = uri(row)
  el('scene').alt = info.label + ' · Player 렌더링 결과'
  el('name').textContent = info.label
  el('location').textContent = places[info.place] + '   /   #' + info.frame
  document.title = info.label + ' · Everlight 지형 단면'
  el('lens').textContent =
    '지표와의 간격 ' + m(clearance, 2) + '  ·  수직 화각 ' + n(info.pose.fov, 1) + '°'
  el('sun').textContent = '태양 방위각 ' + env.azimuth + '°  ·  고도 ' + env.elevation + '°'
  el('where').textContent = info.mark
    ? '북마크 ' + info.mark + ' · ' + info.frame + '프레임'
    : '카메라 경로 · ' + info.frame + '프레임'
  el('eye').textContent =
    '눈 위치 (X, Y, Z)  ·  ' +
    info.pose.eye.map((v) => n(v, 2)).join(' / ') +
    ' m  ·  수평 대비 시선 각도 ' +
    n((row.pitch * 180) / Math.PI, 2) +
    '°'
  const flags = ' -- --open=./' + info.file + ' ' + info.flag + ' --gate'
  el('studio').textContent = 'npm start' + flags
  el('player').textContent = 'npm run player' + flags
  if (localURL) URL.revokeObjectURL(localURL)
  localURL = URL.createObjectURL(new Blob([source], { type: 'application/json' }))
  for (const a of [el('save'), el('copy')]) {
    a.href = localURL
    a.download = info.file
  }
  el('copy').textContent = info.file + '  ↓'
  for (const item of list.children)
    item.setAttribute('aria-current', String(item.dataset.key === info.id))
  focusPoint()
  if (fromList && matchMedia('(max-width:940px)').matches)
    document.querySelector('article').scrollIntoView()
}
function showList() {
  let entries = rows.filter((r) => filter.value === 'all' || r.info.place === filter.value)
  if (sorted) entries.sort((a, b) => a.clearance - b.clearance)
  el('total').textContent = entries.length
  list.replaceChildren()
  for (const row of entries) {
    const b = document.createElement('button')
    b.className = 'shot'
    b.dataset.key = row.info.id
    const image = document.createElement('img')
    image.alt = ''
    image.src = uri(row)
    const text = document.createElement('span')
    const name = document.createElement('b')
    const distance = document.createElement('small')
    name.textContent = row.info.label
    distance.textContent = m(row.clearance, 2) + ' · #' + row.info.frame
    text.append(name, distance)
    b.append(image, text)
    b.onclick = () => select(row, true)
    list.append(b)
  }
  select(entries.includes(current) ? current : entries[0])
  const item = list.querySelector('[aria-current=true]')
  if (item && list.scrollHeight > list.clientHeight)
    list.scrollTop = item.offsetTop - list.firstElementChild.offsetTop
}
filter.onchange = showList
el('sort').onclick = () => {
  sorted = !sorted
  el('sort').setAttribute('aria-pressed', String(sorted))
  showList()
}
el('how').onclick = () => el('launch').showModal()
el('close').onclick = () => el('launch').close()
el('far').onclick = () => {
  if (el('guide').hidden) el('toggle').click()
  const distances = current.sight.map((v) => v?.[0] ?? -1)
  pickRow(distances.indexOf(Math.max(...distances)))
}
scales.forEach(
  (b, i) =>
    (b.onclick = () => {
      zoom = i
      focusPoint()
    }),
)
el('toggle').onclick = () => {
  const guide = el('guide')
  guide.hidden = !guide.hidden
  el('toggle').textContent = guide.hidden ? '표식 보기' : '표식 숨기기'
  el('toggle').setAttribute('aria-pressed', String(!guide.hidden))
}
function pickRow(value) {
  picked = Math.max(0, Math.min(height - 1, Math.floor(value)))
  scan.setAttribute('aria-valuenow', picked)
  const hit = current.sight[picked]
  if (hit) {
    const fit = current.intervals.findIndex((s) => s.range >= hit[0])
    zoom = fit < 0 ? current.intervals.length - 1 : fit
    const band = current.intervals[zoom]
    point.max = band.samples.length - 1
    point.value = Math.round((steps * hit[0]) / band.range)
    scales.forEach((button, i) => button.setAttribute('aria-pressed', String(i === zoom)))
  }
  point.removeAttribute('aria-valuetext')
  draw()
}
function scanAt(e) {
  const box = scan.getBoundingClientRect()
  pickRow((height * (e.clientY - box.top)) / box.height)
}
scan.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return
  scan.setPointerCapture(e.pointerId)
  scanAt(e)
}
scan.onpointermove = (e) => {
  if (scan.hasPointerCapture(e.pointerId)) scanAt(e)
}
scan.onkeydown = (e) => {
  const value = Number(scan.getAttribute('aria-valuenow'))
  const next = { ArrowUp: value - 1, ArrowDown: value + 1, Home: 0, End: height - 1 }[e.key]
  if (next === undefined) return
  e.preventDefault()
  pickRow(next)
}
function returnToProfile() {
  if (picked !== null) {
    picked = null
    draw()
  } else update()
}
point.oninput = returnToProfile
point.onpointerdown = returnToProfile
point.onfocus = returnToProfile
window.onhashchange = () => {
  const row = rows.find((row) => row.info.id === location.hash.slice(1))
  if (!row || row === current) return
  if (filter.value !== 'all' && filter.value !== row.info.place) filter.value = 'all'
  current = row
  showList()
}
el('notice').textContent = model.notice
el('signature').textContent = 'Everlight Engine ' + model.version + ' · 24 Hz'
showList()
new ResizeObserver(() => draw()).observe(el('plot'))
