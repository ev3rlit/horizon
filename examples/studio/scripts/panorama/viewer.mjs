import { FlyCamera, clamp, rad } from '../../../../packages/engine/src/time.ts'
import { bearing, view } from './sphere.mjs'
import { newView } from './bookmark.mjs'

const el = (id) => document.getElementById(id)
const { stops, device, notices, size, version } = JSON.parse(el('assets').textContent)
el('assets').remove()
el('notices').textContent = notices
el('version').textContent = [size * 4 + ' × ' + size * 2, device, 'v' + version].join('  ·  ')
const canvas = el('view'),
  ctx = canvas.getContext('2d', { alpha: false })
const compass = el('compass').getContext('2d')
const buttons = stops.map(({ thumb, number, world, mark }, i) => {
  const button = document.createElement('button')
  const img = document.createElement('img')
  img.src = thumb
  img.alt = ''
  const span = document.createElement('span')
  const key = document.createElement('samp')
  key.textContent = number
  span.append(key, mark.label)
  button.append(img, span)
  button.title = world.name + ' · ' + mark.label
  button.onclick = () => select(i)
  el('strip').append(button)
  return button
})

let index = -1,
  revision = 0,
  source,
  small,
  screen,
  camera
let scheduled = 0,
  settle = 0,
  pointer,
  quiet
const clean = () => document.body.classList.contains('solo')
const update = () => {
  const { yaw, pitch, fov } = camera
  const heading = bearing(yaw)
  const angle = (n) => n.toFixed(1) + '°'
  el('heading').textContent = angle(heading).padStart(6, '0')
  el('pitch').textContent = (pitch >= 0 ? '+' : '') + angle((pitch * 180) / Math.PI)
  el('fov').textContent = angle(fov)
  el('out').disabled = fov >= 110
  el('in').disabled = fov <= 10
  compass.clearRect(0, 0, 680, 86)
  compass.textAlign = 'center'
  compass.font = '21px monospace'
  const legend = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  const start = Math.floor((heading - 50) / 5) * 5
  for (let deg = start; deg < heading + 50; deg += 5) {
    const p = Math.round(340 + 7.3 * (deg - heading))
    const d = (deg + 360) % 360
    const major = d % 15 === 0
    compass.fillStyle = major ? '#7a858c' : '#495058'
    compass.fillRect(p, major ? 39 : 45, 2, major ? 18 : 12)
    if (major && p > 19 && p < 661) {
      compass.fillStyle = d % 45 === 0 ? '#f4deb9' : '#a7afb4'
      compass.fillText(d % 45 === 0 ? legend[d / 45] : d + '°', p, 29)
    }
  }
  compass.fillStyle = '#f4b873'
  compass.beginPath()
  compass.moveTo(340, 60)
  compass.lineTo(330, 78)
  compass.lineTo(350, 78)
  compass.fill()
}

// While dragging, limit the number of CPU rays. Once the pointer rests
// always reproject from the original JPEG at the viewport's display size.
function draw(fast = false) {
  if (!source) return
  const width = Math.min(
    fast ? 816 : 2592,
    Math.max(12, 12 * Math.round((canvas.clientWidth * devicePixelRatio) / 12)),
  )
  if (!screen || screen.width !== width) {
    canvas.width = width
    canvas.height = (width * 5) / 12
    screen = ctx.createImageData(width, canvas.height)
  }
  view(fast ? small : source, screen, camera.yaw, camera.pitch, camera.fov, !fast)
  ctx.putImageData(screen, 0, 0)
  update()
}
function redraw(quick) {
  if (!source) return
  cancelAnimationFrame(scheduled)
  clearTimeout(settle)
  scheduled = requestAnimationFrame(() => draw(quick))
  if (quick) settle = setTimeout(() => draw(), 130)
}
function reveal() {
  el('surface').classList.remove('quiet')
  clearTimeout(quiet)
  if (clean()) quiet = setTimeout(() => el('surface').classList.add('quiet'), 1600)
}
function expand(active) {
  document.body.classList.toggle('solo', active)
  document.querySelector('header').inert = active
  for (const part of document.querySelectorAll('main > :not(#surface)')) part.inert = active
  if (active) canvas.focus({ preventScroll: true })
  reveal()
  redraw()
}
async function select(i) {
  const seq = ++revision
  index = (i + stops.length) % stops.length
  const { number, world, mark, photo, sphere } = stops[index]
  source = small = pointer = undefined
  el('loading').hidden = false
  el('loading').textContent = '파노라마를 준비하고 있습니다'
  el('surface').setAttribute('aria-busy', 'true')
  for (const b of buttons) b.removeAttribute('aria-current')
  buttons[index].setAttribute('aria-current', 'true')
  el('place').textContent =
    number + ' / ' + String(stops.length).padStart(2, '0') + '    ·    ' + world.name
  el('name').textContent = mark.label
  el('time').textContent = '#' + mark.frame
  el('position').textContent = 'X  Y  Z   ' + mark.eye.map((v) => v.toFixed(2)).join('  /  ') + '  m'
  el('compare').hidden = !photo
  for (const name of ['save', 'compare', 'jpeg', 'reset', 'in', 'out']) el(name).disabled = true
  if (!clean()) {
    const track = el('strip'),
      b = buttons[index]
    track.scrollLeft +=
      b.getBoundingClientRect().left -
      track.getBoundingClientRect().left -
      (track.clientWidth - b.clientWidth) / 2
  }
  try {
    const image = new Image()
    image.src = sphere
    await image.decode()
    if (seq !== revision) return
    const sheet = document.createElement('canvas')
    const raster = sheet.getContext('2d', { willReadFrequently: true })
    function pixels(width) {
      sheet.width = width
      sheet.height = width / 2
      raster.imageSmoothingQuality = 'high'
      raster.drawImage(image, 0, 0, width, width / 2)
      return raster.getImageData(0, 0, width, width / 2)
    }
    source = pixels(image.naturalWidth)
    small = image.naturalWidth > 3072 ? pixels(3072) : source
    sheet.width = sheet.height = 1
    image.removeAttribute('src')
    camera = new FlyCamera(mark)
    for (const name of ['save', 'compare', 'jpeg', 'reset']) el(name).disabled = false
    draw()
    el('loading').hidden = true
    el('surface').setAttribute('aria-busy', 'false')
  } catch {
    if (seq === revision)
      el('loading').textContent = '이 파노라마를 열 수 없습니다. 다른 지점을 선택해 주세요.'
  }
}

function zoom(delta) {
  if (!source) return
  camera.fov = clamp(camera.fov + delta, 10, 110)
  redraw(true)
}
function rotate(dx, dy) {
  if (!source) return
  camera.yaw += dx
  camera.pitch = clamp(camera.pitch + dy, -1.56, 1.56)
  redraw(true)
}
canvas.onpointerdown = (e) => {
  if (!source || e.button !== 0 || !e.isPrimary) return
  canvas.setPointerCapture(e.pointerId)
  pointer = { id: e.pointerId, x: e.clientX, y: e.clientY }
}
canvas.onpointermove = (e) => {
  reveal()
  if (!pointer || pointer.id !== e.pointerId) return
  const scale = (2 * Math.tan(rad(camera.fov) * 0.5)) / canvas.clientHeight
  rotate((pointer.x - e.clientX) * scale, (e.clientY - pointer.y) * scale)
  pointer.x = e.clientX
  pointer.y = e.clientY
}
canvas.onlostpointercapture = () => {
  pointer = undefined
  redraw()
}
canvas.ondblclick = () => expand(!clean())
canvas.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey || e.metaKey || !source) return
    e.preventDefault()
    zoom(2 * Math.sign(e.deltaY))
  },
  { passive: false },
)
el('reset').onclick = () => {
  camera = new FlyCamera(stops[index].mark)
  redraw()
}
el('out').onclick = () => zoom(2)
el('in').onclick = () => zoom(-2)
el('expand').onclick = () => expand(true)
el('leave').onclick = () => expand(false)
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => b.closest('dialog').close()
el('guide').onclick = () => el('info').showModal()

function download(filename, url) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
}
el('jpeg').onclick = () => download('Everlight-360-' + stops[index].number + '.jpg', stops[index].sphere)
el('save').onclick = () => {
  const { world, mark, number } = stops[index]
  el('command').textContent = ''
  try {
    const { text, id } = newView(world, mark, camera)
    const filename = 'Everlight-panorama-' + number + '.json'
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
    download(filename, url)
    setTimeout(() => URL.revokeObjectURL(url), 60000)
    el('result').textContent =
      filename +
      ' 파일에 ' +
      id +
      ' 시점을 추가했습니다. 내려받은 파일을 빌드한 저장소 루트에 두고 아래 두 명령 중 하나로 여세요. 파일명을 바꿨다면 명령에도 반영하세요.'
    const args = ' -- --open=./' + filename + ' --bookmark=' + id + ' --gate'
    el('command').textContent = 'npm run player' + args + '\n' + 'npm start' + args
  } catch (error) {
    el('result').textContent = error.message
  }
  el('saved').showModal()
}
el('compare').onclick = () => {
  const { photo, world, mark } = stops[index]
  if (!photo || !source) return
  draw()
  el('frame').src = canvas.toDataURL()
  el('photo').src = photo.image
  el('subject').textContent = photo.serial.toUpperCase() + '  ·  ' + photo.group.title
  el('source').textContent = photo.title
  el('source').href = photo.file
  el('by').textContent = ' · ' + (photo.attribution || photo.author) + ' · '
  el('license').textContent = photo.license
  el('license').href = photo.licenseURL
  el('shot').textContent = [
    world.name,
    mark.label,
    el('time').textContent,
    el('heading').textContent,
    '세로 화각 ' + el('fov').textContent,
  ].join('  ·  ')
  el('note').textContent = photo.group.observation + ' ' + photo.group.method
  el('reference').showModal()
}
window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.ctrlKey || e.metaKey || e.altKey) return
  const k = e.key.toLowerCase()
  if (k === 'escape' && clean()) expand(false)
  else if (k === 'f' && !e.repeat) expand(!clean())
  else if (/^[1-9]$/.test(k) && Number(k) <= stops.length && !e.repeat) select(Number(k) - 1)
  else if (k === 'pageup' || k === 'pagedown') select(index + (k === 'pageup' ? -1 : 1))
  else if (!source) return
  else if (k.startsWith('arrow')) {
    const increment = rad(e.shiftKey ? 10 : 2)
    rotate(
      (Number(k === 'arrowright') - Number(k === 'arrowleft')) * increment,
      (Number(k === 'arrowup') - Number(k === 'arrowdown')) * increment,
    )
  } else if (k === '-' || k === '+' || k === '=') zoom(k === '-' ? 2 : -2)
  else if (k === 'r') el('reset').click()
  else if (k === 'c' && !e.repeat) el('compare').click()
  else if (k === 's' && !e.repeat) el('save').click()
  else return
  e.preventDefault()
})
window.addEventListener('resize', () => redraw())
function openStop() {
  const i = stops.findIndex(({ number }) => location.hash === '#' + number)
  select(i < 0 ? 0 : i)
}
window.addEventListener('hashchange', openStop)
openStop()
