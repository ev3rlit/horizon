// Run after examples/studio/tests/matterhorn-rocks.mjs --materials. Use the original PNGs
// for the interactive wipe and crop the same pixels in each comparison.
import { chromium } from 'playwright'
import { readFile, writeFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'
import { measureRGB } from '../../../tests/pixels.mjs'

const adaptive = process.argv.includes('--adaptive')
const suite = adaptive ? 'adaptive' : 'materials'
const dir = process.env.OUT ?? join('artifacts/matterhorn/pass', suite)
const read = (name) => readFile(join(dir, name))
const { config, report } = JSON.parse(await read('report.json'))
const { runs } = JSON.parse(await read('runs.json'))
assert.ok(config.materials && !config.quick && config.width === 1280 && config.height === 720)
const views = [
  ['grain', '30cm', 620, 379, 1],
  ['ledge', '2m', 680, 408, 1],
  ['turn', '10m', 565, 364, 1],
  ['ridge', '50m', 604, 364, 3],
  ['aerial', '200m', 644, 362, 7],
]
assert.equal(!!config.adaptive, adaptive)
const modes = adaptive ? ['virtual', 'auto', 'multiscale'] : ['virtual', 'multiscale', 'low']
const names = adaptive
  ? ['고해상도 고정', '거리별 자동 전환', '다중 스케일 고정']
  : ['기존 재질', '다중 스케일', '512px 단순 축소']
for (const run of runs) {
  assert.deepEqual(run.bookmarks, runs[0].bookmarks)
  assert.deepEqual(run.camera, runs[0].camera)
  assert.equal(run.device.api, 'WebGPU')
  assert.equal(run.device.software, false)
}
for (const [id] of views) {
  const base = await read('virtual-' + id + '.png')
  for (const mode of modes.slice(1)) {
    const row = report[mode][id]
    assert.deepEqual(row.diff, measureRGB(base, await read(mode + '-' + id + '.png')))
    assert.equal(row.affected.pixels, report.multiscale[id].affected.pixels)
    assert.equal(row.triangles, report.virtual[id].triangles)
    assert.equal(row.allocated, report.virtual[id].allocated)
  }
  for (const mode of modes.filter((m) => m !== 'low')) assert.equal(report[mode][id].elapsed.n, 72)
}
const assets = { virtual: 0, multiscale: 0 }
for (const name of ['coastal_cliff_04', 'coast_land_rocks_02']) {
  for (const suffix of ['color.jpg', 'normal.jpg', 'arm.jpg'])
    assets.virtual += (await stat('examples/studio/assets/virtual/' + name + '-' + suffix)).size
  for (const suffix of ['base.png', 'surface.rgba.bin', 'detail.r8.bin'])
    assets.multiscale += (
      await stat('examples/studio/assets/virtual/multiscale/' + name + '-' + suffix)
    ).size
}
// Time weight the displayed allocation, including the last partial interval.
function playbackStats({ frames, duration }) {
  let integral = 0,
    peak = 0
  const transitions = []
  for (const [i, frame] of frames.entries()) {
    const [ms, , , , bytes, ...tiers] = frame
    const interval = (frames[i + 1]?.[0] ?? duration) - ms
    integral += interval * bytes
    peak = Math.max(peak, bytes)
    if (i === 0 || tiers.some((v, j) => v !== frames[i - 1][j + 5])) {
      transitions.push({
        ms: +ms.toFixed(1),
        tiers,
        textureMiB: +(bytes / 2 ** 20).toFixed(2),
        nextIntervalMs: +interval.toFixed(1),
      })
    }
  }
  return {
    meanMiB: +(integral / (duration - frames[0][0]) / 2 ** 20).toFixed(2),
    peakMiB: +(peak / 2 ** 20).toFixed(2),
    maxIntervalMs: +Math.max(...frames.map((f) => f[1])).toFixed(1),
    transitions,
  }
}
function arrival(trace) {
  const published = trace.find((t) => t.tiers.every((tier, i) => tier === t.targets[i]))
  assert.ok(published)
  return {
    ms: +published.ms.toFixed(1),
    tiers: published.tiers,
    textureMiB: +(published.bytes / 2 ** 20).toFixed(2),
  }
}
const summary = {
  ...config,
  device: runs[0].device,
  assetsBytes: assets,
  cold: adaptive ? JSON.parse(await read('residency.json')) : undefined,
  report,
  trials: runs.map((r) => ({
    mode: r.mode,
    playback: adaptive && r.playback ? playbackStats(r.playback) : undefined,
    arrivals:
      r.mode === 'auto'
        ? {
            toMiddle: arrival(r.shots.turn.transitions),
            toFar: arrival(r.shots.ridge.transitions),
            returnNear: arrival(r.shots.grain.returnTrace),
          }
        : undefined,
    firstMs: r.firstMs,
    readyMs: r.readyMs,
    maxRepeatError: Math.max(...Object.values(r.shots).map((s) => s.repeatDiff?.max ?? 0)),
    returnError: r.shots.grain.returnDiff.max,
    medians: Object.fromEntries(
      views.map(([id]) => {
        const times = r.shots[id].records.map((t) => t[0]).sort((a, b) => a - b)
        return [id, times.length ? +(0.5 * (times[17] + times[18])).toFixed(3) : null]
      }),
    ),
  })),
}
function memoryChart() {
  const phases = summary.trials
    .find((t) => t.mode === 'auto')
    .playback.transitions.filter((step, i, a) => !i || step.textureMiB !== a[i - 1].textureMiB)
  const x = (ms) => 104 + ms * 0.037
  const y = (mb) => 312 - (mb - 240)
  const path =
    phases
      .map(({ ms, textureMiB }, i) => (i ? 'H' : 'M') + x(ms) + (i ? 'V' : ' ') + y(textureMiB))
      .join('') +
    'H' +
    x(30000)
  const labels = phases
    .map(({ ms, textureMiB }, i) => {
      const width = (phases[i + 1]?.ms ?? 30000) - ms
      return width < 2000
        ? ''
        : '<text x="' +
            x(ms + width / 2) +
            '" y="' +
            (y(textureMiB) - 13) +
            '" fill="#93e6d1" text-anchor="middle">' +
            textureMiB.toFixed(1) +
            ' MiB</text>'
    })
    .join('')
  const axes = [0, 5, 10, 15, 20, 25, 30]
    .map(
      (t) =>
        '<path d="M' +
        x(t * 1000) +
        ' 75V312" stroke="#354548"/><text x="' +
        x(t * 1000) +
        '" y="339" text-anchor="middle">' +
        t +
        '초</text>',
    )
    .join('')
  const grid = [250, 300, 350, 400, 450]
    .map(
      (m) =>
        '<path d="M104 ' +
        y(m) +
        'H1214" stroke="#354548"/><text x="88" y="' +
        (y(m) + 5) +
        '" text-anchor="end">' +
        m +
        '</text>',
    )
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 365" role="img" aria-label="30초 재생 중 장면 텍스처 추적량" fill="#d0dddd" font-family="system-ui, sans-serif" font-size="16">
  <rect width="1280" height="365" fill="#101719"/>
  <text x="34" y="36" font-size="21" font-weight="bold">장면 텍스처 · MiB</text>
  <text x="1214" y="36" text-anchor="end">마터호른 고갯길　/　30cm → 200m　/　자동 전환 1회차</text>
  ${grid}${axes}
  <path d="${path}V312H104Z" fill="#82dac2" opacity=".08"/>
  <path d="${path}" fill="none" stroke="#82dac2" stroke-width="3"/>
  ${labels}</svg>`
}
const chart = adaptive ? memoryChart() : ''
if (adaptive) await writeFile('docs/stills/matterhorn-adaptive-memory.svg', chart)
await writeFile(
  'docs/measurements/matterhorn-' + suite + '.json',
  JSON.stringify(summary, null, 2) + '\n',
)

const plate = views
  .map(
    ([id, label, x, y, k]) => `
  <div class="tag"><strong>${label}</strong>${k}×</div>
  ${modes
    .map(
      (mode) => `<div class="crop"><img src="${mode}-${id}.png" alt="${label}"
    style="width:${1280 * k}px;left:${194 - x * k}px;top:${109 - y * k}px"></div>`,
    )
    .join('')}`,
  )
  .join('')
const buttons = views
  .map(([id, label]) => '<button data-view="' + id + '">' + label + '</button>')
  .join('')
const html = `<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>마터호른 고갯길 · 암반 재질 비교</title>
<style>
*{box-sizing:border-box}body{background:#101719;color:#f2f4ed;font:16px/1.5 system-ui,sans-serif;margin:0 auto;max-width:1320px;padding:20px}
h1{font-size:24px;margin:8px 0 14px}button,select{background:#253134;border:0;border-radius:5px;color:inherit;padding:9px 14px;font:inherit;cursor:pointer}
nav{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}button[aria-pressed=true]{color:#0c2323;background:#92dfcc}
select{margin-left:auto}.frame{position:relative;aspect-ratio:16/9;--split:50%}.frame img{position:absolute;width:100%;inset:0}
#left{clip-path:inset(0 calc(100% - var(--split)) 0 0)}.frame:after{position:absolute;left:var(--split);height:100%;width:2px;background:white;content:"";pointer-events:none}
.frame span{position:absolute;top:12px;padding:5px 10px;background:#101719dc;font-weight:600;border-radius:4px}
#split{cursor:ew-resize;position:absolute;inset:0;opacity:0;width:100%;height:100%;margin:0}.frame:focus-within{outline:2px solid #92dfcc}
p{color:#bbcfce}section{overflow:auto}#plate{display:grid;grid-template-columns:84px repeat(3,388px);gap:6px;width:1280px;padding:7px;background:#101719}
h2{font-size:18px;margin:10px 0;text-align:center}.crop{overflow:hidden;position:relative;height:218px}.crop img{position:absolute;image-rendering:pixelated}
.tag{display:flex;align-items:center;justify-content:center;flex-direction:column;color:#92dfcc}.tag strong{font-size:19px;color:white}
</style>
<h1>마터호른 고갯길 · 암반 재질 비교</h1>
<nav>${buttons}<select aria-label="오른쪽 재질">${modes
  .slice(1)
  .map((mode, i) => '<option value="' + mode + '">' + names[i + 1] + '</option>')
  .join('')}</select></nav>
<div class="frame"><img id="right" alt="비교 화면"><img id="left" alt="기존 화면">
<span style="left:12px">기존 재질</span><span id="label" style="right:12px"></span>
<input id="split" type="range" min="0" max="100" value="50" aria-label="기존 재질 표시 비율"></div>
<p id="stats"></p><p>가운데 선을 좌우로 움직여 같은 위치의 원본 PNG를 비교하세요. 아래는 거리별로 같은 부분을 잘라낸 화면입니다.</p>
${chart}<section><div id="plate"><div></div>${names.map((n) => '<h2>' + n + '</h2>').join('')}${plate}</div></section>
<script>
const data=${JSON.stringify(report)}, get=id=>document.getElementById(id)
const buttons=document.querySelectorAll('button'), select=document.querySelector('select')
let view='grain'
function render(){
  for (const b of buttons) b.setAttribute('aria-pressed',String(b.dataset.view===view))
  get('left').src='virtual-'+view+'.png'
  get('right').src=select.value+'-'+view+'.png'
  get('label').textContent=select.selectedOptions[0].text
  const row=data[select.value][view]
  get('stats').textContent='암반 영역 평균 RGB 차이 '+row.affected.mean+' / 255　·　장면 텍스처 '+data.virtual[view].texturesMiB[0].toFixed(1)+' → '+row.texturesMiB[0].toFixed(1)+' MiB'+(row.elapsed?'　·　프레임 중앙값 '+data.virtual[view].elapsed.median+' → '+row.elapsed.median+' ms':'')
}
for (const b of buttons) b.onclick=()=>{view=b.dataset.view;render()}
select.onchange=render
get('split').oninput=e=>document.querySelector('.frame').style.setProperty('--split',e.target.value+'%')
render()
</script></html>`
const file = resolve(dir, 'index.html')
await writeFile(file, html)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
try {
  const page = await browser.newPage({ viewport: { width: 1320, height: 960 } })
  await page.goto(pathToFileURL(file).href)
  for (const [id] of views) {
    await page.click('[data-view="' + id + '"]')
    await page.selectOption('select', modes[2])
    await page.selectOption('select', modes[1])
    await page.evaluate(() => Promise.all([...document.images].map((img) => img.decode())))
    assert.equal(await page.locator('#right').getAttribute('src'), modes[1] + '-' + id + '.png')
  }
  await page.locator('#plate').screenshot({ path: 'docs/stills/matterhorn-' + suite + '.png' })
} finally {
  await browser.close()
}
