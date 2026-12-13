'use strict'

// This standalone viewer only reads the verified captures and mesh profile.
// No engine or external script is required to browse the study offline.
const el = (id) => document.getElementById(id)
const { files, triangles, rows, errors, plates, marks, photos, version, fps, stride, last, notice } =
  JSON.parse(el('data').textContent)
const clock = (i) => {
  const digits = (x) => String(Math.floor(x)).padStart(2, '0')
  return digits(i / (60 * fps)) + ':' + digits((i / fps) % 60)
}
const km = (m) => (m / 1000).toFixed(2) + ' km'
const jpeg = (base64) => 'data:image/jpeg;base64,' + base64
const movie = el('movie')
const seek = el('seek')
const chart = el('chart')
const total = rows[last][0]
let at = 0
let comparing = true
let activeMark = -1
let activePair = -1
let pending = 0
let playing = false

// Connect a photographic observation to something the reader can test in
// this shot. The photographs do not share a camera with the renders.
const notes = {
  departure: [
    '구름 아래 남는 어두운 면',
    '사진 속 절벽은 정상 일부가 가려져도 산자락의 골을 읽을 수 있습니다. 화면 오른쪽 암벽의 밝은 이끼와 왼쪽 먼 능선의 대비를 비교해 보세요.',
  ],
  saddle: [
    '먼저 비켜나는 바위',
    '사진에서는 좁은 틈 사이로 물길이 보입니다. 비행에서는 가까운 고개가 먼 설산보다 빨리 시야에서 밀려납니다. 24초 전후를 왕복해 보세요.',
  ],
  crown: [
    '하늘을 가르는 선',
    '사진의 낮고 평평한 산과 뒤로 물러난 빙하를 살펴보세요. 가까운 봉우리를 넘을 때 날카로운 윤곽이 어떻게 달라지는지 두 배치를 겹쳐 볼 수 있습니다.',
  ],
  lowland: [
    '강이 벌어지는 폭',
    '빙하수는 자갈톱을 감싸며 갈라졌다 합쳐집니다. 사진 속 물길이 가장 가늘어지는 곳과, 화면 왼쪽 낮은 땅에서 안개에 묻히는 강을 살펴보세요.',
  ],
  ascent: [
    '어디서 눈이 끊길까',
    '사진에서 얼음이 흘러내린 골과 검은 바위가 드러난 곳을 따라가 보세요. 엔진에서는 높이와 경사, 표면의 거칠기가 만년설의 경계를 결정합니다.',
  ],
  east: [
    '골짜기를 따라 걸리는 구름',
    '사진에는 구름 아래로 햇빛이 들어옵니다. 고개 너머에서 들어오는 빛과 계곡에 고이는 안개는 엔진에서 따로 조절할 수 있습니다.',
  ],
  arrival: [
    '눈 너머로 남는 깊이',
    '사진의 빙하 주름 사이에 드러난 회색과 그 뒤 낮게 걸린 구름을 보세요. 마지막 시점에서는 가까운 설면 너머로 지나온 골짜기와 먼 지평선이 겹칩니다.',
  ],
}

function link(target, href, text) {
  target.href = href
  target.target = '_blank'
  target.rel = 'noreferrer'
  target.textContent = text
  return target
}

function credit(i) {
  const p = photos[i]
  return [
    link(document.createElement('a'), p.file, p.title),
    ' · ' + p.author + ' · ',
    link(document.createElement('a'), p.licenseURL, p.license),
  ]
}

const buttons = marks.map((m, i) => {
  const stamp = document.createElement('span')
  stamp.className = 'stamp'
  stamp.textContent = clock(m.frame) + '  ·  ' + km(rows[m.frame][0])
  const button = document.createElement('button')
  button.append(stamp, m.label)
  button.onclick = () => jump(m.frame)
  el('stops').append(button)
  const item = document.createElement('li')
  item.append(m.reference + ' · ', ...credit(i))
  el('credits').append(item)
  return button
})

function photoAt(frame) {
  let i = 0
  while (i + 1 < marks.length && 2 * frame >= marks[i].frame + marks[i + 1].frame) i++
  if (i === activeMark) return
  activeMark = i
  const p = photos[i]
  const m = marks[i]
  buttons.forEach((button, j) => button.setAttribute('aria-pressed', i === j))
  el('visit').textContent = clock(m.frame) + '로 이동 ↗'
  el('serial').textContent = p.serial
  el('image').src = jpeg(p.jpeg)
  el('image').alt = p.title
  link(el('author'), p.file, p.author)
  link(el('licence'), p.licenseURL, p.license)
  const [heading, body] = notes[m.id]
  el('focus').textContent = heading
  el('note').textContent = body
}

function drawProfile() {
  // X is horizontal distance rather than time. Y uses the same extent
  // for both allocations and the path. The vertical scale is exaggerated.
  const levels = rows.flatMap((row) => row.slice(1, 4))
  const top = Math.max(...levels) + 90
  const span = top - Math.min(...levels) + 60
  const y = (level) => (top - level) / span
  const path = (which) =>
    'M' +
    rows.map((r) => ((1200 * r[0]) / total).toFixed(3) + ',' + (128 * y(r[which])).toFixed(3)).join('L')
  const profile = path(3)
  el('fill').setAttribute('d', profile + 'L1200,128L0,128Z')
  el('old').setAttribute('d', path(2))
  el('floor').setAttribute('d', profile)
  el('path').setAttribute('d', path(1))
  chart.setAttribute('aria-valuemax', Math.round(total))
  for (const d of [0, 3000, 6000, 9000, 12000, 15000, 18000, total]) {
    const x = (d / total) * 100 + '%'
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line')
    line.setAttribute('x1', x)
    line.setAttribute('x2', x)
    line.setAttribute('y2', '100%')
    el('grid').append(line)
    const tick = document.createElement('span')
    tick.style.left = x
    tick.textContent = d === total ? km(d) : d / 1000 + ' km'
    el('axis').append(tick)
  }
  return (frame) => {
    const [distance, eye, , ground, fov] = rows[frame]
    el('km').textContent = km(distance)
    el('height').textContent = (eye - ground).toFixed(1) + ' m'
    el('fov').textContent = fov.toFixed(1) + '°'
    el('cursor').style.left = (100 * distance) / total + '%'
    el('eye').style.top = 100 * y(eye) + '%'
    el('foot').style.top = 100 * y(ground) + '%'
    chart.setAttribute('aria-valuenow', Math.round(distance))
    chart.setAttribute('aria-valuetext', km(distance) + ', ' + clock(frame))
  }
}

const follow = drawProfile()

function showPair(frame) {
  const index = frame / stride
  if (index === activePair) return
  activePair = index
  el('imA').src = jpeg(plates[0][index])
  el('imB').src = jpeg(plates[1][index])
  const { p95, count } = errors[index]
  el('pair').textContent = count
    ? '투영 오차 p95  ' + p95.map((x) => x.toFixed(1)).join(' → ') + ' px'
    : '지표 표본 없음'
  el('pair').title = '1,920×800 기준 · 지표 교점 ' + count.toLocaleString('ko') + '개'
}

function paint(frame) {
  at = frame
  if (comparing) showPair(frame)
  else {
    movie.hidden = frame === last
    el('last').hidden = frame !== last
    el('tip').textContent =
      frame === last
        ? '마지막 카메라 키를 별도로 렌더링한 정지 화면입니다.'
        : '스페이스로 재생하거나 멈추고 ← →로 한 프레임씩 살펴보세요.'
  }
  seek.value = frame
  seek.style.setProperty('--time', (100 * frame) / last + '%')
  el('clock').textContent = clock(frame)
  el('frame').textContent = '#' + frame
  seek.setAttribute('aria-valuetext', clock(frame) + ', 프레임 ' + frame)
  el('back').disabled = frame === 0
  el('next').disabled = frame === last
  photoAt(frame)
  follow(frame)
}

// Pause before seeking so a delayed video callback can never override a
// user-selected frame. The exact 120 s endpoint has its own still.
function stop() {
  playing = false
  movie.pause()
  if (pending) {
    if (movie.cancelVideoFrameCallback) movie.cancelVideoFrameCallback(pending)
    else cancelAnimationFrame(pending)
    pending = 0
  }
}

function jump(frame) {
  stop()
  const step = comparing ? stride : 1
  const next = Math.max(0, Math.min(last, Math.round(frame / step) * step))
  paint(next)
  if (!comparing && next < last) {
    // Seek slightly inside the frame to avoid landing in the preceding
    // sample when metadata times are rounded to a microsecond.
    const time = (next + 0.125) / fps
    // Re-seeking to the same PTS in the last coded picture can make
    // Chromium snap currentTime to duration and queue a spurious ended.
    if (movie.readyState < 2 || Math.abs(movie.currentTime - time) > 0.00001) movie.currentTime = time
  }
}

function changeMode(pairs) {
  comparing = pairs
  el('compare').setAttribute('aria-pressed', pairs)
  el('flight').setAttribute('aria-pressed', !pairs)
  el('split').hidden = !pairs
  el('play').hidden = pairs
  el('speed').hidden = pairs
  el('last').hidden = pairs
  el('pair').hidden = !pairs
  el('oldKey').hidden = !pairs
  el('old').style.display = pairs ? '' : 'none'
  movie.hidden = pairs
  seek.step = pairs ? stride : 1
  const unit = pairs ? '2초' : '한 프레임'
  el('back').setAttribute('aria-label', unit + ' 전으로')
  el('next').setAttribute('aria-label', unit + ' 뒤로')
  if (pairs) el('tip').textContent = '경계를 드래그해 두 배치를 겹쳐 보세요. 2초 간격으로 이동합니다.'
  el('usage').textContent = pairs
    ? '단면은 거리를, 위의 막대는 시간을 따라 움직입니다.'
    : '단면에서 위치를 고르면 비행이 멈춥니다. 북마크로 같은 장면을 다시 볼 수 있습니다.'
  jump(at)
}

function watchFrames() {
  if (pending || movie.paused || comparing) return
  const track = (frame) => {
    pending = 0
    if (movie.paused || comparing || movie.ended) return
    frame = Math.max(0, Math.min(last - 1, frame))
    if (!movie.seeking && at !== frame) paint(frame)
    watchFrames()
  }
  if (movie.requestVideoFrameCallback)
    pending = movie.requestVideoFrameCallback((_, { mediaTime }) => track(Math.round(mediaTime * fps)))
  else pending = requestAnimationFrame(() => track(Math.floor(movie.currentTime * fps)))
}

function playState() {
  const label = movie.paused ? '재생' : '일시 정지'
  el('play').setAttribute('aria-label', label)
  el('play').title = label
  el('play').textContent = movie.paused ? '▶' : 'Ⅱ'
}

async function togglePlayback() {
  if (comparing) return
  if (!movie.paused) {
    // The decoder may have advanced while the UI was waiting for the
    // last display callback. Freeze on the frame shown in the readout.
    jump(at)
    return
  }
  // After a direct seek into the final sample Chromium can already
  // report ended. Calling play() there silently jumps to zero. Present
  // the separate arrival plate before allowing a restart.
  if (at === last - 1) {
    jump(last)
    return
  }
  if (at === last) jump(0)
  try {
    playing = true
    await movie.play()
    watchFrames()
  } catch (e) {
    if (e.name !== 'AbortError') {
      playing = false
      el('message').hidden = false
    }
  }
}

movie.onpause = playState
movie.onplay = playState
movie.onended = () => {
  // A manual seek near the final sample may also emit 'ended'. It must
  // not change a paused user's choice or override a newer seek.
  if (!playing || !movie.ended) return
  stop()
  if (!comparing) paint(last)
}
movie.onerror = () => {
  el('message').hidden = false
  el('flight').disabled = true
  changeMode(true)
}

function selectDistance(event) {
  const rect = chart.getBoundingClientRect()
  const desired = ((event.clientX - rect.left) / rect.width) * total
  // Search only the available samples. Nearest in time is not necessarily
  // nearest in distance during the first and last seconds of the flight.
  const step = comparing ? stride : 1
  let left = 0
  let right = last
  while (right - left > step) {
    const mid = left + step * Math.floor((right - left) / (2 * step))
    if (rows[mid][0] < desired) left = mid
    else right = mid
  }
  jump(desired - rows[left][0] < rows[right][0] - desired ? left : right)
}

chart.onpointerdown = (event) => {
  if (!event.isPrimary || event.button !== 0) return
  chart.setPointerCapture(event.pointerId)
  selectDistance(event)
}
chart.onpointermove = (event) => {
  if (chart.hasPointerCapture(event.pointerId)) selectDistance(event)
}
seek.max = last
seek.oninput = () => jump(seek.valueAsNumber)
el('wipe').oninput = () => {
  el('split').style.setProperty('--x', el('wipe').value + '%')
  el('wipe').setAttribute('aria-valuetext', '원래 배치 ' + el('wipe').value + '%')
}
el('wipe').oninput()
el('back').onclick = () => jump(at - Number(seek.step))
el('next').onclick = () => jump(at + Number(seek.step))
el('speed').onchange = () => {
  movie.playbackRate = Number(el('speed').value)
}
el('compare').onclick = () => changeMode(true)
el('flight').onclick = () => changeMode(false)
el('play').onclick = movie.onclick = el('last').onclick = togglePlayback
el('visit').onclick = () => jump(marks[activeMark].frame)

document.addEventListener('keydown', (event) => {
  if (
    event.metaKey ||
    event.ctrlKey ||
    event.altKey ||
    document.querySelector('dialog[open]') ||
    event.target.closest('input,select')
  )
    return
  switch (event.key) {
    case 'Home':
      jump(0)
      break
    case 'End':
      jump(last)
      break
    case 'ArrowLeft':
    case 'ArrowDown':
      jump(at - Number(seek.step))
      break
    case 'ArrowRight':
    case 'ArrowUp':
      jump(at + Number(seek.step))
      break
    case ' ':
      if (comparing || event.target.closest('button,a')) return
      togglePlayback()
      break
    default:
      return
  }
  event.preventDefault()
})

function modal(id) {
  if (!movie.paused) jump(at)
  el(id).showModal()
}
el('source').onclick = () => modal('guide')
el('photo').onclick = () => {
  const p = photos[activeMark]
  el('photoName').textContent = marks[activeMark].label + ' · ' + p.serial
  el('print').src = jpeg(p.jpeg)
  el('print').alt = p.title
  el('caption').replaceChildren(...credit(activeMark))
  modal('loupe')
}
el('save').onclick = () => {
  modal('launch')
  el('seekTo').textContent = at
  const command = (name) => 'npm run player -- --open=./' + name + '.json --frame=' + at + ' --gate'
  el('runBase').textContent = command('crossing')
  el('runDetail').textContent = command('crossing-detail')
}
for (const close of document.querySelectorAll('[data-close]'))
  close.onclick = () => close.closest('dialog').close()

el('expand').hidden = !document.fullscreenEnabled
el('expand').onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen()
  else await el('deck').requestFullscreen()
}
document.onfullscreenchange = () => {
  const title = document.fullscreenElement ? '전체 화면 닫기' : '엔진 화면만 크게 보기'
  el('expand').title = title
  el('expand').setAttribute('aria-label', title)
}

el('cost').textContent =
  '가운데 32 km 정사각형 안에서 지형 삼각형 수가 ' +
  triangles[0].toLocaleString('ko') +
  '개에서 ' +
  triangles[1].toLocaleString('ko') +
  '개로 바뀝니다. 두 월드 모두 같은 80 km × 80 km 원경 자료를 사용합니다. ' +
  '원경의 삼각형은 이 수에서 제외했습니다.'
el('notice').textContent = notice
el('version').textContent = version
el('last').src = jpeg(plates[1].at(-1))
for (const [i, id] of ['baseFile', 'detailFile'].entries())
  el(id).href = 'data:application/json;charset=utf-8,' + encodeURIComponent(files[i])
const embedded = el('clip')
const available = embedded.textContent.trim().length > 0
if (available) {
  movie.src = 'data:video/mp4;base64,' + embedded.textContent.trim()
  el('method').hidden = false
  el('videoFile').hidden = false
  el('videoFile').href = movie.src
} else el('modes').hidden = true
embedded.remove()
el('data').remove()
function openFrame() {
  const match = /^#frame=(\d{1,4})$/.exec(location.hash)
  if (match && Number(match[1]) <= last) at = Number(match[1])
  else at = 0
  changeMode(!available || el('flight').disabled)
}
window.addEventListener('hashchange', openFrame)
openFrame()
