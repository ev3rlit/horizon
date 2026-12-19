const el = (id) => document.getElementById(id)
const video = document.querySelector('video')
const { width, height, fps, count, shots, version, worlds } = JSON.parse(el('data').textContent)
const frames = count * shots.length
const svg = document.querySelector('#marks svg')
const play = el('play'),
  slider = el('time')
const pad = (i, n = 2) => String(i).padStart(n, '0')
const meters = (v) => (v < 1000 ? v.toFixed(2) + ' m' : (v / 1000).toFixed(3) + ' km')
const jumpTo = (i) => Math.min(frames - 1, Math.max(0, i))
let index = -1
const tabs = shots.map(({ label }, i) => {
  const button = document.createElement('button')
  const number = document.createElement('i')
  number.textContent = pad(i + 1)
  button.append(number, label)
  button.onclick = () => seek(i * count)
  el('shots').append(button)
  return button
})
const marks = ['#ffc180', '#87e3fa', '#f8faff'].map((color, i) => {
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline')
  for (const [name, value] of Object.entries({
    stroke: color,
    fill: 'none',
    'stroke-width': '2.5',
    'stroke-linecap': 'round',
  }))
    line.setAttribute(name, value)
  svg.append(line)
  const pin = document.createElement('div')
  pin.className = 'pin'
  pin.style.color = color
  const tag = document.createElement('b')
  tag.textContent = 'ABC'[i]
  pin.append(tag)
  el('marks').append(pin)
  const row = el('figures').insertRow()
  const key = row.insertCell()
  key.append(tag.cloneNode(true))
  key.style.color = color
  return { line, pin, range: row.insertCell(), actual: row.insertCell(), shift: row.insertCell() }
})
function file(at) {
  const shot = shots[Math.floor(at / count)],
    local = at % count,
    frame = shot.first + local
  const name = 'Everlight-' + shot.id + '-' + pad(frame, 3) + '.json'
  const id = shot.frames[local].mark.id
  return { shot, local, frame, name, id }
}
function draw(next) {
  const at = jumpTo(next)
  if (at === index) return
  index = at
  const { shot, local, frame, name, id } = file(at)
  const { travel, fov, clearance, pins } = shot.frames[local]
  const selected = Math.floor(at / count)
  for (const [k, t] of tabs.entries()) t.setAttribute('aria-pressed', String(k === selected))
  el('frame').textContent = '#' + pad(frame, 3)
  el('name').textContent = shot.name
  el('timecode').textContent =
    '월드 ' +
    pad(Math.floor(frame / fps / 60)) +
    ':' +
    pad(Math.floor(frame / fps) % 60) +
    ':' +
    pad(frame % fps)
  slider.value = String(at)
  slider.setAttribute('aria-valuetext', shot.label + ' ' + frame + '프레임')
  el('fov').textContent = fov.toFixed(2) + '°'
  el('travel').textContent = meters(travel)
  el('clearance').textContent = meters(clearance)
  pins.forEach(({ xy, range, actual, shift }, i) => {
    const m = marks[i]
    m.line.setAttribute(
      'points',
      shot.frames
        .slice(0, local + 1)
        .map((f) => f.pins[i].xy.join(','))
        .join(' '),
    )
    m.pin.style.left = (xy[0] / width) * 100 + '%'
    m.pin.style.top = (xy[1] / height) * 100 + '%'
    m.range.textContent = meters(range)
    m.actual.textContent = actual.toFixed(2) + ' px'
    m.shift.textContent = shift.toFixed(2) + ' px'
  })
  el('command').textContent = 'npm run player -- --open=./' + name + ' --bookmark=' + id + ' --gate'
}
function seek(at) {
  video.pause()
  at = jumpTo(at)
  // A second seek into the last sample can advance Chromium to duration.
  if (index === at && jumpTo(Math.floor(video.currentTime * fps)) === at) return
  // Avoid seeking exactly to a sample boundary in a rounded media clock.
  video.currentTime = (at + 0.25) / fps
  draw(at)
}
function toggle() {
  if (!video.paused) return video.pause()
  if (video.ended) seek(0)
  video.play().catch((error) => {
    if (error.name !== 'AbortError') el('error').hidden = false
  })
}
function label() {
  const name = video.paused ? '재생' : '정지'
  play.textContent = name
  play.setAttribute('aria-label', name)
}
function trace() {
  const active = el('marks').hidden
  el('pins').setAttribute('aria-pressed', String(active))
  el('marks').hidden = !active
}
function save() {
  video.pause()
  const { shot, local, name } = file(index)
  const { mark } = shot.frames[local]
  const world = worlds[shot.id]
  const text =
    JSON.stringify({ ...world, bookmarks: [...(world.bookmarks ?? []), mark] }, null, 2) + '\n'
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
play.onclick = toggle
el('screen').onclick = toggle
el('prev').onclick = () => seek(index - 1)
el('next').onclick = () => seek(index + 1)
el('pins').onclick = trace
el('world').onclick = save
el('rate').onchange = () => {
  video.playbackRate = Number(el('rate').value)
}
slider.min = '0'
slider.max = String(frames - 1)
slider.oninput = () => seek(Number(slider.value))
document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLSelectElement) return
  if (e.code === 'Space') {
    if (e.target.closest('button,a,summary')) return
    toggle()
  } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
    seek(index + (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? fps : 1))
  else if (/^[1-4]$/.test(e.key)) seek((Number(e.key) - 1) * count)
  else if (e.code === 'KeyM') trace()
  else return
  e.preventDefault()
})
video.onplay = label
video.onpause = label
video.onended = () => {
  draw(frames - 1)
  label()
}
video.onerror = () => {
  el('error').hidden = false
}
video.onloadedmetadata = () => {
  slider.disabled = false
  const n = Number(location.hash.slice(1))
  if (Number.isSafeInteger(n) && n > 0 && n <= shots.length) seek((n - 1) * count)
}
video.onseeked = () => {
  if (video.paused) draw(Math.floor(video.currentTime * fps + 1e-5))
}
if ('requestVideoFrameCallback' in video) {
  const tick = (_, m) => {
    if (!video.seeking && !video.paused) draw(Math.round(m.mediaTime * fps))
    video.requestVideoFrameCallback(tick)
  }
  video.requestVideoFrameCallback(tick)
} else {
  const tick = () => {
    if (!video.seeking && !video.paused) draw(Math.floor(video.currentTime * fps))
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
slider.disabled = true
el('version').textContent = 'v' + version
label()
draw(0)
video.src = 'data:video/mp4;base64,' + el('movie').textContent.trim()
el('save').href = video.src
