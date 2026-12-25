import { DeformationField, type Brush } from '../../../packages/terrain-deformation/src/index'
import { projection, renderer } from './render'
import { instruments } from './composition'
import { brushes, cellSize } from '../../../works/contacts'
import { milliseconds, seconds } from '../../../packages/engine/src/composition/dsl'

const canvas = document.querySelector('canvas')!
const notice = document.querySelector<HTMLElement>('#notice')!
const force = document.querySelector<HTMLInputElement>('#force')!
const clock = document.querySelector<HTMLOutputElement>('#clock')!
const play = document.querySelector<HTMLButtonElement>('#play')!
const help = document.querySelector<HTMLElement>('#help')!
const captions = document.querySelector<HTMLElement>('.labels')!
const names = ['눈', '진흙', '모래']
const materials = ['snow', 'mud', 'sand'] as const
const lab = instruments()
lab.force(force.valueAsNumber)
const frameLimit = milliseconds(100)
const fields = materials.map((material, i) => {
  captions.insertAdjacentHTML(
    'beforeend',
    `<article>
    <h2>${names[i]}<small>${material.toUpperCase()}</small></h2>
    <div class="values">
      <span class="value">침하 깊이<output aria-label="${names[i]} 침하 깊이 (mm)">0.0</output></span>
      <span class="rate">압축도 <output aria-label="${names[i]} 압축도">0%</output><span class="meter"><i></i></span></span>
    </div>
  </article>`,
  )
  return new DeformationField({ material, cellSize })
})
const gauges = Array.from(captions.querySelectorAll('article'), (panel) => ({
  depth: panel.querySelector<HTMLOutputElement>('.value output')!,
  rate: panel.querySelector<HTMLOutputElement>('.rate output')!,
  meter: panel.querySelector('i')!,
}))

type Point = { x: number; z: number }
const modes = [
  help.textContent!,
  '파란색은 침하, 주황색은 융기입니다. 등고선 간격은 10 mm입니다.',
  '밝은 노란색에 가까울수록 더 강하게 압축된 지점입니다.',
  '법선은 변형된 높이의 가로·세로 기울기를 나타냅니다.',
]
let tool: Brush = 'boot',
  mode = 0,
  low = false,
  playing = false,
  elapsed = 0
let foot: 'left' | 'right' = 'left'
let showingExample = false
let measurement = ''
let cursor: Point | undefined
let probe: Point = { x: 0, z: 0 }
let display: Awaited<ReturnType<typeof renderer>> | undefined
let frame = 0,
  last = 0
function update() {
  if (!frame) frame = requestAnimationFrame(draw)
}
function draw(now: number) {
  frame = 0
  if (!display) return
  if (playing) {
    if (last) advance(Math.min(frameLimit, (now - last) / 1000))
    last = now
    update()
  }
  if (drag) {
    if (now > drag.loadedUntil) {
      const duration = Math.min(frameLimit, (now - drag.loadedUntil) / 1000)
      mark(drag.last, drag.yaw, undefined, duration)
      drag.loadedUntil = now
    }
    update()
  }
  clock.value = elapsed.toFixed(1) + ' s'
  const hint = mode === 0 ? modes[0] + measurement : modes[mode]
  if (help.textContent !== hint) help.textContent = hint
  fields.forEach((f, i) => {
    const sample = f.sample(probe.x, probe.z),
      gauge = gauges[i]
    gauge.depth.value = Math.max(0, -1000 * sample.displacement).toFixed(1)
    gauge.rate.value = Math.round(sample.compaction * 100) + '%'
    gauge.meter.style.transform = 'scaleX(' + sample.compaction + ')'
  })
  display.draw(mode, low, cursor)
}
function advance(seconds: number) {
  for (const f of fields) f.advance(seconds)
  elapsed += seconds
}
function playback(enabled: boolean) {
  playing = enabled
  last = 0
  play.setAttribute('aria-pressed', String(playing))
  play.querySelector('span')!.textContent = playing ? '일시 정지' : '복원 재생'
  play.querySelector('path')!.setAttribute('d', playing ? 'M8 5v14M16 5v14' : 'M6 4v16l13-8z')
  update()
}
function clear() {
  playback(false)
  drag = undefined
  foot = 'left'
  showingExample = false
  measurement = ''
  for (const f of fields) f.clear()
  elapsed = 0
  cursor = undefined
}

function mark(p: Point, yaw = 0, from?: Point, hold?: number) {
  showingExample = false
  const brush = lab.tool(tool)
  const contact = brush.contact({ x: p.x, z: p.z, from, yaw, foot }, hold)
  for (const f of fields) f.apply(contact)
  // The sole's centre is in the arch. Probe the same heel point in each material.
  probe = { x: p.x - Math.sin(yaw) * brush.offset, z: p.z - Math.cos(yaw) * brush.offset }
  measurement =
    tool === 'boot'
      ? ' 수치는 마지막 발자국의 뒤꿈치 기준입니다.'
      : ' 수치는 마지막 접촉점의 중심 기준입니다.'
  update()
}

function example() {
  clear()
  for (const point of lab.tool(tool).examples) {
    foot = point.foot
    mark(point, point.yaw, point.from)
    if (point.from) {
      probe = { x: (point.from.x + point.x) / 2, z: (point.from.z + point.z) / 2 }
      measurement = ' 수치는 타이어 궤적의 중간 지점 기준입니다.'
    }
  }
  showingExample = true
}
function buttons(id: string, select: (i: number) => void) {
  const options = document.querySelectorAll<HTMLButtonElement>('#' + id + ' button')
  options.forEach(
    (option, index) =>
      (option.onclick = () => {
        options.forEach((b) => b.setAttribute('aria-pressed', String(b === option)))
        select(index)
        update()
      }),
  )
}
buttons('tools', (i) => {
  tool = brushes[i]
  if (showingExample) example()
})
buttons('modes', (i) => {
  mode = i
})
const angleButton = document.querySelector<HTMLButtonElement>('#angle')!
angleButton.onclick = () => {
  low = !low
  angleButton.setAttribute('aria-pressed', String(low))
  update()
}
force.oninput = () => {
  lab.force(force.valueAsNumber)
  document.querySelector<HTMLOutputElement>('#forceValue')!.value =
    Number(force.value).toLocaleString('ko-KR') + ' N'
  if (showingExample) example()
}
play.onclick = () => playback(!playing)
document.querySelector<HTMLButtonElement>('#skip')!.onclick = () => {
  advance(seconds(10))
  update()
}
document.querySelector<HTMLButtonElement>('#clear')!.onclick = clear
document.querySelector<HTMLButtonElement>('#example')!.onclick = example

let drag: { id: number; panel: number; last: Point; yaw: number; loadedUntil: number } | undefined
function point(e: PointerEvent) {
  const rect = canvas.getBoundingClientRect()
  const { width, height, sine } = projection(canvas, low)
  const u = (3 * (e.clientX - rect.left)) / rect.width
  const panel = drag?.panel ?? Math.min(2, Math.floor(u))
  const limit = (n: number, r: number) => Math.max(-r, Math.min(r, n))
  const x = limit((u - panel - 0.5) * width, Math.min(width / 2, 1.02))
  const z = limit(((0.5 - (e.clientY - rect.top) / rect.height) * height) / sine, 1.02)
  return { x, z, panel }
}
canvas.onpointerdown = (e) => {
  if (e.button !== 0 || drag || !display) return
  canvas.setPointerCapture(e.pointerId)
  const { x, z, panel } = point(e)
  cursor = { x, z }
  drag = {
    id: e.pointerId,
    panel,
    last: cursor,
    yaw: 0,
    loadedUntil: performance.now() + 1000 * lab.tool(tool).dwell,
  }
  mark(cursor)
}
canvas.onpointermove = (e) => {
  if (drag && e.pointerId !== drag.id) return
  const { x, z } = point(e)
  cursor = { x, z }
  update()
  if (!drag) return
  const dx = x - drag.last.x,
    dz = z - drag.last.z,
    distance = Math.hypot(dx, dz)
  const angle = Math.atan2(dx, dz)
  const brush = lab.tool(tool)
  if (brush.stride > 0) {
    for (let i = 0; i < Math.floor(distance / brush.stride); i++) {
      drag.last = {
        x: drag.last.x + (dx * brush.stride) / distance,
        z: drag.last.z + (dz * brush.stride) / distance,
      }
      foot = foot === 'left' ? 'right' : 'left'
      drag.yaw = angle
      drag.loadedUntil = performance.now() + 1000 * brush.dwell
      mark(drag.last, angle)
    }
  } else if (distance > cellSize / 2) {
    mark(cursor, angle, drag.last)
    drag.last = cursor
    drag.yaw = angle
    drag.loadedUntil = performance.now() + 1000 * frameLimit
  }
}
canvas.onlostpointercapture = () => {
  if (tool === 'boot') foot = foot === 'left' ? 'right' : 'left'
  drag = undefined
  cursor = undefined
  update()
}
canvas.onpointerleave = () => {
  if (!drag) {
    cursor = undefined
    update()
  }
}
canvas.onblur = () => {
  cursor = undefined
  update()
}
canvas.onkeydown = (e) => {
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Enter'].includes(e.code)) return
  e.preventDefault()
  cursor ??= { x: 0, z: 0 }
  const { width, height, sine } = projection(canvas, low)
  const dx = Number(e.code === 'ArrowRight') - Number(e.code === 'ArrowLeft')
  const dz = Number(e.code === 'ArrowUp') - Number(e.code === 'ArrowDown')
  const rx = Math.min(width * 0.44, 0.94),
    rz = Math.min((height * 0.41) / sine, 0.94)
  cursor = {
    x: Math.max(-rx, Math.min(rx, cursor.x + dx * 0.04)),
    z: Math.max(-rz, Math.min(rz, cursor.z + dz * 0.04)),
  }
  if (!dx && !dz) {
    mark(cursor)
    if (tool === 'boot') foot = foot === 'left' ? 'right' : 'left'
  }
  update()
}

function fail(message: string) {
  playback(false)
  display = undefined
  notice.textContent = message
  notice.hidden = false
  console.error(message)
}
renderer(canvas, fields, fail)
  .then((view) => {
    display = view
    notice.hidden = true
    example()
    new ResizeObserver(update).observe(canvas)
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) {
        view.destroy()
        display = undefined
      }
    })
  })
  .catch((error) => fail(String(error)))
