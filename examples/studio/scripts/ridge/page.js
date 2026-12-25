const $ = (id) => document.getElementById(id)
const info = (id, value) => {
  $(id).textContent = value
}
const svg = (tag, attrs) => {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
  return el
}
const data = JSON.parse($('data').textContent)
$('data').remove()
const regions = new Map(data.sites.map((s) => [s.site, s]))
const stations = data.sites.flatMap(({ site, points }) =>
  points.map((p) => {
    const { packed, ...info } = p
    return { ...info, site, line: unpackRidge(packed) }
  }),
)
const labels = ['새벽의 사구', '산과 바다', '황새풀 고원']
const photoMap = new Map(data.photos.map((t) => [t.serial, t]))
function credit(entry) {
  const link = (href, label) => {
    const a = document.createElement('a')
    a.href = href
    a.rel = 'noreferrer noopener'
    a.target = '_blank'
    a.textContent = label
    return a
  }
  const frag = document.createDocumentFragment()
  frag.append(
    entry.serial.toUpperCase(),
    ' · ',
    link(entry.file, entry.title),
    ' · ',
    entry.author,
    ' · ',
    link(entry.licenseURL, entry.license),
  )
  return frag
}
$('photos').add(new Option('내 사진 열기…', ''))
$('site').add(new Option('세 지역 전체', ''))
for (const { site, region } of data.sites) $('site').add(new Option(region, site))
for (const { key, title } of data.groups) {
  const group = document.createElement('optgroup')
  group.label = title
  for (const photo of data.photos.filter((e) => e.serial.startsWith(key + '-'))) {
    const e = document.createElement('p')
    e.append(credit(photo))
    $('sources').append(e)
    group.append(new Option(title + ' ' + photo.serial.slice(-2), photo.serial))
  }
  $('photos').append(group)
}
info('notices', data.notices)
for (const [i, g] of data.guides.entries()) {
  const b = document.createElement('button'),
    img = new Image(),
    caption = document.createElement('span'),
    code = document.createElement('small')
  b.dataset.ref = g.ref
  img.src = photoMap.get(g.ref).image
  img.alt = ''
  code.textContent = g.ref.toUpperCase()
  caption.append(code, labels[i])
  b.append(img, caption)
  b.onclick = () => void choose(photoMap.get(g.ref))
  $('examples').append(b)
}

let current,
  example,
  localURL,
  loading = 0,
  windowRect,
  historyPins = [],
  pins = [],
  testPins = []
let drag,
  answers = [],
  pick = -1,
  active,
  serial = 0,
  comparing = false
const onScreen = ([x, y]) => x >= 0 && x <= 960 && y >= 0 && y <= 400
const inGate = ([x, y]) => [(x - windowRect.x) / windowRect.scale, (y - windowRect.y) / windowRect.scale]
const inSource = ([x, y]) => [x * windowRect.scale + windowRect.x, y * windowRect.scale + windowRect.y]
const visible = () => pins.map(inGate).filter(onScreen)
const reserved = () => testPins.map(inGate).filter(onScreen)
const byRegion = () => stations.filter((item) => !$('site').value || item.site === $('site').value)
const matchName = () => 'everlight-ridge-' + (current?.serial ?? 'local') + '.json'
const world = () => makeRidgeWorld(regions.get(active.item.site).world, active, current?.serial)

function compareMode(on) {
  comparing = on
  $('render').hidden = $('wipe').hidden = $('divider').hidden = !on
  $('canvas').style.pointerEvents = on ? 'none' : ''
  $('compare').setAttribute('aria-pressed', on)
  info('compare', on ? '비교 닫기' : '엔진 화면과 비교')
  info('rightLabel', on ? 'EVERLIGHT · PLAYER' : '')
  $('wipe').oninput()
}
$('wipe').oninput = () => {
  const percent = $('wipe').value + '%'
  $('render').style.clipPath = 'inset(0 0 0 ' + percent + ')'
  $('divider').style.left = percent
}
$('compare').onclick = () => compareMode(!comparing)
function showError(text) {
  info('error', text)
  $('error').hidden = !text
}
function refreshPins(focus) {
  const surface = $('canvas')
  const pointRadius = range((4 * 960) / (surface.clientWidth || 960), 3.2, 10)
  $('pins').replaceChildren()
  $('testPins').replaceChildren()
  pins.forEach((p, index) => {
    const [cx, cy] = inGate(p)
    if (!onScreen([cx, cy])) return
    const circle = svg('circle', {
      cx,
      cy,
      r: pointRadius,
      'data-pin': index,
      tabindex: 0,
      role: 'button',
      'aria-label': '표시점 ' + (index + 1) + ' · 방향키로 조정, Delete 키로 삭제',
    })
    circle.onkeydown = (event) => {
      const key = event.key
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Delete', 'Backspace'].includes(key))
        return
      event.preventDefault()
      remember()
      if (key === 'Delete' || key === 'Backspace') pins.splice(index, 1)
      else {
        const step = event.shiftKey ? 5 : 1
        const x = cx + step * ((key === 'ArrowRight') - (key === 'ArrowLeft'))
        const y = cy + step * ((key === 'ArrowDown') - (key === 'ArrowUp'))
        pins[index] = inSource([range(x, 0, 960), range(y, 0, 400)])
      }
      deselect()
      refreshPins(index)
    }
    $('pins').append(circle)
    if (index === focus) circle.focus({ preventScroll: true })
  })
  for (const [cx, cy] of reserved())
    $('testPins').append(svg('circle', { cx, cy, r: pointRadius * 0.92 }))
  info('nMarks', '표시점 ' + visible().length)
  $('validation').hidden = !testPins.length
  $('testPins').style.display = $('checks').checked ? '' : 'none'
  $('pins').style.display = $('marks').checked ? '' : 'none'
  $('empty').disabled = !pins.length
  $('undo').disabled = !historyPins.length
  $('fit').disabled = visible().length < 5
}
function draw() {
  const d = active && $('overlay').checked ? ridgePath(active.item.line, active) : ''
  for (const el of [$('under'), $('ridge')]) el.setAttribute('d', d)
  for (const id of ['adjust', 'save', 'launch']) {
    if (id === 'adjust') $(id).hidden = !active
    else $(id).disabled = !active
  }
  const ref = example?.capture
  const ok =
    active &&
    ref &&
    active.item.site === ref.site &&
    Math.abs(+$('offset').value / 100 - example.bias) < 1e-6 &&
    active.item.label === ref.label &&
    ['yaw', 'pitch', 'fov'].every((k) => Math.abs(ref[k] - active[k]) < 0.0001)
  $('compare').hidden = !ok
  if (!ok) compareMode(false)
  if (!active) return
  const p = active.item
  for (const id of ['yaw', 'pitch', 'fov']) $(id).nextElementSibling.value = active[id].toFixed(2) + '°'
  info('coords', 'XYZ  ' + p.eye.map((v) => v.toFixed(1)).join('  ') + ' m  ·  ' + p.frame + ' F')
  const showErrorFor = (points) => {
    const rms = scoreRidge(p.line, points, active)
    return Number.isFinite(rms) ? rms.toFixed(2) + ' px' : '범위 밖'
  }
  const other = alternateLens(p.line, visible(), active)
  $('ambiguous').hidden = !other
  if (other)
    info(
      'ambiguous',
      '다른 렌즈도 가능합니다. ' +
        other.fov.toFixed(2) +
        '°에서 방향을 조정하면 ' +
        other.error.toFixed(2) +
        ' px입니다.',
    )
  info('rms', '표시점 ' + showErrorFor(visible()))
  info('holdout', reserved().length ? '검산점 ' + showErrorFor(reserved()) : '')
}
function status() {
  const count = byRegion().length
  info('count', count + ' 지점')
  info(
    'status',
    visible().length < 5
      ? '사진 위에 점을 5개 이상 찍어 주세요.'
      : '지역과 화각을 선택하고 능선을 찾으세요.',
  )
}
function deselect() {
  serial++
  pick = -1
  answers = []
  active = null
  $('choices').replaceChildren()
  draw()
  status()
  refreshPins()
}
function select(index) {
  pick = index
  active = { ...answers[index] }
  for (const id of ['yaw', 'pitch', 'fov']) $(id).value = id === 'yaw' ? 0 : active[id]
  Array.from($('choices').children).forEach((b, j) => b.setAttribute('aria-pressed', index === j))
  draw()
}
function search() {
  deselect()
  const previous = serial
  const marks = visible()
  if (marks.length < 5) return
  const xs = marks.map((m) => m[0])
  if (Math.max(...xs) - Math.min(...xs) < 240) {
    info('status', '가로 폭 ¼ 이상에 걸쳐 점을 놓으세요.')
    return
  }
  const choices = byRegion()
  $('fit').disabled = true
  info('status', '지형 ' + choices.length + '곳과 비교 중…')
  setTimeout(() => {
    if (previous !== serial) return
    const limits = $('lenses').value.split(',').map(Number)
    answers = findRidges(choices, marks, limits).slice(0, 5)
    $('fit').disabled = false
    if (!answers.length) {
      info('status', '사진 위치나 렌즈 범위를 조절해 다시 시도하세요.')
      return
    }
    for (const [i, match] of answers.entries()) {
      const b = document.createElement('button'),
        title = document.createElement('b'),
        name = document.createElement('span'),
        number = document.createElement('em'),
        label = document.createElement('small')
      b.className = 'candidate'
      title.textContent = regions.get(match.item.site).region
      label.textContent = match.item.label + ' · ' + match.fov.toFixed(1) + '°'
      name.append(title, label)
      number.textContent = match.error.toFixed(2) + ' px'
      const shape = svg('svg', { viewBox: '0 0 960 400', 'aria-hidden': 'true' })
      shape.append(svg('path', { d: ridgePath(match.item.line, match) }))
      b.append(shape, name, number)
      $('choices').append(b)
      b.onclick = () => select(i)
    }
    info('status', '표시점 오차가 작은 순서입니다. 960 × 400 기준')
    select(0)
  }, 20)
}
function placePhoto() {
  const img = $('photo')
  const w = img.naturalWidth,
    h = img.naturalHeight
  const g = gate(w, h, +$('offset').value / 100)
  windowRect = g
  img.style.left = (-100 * g.x) / (960 * g.scale) + '%'
  img.style.top = (-100 * g.y) / (400 * g.scale) + '%'
  img.style.width = (100 * w) / (960 * g.scale) + '%'
  img.style.height = (100 * h) / (400 * g.scale) + '%'
  $('offset').disabled = w * 400 === h * 960
  info('crop', w * 400 > h * 960 ? '좌우 이동' : '상하 이동')
}
function reset() {
  drag = undefined
  historyPins = []
  pins = example ? example.samples.filter((p, i) => i % 2 === 0) : []
  testPins = example ? example.samples.filter((p, i) => i % 2 === 1) : []
  $('site').value = example?.site ?? ''
  $('lenses').selectedIndex = 0
  $('offset').value = example ? example.bias * 100 : 50
  $('checks').checked = false
  $('marks').checked = $('overlay').checked = true
  compareMode(false)
  showError('')
  placePhoto()
  search()
}

async function choose(photo, file) {
  const id = ++loading
  let next
  try {
    if (file) {
      if (file.size > 24 * 1024 ** 2) throw Error('사진은 24 MiB까지 열 수 있습니다.')
      const b = new Uint8Array(await file.slice(0, 12).arrayBuffer())
      const has = (...h) => h.every((value, i) => b[i] === value)
      const mime = has(255, 216, 255)
        ? 'image/jpeg'
        : has(137, 80, 78, 71, 13, 10, 26, 10)
          ? 'image/png'
          : has(82, 73, 70, 70) && String.fromCharCode(...b.slice(8)) === 'WEBP'
            ? 'image/webp'
            : null
      if (!mime) throw Error('JPEG, PNG, WebP 사진을 선택하세요.')
      next = URL.createObjectURL(file.slice(0, file.size, mime))
    }
    const img = new Image()
    img.src = photo?.image ?? next
    await img.decode()
    if (id !== loading) return
    const w = img.naturalWidth,
      h = img.naturalHeight
    if (!w || !h || w * h > 64 * 1024 ** 2 || Math.max(w / h, h / w) > 30)
      throw Error('사진의 크기와 가로세로 비율을 확인하세요.')
    if (file) {
      // Snapshot once so an animated image cannot drift under the marks.
      const scale = Math.min(1, 3840 / Math.max(w, h))
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(w * scale)
      canvas.height = Math.round(h * scale)
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = '#101515'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      const snap = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (id !== loading) return
      if (!snap) throw Error('사진을 변환할 수 없습니다.')
      URL.revokeObjectURL(next)
      next = URL.createObjectURL(snap)
      img.src = next
      await img.decode()
      if (id !== loading) return
    }
    if (localURL) URL.revokeObjectURL(localURL)
    localURL = next
    next = undefined
    current = photo
    example = data.guides.find((g) => g.ref === photo?.serial)
    img.id = 'photo'
    img.alt = photo?.title ?? '내 사진'
    $('photo').replaceWith(img)
    $('photos').value = photo?.serial ?? ''
    info('photoId', photo?.serial.toUpperCase() ?? '내 사진')
    if (example?.capture) $('render').src = example.capture.image
    else $('render').removeAttribute('src')
    for (const button of $('examples').children)
      button.setAttribute('aria-pressed', button.dataset.ref === photo?.serial)
    info(
      'hint',
      example?.description ??
        '하늘과 맞닿은 능선을 따라 왼쪽부터 봉우리와 고개를 차례로 눌러 보세요. 점을 끌어 옮기거나 Delete 키로 지울 수 있습니다.',
    )
    $('credit').replaceChildren(
      photo ? credit(photo) : '이 창에서만 읽은 사진입니다. 파일 정보는 월드에 저장하지 않습니다.',
    )
    reset()
  } catch (e) {
    if (id === loading) {
      $('photos').value = current?.serial ?? ''
      showError(e.message)
    }
  } finally {
    if (next) URL.revokeObjectURL(next)
  }
}
function remember() {
  historyPins.push(pins.slice())
  if (historyPins.length > 48) historyPins.shift()
}
function locate(e) {
  const r = $('canvas').getBoundingClientRect()
  const p = [
    range(((e.clientX - r.left) * 960) / r.width, 0.01, 959.99),
    range(((e.clientY - r.top) * 400) / r.height, 0.01, 399.99),
  ]
  return inSource(p)
}
$('canvas').onpointerdown = (e) => {
  if (e.button !== 0 || comparing || !windowRect || drag) return
  const hit = e.target.dataset.pin
  if (hit == null && pins.length >= 48) {
    info('status', '점은 최대 48개까지 놓을 수 있습니다.')
    return
  }
  e.preventDefault()
  $('marks').checked = true
  $('canvas').setPointerCapture(e.pointerId)
  drag = {
    pointer: e.pointerId,
    index: hit == null ? pins.length : Number(hit),
    x: e.clientX,
    y: e.clientY,
    moved: false,
  }
  if (hit == null) {
    remember()
    pins.push(locate(e))
    drag.moved = true
    deselect()
  }
  refreshPins(drag.index)
}
$('canvas').onpointermove = (e) => {
  if (!drag || drag.pointer !== e.pointerId) return
  if (!drag.moved) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 1.5) return
    remember()
    drag.moved = true
    deselect()
  }
  pins[drag.index] = locate(e)
  refreshPins()
}
$('canvas').onlostpointercapture = (e) => {
  if (!drag || drag.pointer !== e.pointerId) return
  const index = drag.index
  drag = undefined
  refreshPins(index)
}
$('undo').onclick = () => {
  if (historyPins.length) {
    pins = historyPins.pop()
    deselect()
  }
}
$('empty').onclick = () => {
  remember()
  pins = []
  deselect()
}
$('reset').onclick = reset
$('fit').onclick = search
$('offset').oninput = () => {
  placePhoto()
  deselect()
}
$('site').onchange = $('lenses').onchange = search
$('auto').onclick = () => select(pick)
$('checks').onchange = $('marks').onchange = () => refreshPins()
$('overlay').onchange = draw
for (const id of ['yaw', 'pitch', 'fov'])
  $(id).oninput = () => {
    const amount = +$(id).value
    active[id] = id === 'yaw' ? (answers[pick].yaw + amount + 360) % 360 : amount
    draw()
  }
$('help').onclick = () => $('guide').showModal()
for (const button of document.querySelectorAll('.close'))
  button.onclick = () => button.closest('dialog').close()
$('open').onclick = () => $('local').click()
$('photos').onchange = () => {
  if ($('photos').value) void choose(photoMap.get($('photos').value))
  else {
    $('photos').value = current?.serial ?? ''
    $('local').click()
  }
}
$('local').onchange = () => {
  const file = $('local').files[0]
  $('local').value = ''
  if (file) void choose(null, file)
}
$('launch').onclick = () => {
  const file = matchName()
  info('filename', file)
  info(
    'command',
    [
      'npm ci',
      'npm run build',
      'npm start -- --open=./' + file + ' --bookmark=ridge --gate',
      '',
      '# Player로 다시 열기',
      'npm run player -- --open=./' + file + ' --bookmark=ridge --gate',
    ].join('\n'),
  )
  $('run').showModal()
}
$('save').onclick = () => {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(world(), null, 2) + '\n'], { type: 'application/json' }),
  )
  const a = document.createElement('a')
  a.download = matchName()
  a.href = url
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
new ResizeObserver(() => {
  if (windowRect) refreshPins()
}).observe($('stage'))
void choose(photoMap.get(data.guides[0].ref))
