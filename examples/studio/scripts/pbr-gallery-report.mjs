import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { measureRGB } from '../../../tests/pixels.mjs'

const plain = process.argv.includes('--plain')
const out = 'artifacts/pbr/' + (plain ? 'plain' : 'results') + '/'
const read = async (name) => JSON.parse(await readFile(out + name + '.json', 'utf8'))
const { browser, runs } = await read('runs')
const assets = await read('../index')
assert.deepEqual(assets, JSON.parse(await readFile('docs/measurements/pbr-assets.json', 'utf8')))
for (const key of [(a) => a.mesh, ...[0, 1, 2].map((i) => (a) => a.maps[i])])
  assert.equal(new Set(assets.map(key)).size, 216)
assert.deepEqual(
  runs.map((r) => r.limit),
  plain ? [0, 384, 384, 0] : [0, 384, 192, 192, 384, 0],
)
const mean = (a) => a.reduce((n, y) => n + y, 0) / a.length
const quantile = (a, p) => [...a].sort((x, y) => x - y)[Math.ceil(p * a.length) - 1]
const median = (a) => mean([quantile(a, 0.5), quantile(a, 0.5 + 0.5 / a.length)])
const trace = await read('trace-0')
const motion = []
for (const [i, r] of runs.entries()) {
  const rows = await read('trace-' + i)
  assert.equal(rows.length, 360)
  assert.equal(r.setup.maps, 648)
  assert.equal(r.setup.count, 216)
  assert.ok(r.motion.after < 0.01)
  for (const [j, s] of [...rows, ...r.shots].entries()) {
    const ref = j < 360 ? trace[j] : runs[0].shots[j - 360]
    assert.equal(s.faces, ref.faces)
    assert.equal(s.calls, ref.calls)
    if (r.limit) assert.ok(s.reserved <= r.limit && s.mem <= r.limit)
  }
  const events = []
  for (let j = 1; j < rows.length; j++) {
    const row = rows[j]
    for (const id of row.demand) {
      if (rows[j - 1].demand.includes(id)) continue
      const done = rows.slice(j).find((s) => s.complete.includes(id) || !s.demand.includes(id))
      events.push({
        frame: j,
        id,
        ready: row.ready.includes(id),
        delay: done?.complete.includes(id) ? done.t + done.ms - row.t - row.ms : null,
      })
    }
  }
  motion.push({
    limit: r.limit,
    frames: rows.length,
    median: median(rows.map((s) => s.ms)),
    p95: quantile(
      rows.map((s) => s.ms),
      0.95,
    ),
    mean: mean(rows.map((s) => s.ms)),
    over16: rows.filter((s) => s.ms > 1000 / 60).length,
    averageMiB: mean(rows.map((s) => s.mem)),
    peakMiB: r.motion.peak,
    maxReservedMiB: r.motion.stats?.peak / 2 ** 20 || null,
    afterMiB: r.motion.after,
    blockedFrames: rows.filter((s) => s.waiting).length,
    deniedFrames: rows.filter((s) => s.denied).length,
    jumps: r.shots.slice(1).map((s) => s.delay),
    events,
  })
}
const quality = []
for (const [i, { mark }] of runs[0].shots.entries()) {
  const image = (limit) => readFile(out + limit + '-' + mark + '.png')
  const a = await image(0)
  for (const r of runs.slice(1, plain ? 2 : 3)) {
    const { mean: mae, p99, max, sigma } = measureRGB(a, await image(r.limit))
    assert.ok(sigma > 10 && mae < 2, mark + ' ' + mae)
    if (mark === 'close') assert.ok(mae < 0.05)
    const shot = r.shots[i]
    quality.push({
      mark,
      limit: r.limit,
      mae,
      p99,
      max,
      high: shot.high,
      mem: shot.mem,
      calls: shot.calls,
      faces: shot.faces,
    })
  }
}
const summary = (plain ? [0, 384] : [0, 384, 192]).map((limit) => {
  const pair = motion.filter((r) => r.limit === limit)
  const avg = (k) => mean(pair.map((r) => r[k]))
  const events = pair.flatMap((r) => r.events),
    done = events.filter((s) => s.delay !== null).map((s) => s.delay)
  const jumps = pair.flatMap((r) => r.jumps)
  return {
    limit,
    averageMiB: avg('averageMiB'),
    peakMiB: Math.max(...pair.map((r) => r.peakMiB)),
    maxReservedMiB: limit ? Math.max(...pair.map((r) => r.maxReservedMiB)) : null,
    ms: avg('median'),
    p95: avg('p95'),
    over16: pair.reduce((n, r) => n + r.over16, 0),
    requested: events.length,
    ready: events.filter((s) => s.ready).length,
    complete: done.length,
    delay: done.length ? median(done) : 0,
    delay95: done.length ? quantile(done, 0.95) : 0,
    jump: median(jumps),
    worstJump: Math.max(...jumps),
  }
})
console.table(summary)
console.table(quality)
const round = (_, v) => (typeof v === 'number' ? +v.toFixed(5) : v)
await writeFile(
  'docs/measurements/' + (plain ? 'pbr-plain' : 'pbr-gallery') + '.json',
  JSON.stringify({ browser, device: runs[0].setup.device.name, summary, quality, motion }, round, 2) +
    '\n',
)
const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Everlight · 실사 재질 216종</title>
<style>
body{background:#111a23;color:#edf4ff;margin:2vw auto;width:min(1280px,94vw);font:16px/1.5 system-ui}
nav,header,aside{display:flex;align-items:center;flex-wrap:wrap;gap:8px}header,aside{justify-content:space-between}button{color:#fff;background:#263646;border:none;border-radius:6px;padding:.7em 1.15em;font:inherit;cursor:pointer}
button[aria-pressed=true]{background:#89ebcd;color:#162837}p,footer{color:#bfcbd5}a{color:#89ebcd}
figure{position:relative;aspect-ratio:16/9;margin:10px 0;background:#202c37}img{position:absolute;width:100%}#left{clip-path:inset(0 50% 0 0)}i{position:absolute;left:50%;height:100%;border-left:2px solid white;pointer-events:none}input{width:100%;accent-color:#89ebcd}strong{color:#89ebcd}footer{font-size:14px}h2{margin:0 0 14px}
</style><header><h2>Everlight · 실사 PBR 모델 216개 · ${plain ? '원본만 제공' : '축소본 제공'}</h2><nav id="budget"></nav></header><nav id="views"></nav><p id="info"></p>
<aside>기존 512px 고정 · ${summary[0].averageMiB.toFixed(1)} MiB<strong id="mode"></strong></aside>
<figure><img id="right" alt="자동 관리"><img id="left" alt="기존 방식"><i></i></figure>
<input type="range" aria-label="비교선" value="50"><footer>1280 × 720 · 전환이 끝난 뒤의 화면 · <a href="https://polyhaven.com/models">Poly Haven</a> 모델과 PBR 맵 · <a href="../${plain ? 'results' : 'plain'}/index.html">${plain ? '축소본 제공' : '원본만 제공'} 비교 보기</a></footer>
<script>
const rows=${JSON.stringify(quality, round)},q=x=>document.querySelector(x)
let limit=384,mark='middle'
function update(){
const row=rows.find(r=>r.mark===mark&&r.limit===limit)
q('#left').src='0-'+mark+'.png'
q('#right').src=limit+'-'+mark+'.png'
q('#info').innerText='고해상도 '+row.high+'세트 · 평균 RGB 차이 '+row.mae.toFixed(4)+' / 255 · p99 '+row.p99+' · '+row.faces.toLocaleString()+' 삼각형'
q('#mode').innerText='자동 관리 · '+row.mem.toFixed(1)+' MiB'
document.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',b.value===mark||+b.value===limit))
}
function button(bar,text,v,select){const b=document.createElement('button');b.value=v;b.innerText=text;b.onclick=()=>{select(v);update()};q(bar).append(b)}
for(const value of [...new Set(rows.map(r=>r.limit))])button('#budget',value+' MiB',value,n=>limit=n)
for(const [id,title] of Object.entries({all:'전체',close:'근접',middle:'중거리',right:'오른쪽',aisle:'통로',back:'뒷줄'}))button('#views',title,id,v=>mark=v)
q('input').oninput=e=>{const x=+e.target.value;q('#left').style.clipPath='inset(0 '+(100-x)+'% 0 0)';q('i').style.left=x+'%'}
update()
</script></html>`
await writeFile(out + 'index.html', html)
