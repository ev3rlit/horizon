import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { measureRGB } from '../../../tests/pixels.mjs'
const out = 'artifacts/coast/budget/measured/'
const read = async (path) => JSON.parse(await readFile(out + path + '.json', 'utf8'))
const { runs, browser } = await read('runs')
assert.equal(runs.length, 7)
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length
const percentile = (a, p) => a.slice().sort((a, b) => a - b)[Math.ceil(a.length * p) - 1]
const median = (a) => mean([percentile(a, 0.5), percentile(a, 0.5 + 0.5 / a.length)])
const ref = runs.find((r) => !r.limit)
const marks = ref.shots.map((s) => s.mark)
const quality = []
const floor = runs[0].first.mib - 5
for (const [i, mark] of marks.entries()) {
  const shot = ref.shots[i]
  for (const r of runs) {
    assert.equal(r.shots[i].triangles, shot.triangles)
    assert.equal(r.shots[i].calls, shot.calls)
    assert.equal(r.shots[i].visible, shot.visible)
  }
  const image = (limit) => readFile(out + limit + '-' + mark + '.png')
  const a = await image(0),
    low = await image(6)
  const A = PNG.sync.read(a).data,
    B = PNG.sync.read(low).data
  for (const limit of [136, 192]) {
    const b = await image(limit),
      C = PNG.sync.read(b).data
    const { mean: mae, p99, sigma } = measureRGB(a, b)
    assert.ok(sigma > 10)
    let mask = 0,
      error = 0,
      over12 = 0
    for (let j = 0; j < A.length; j += 4) {
      const max = (dest) =>
        Math.max(
          Math.abs(A[j] - dest[j]),
          Math.abs(A[j + 1] - dest[j + 1]),
          Math.abs(A[j + 2] - dest[j + 2]),
        )
      if (max(C) > 12) over12++
      if (max(B) <= 3) continue
      mask++
      for (let k = j; k < j + 3; k++) error += Math.abs(A[k] - C[k])
    }
    const row = runs.find((r) => r.limit === limit).shots[i]
    quality.push({
      mark,
      limit,
      visible: shot.visible,
      triangles: shot.triangles,
      mae,
      p99,
      over12,
      mask,
      maskedMAE: mask ? error / (3 * mask) : null,
      sceneMiB: row.mib,
      sets: row.layers.filter((l) => l.weight).map((l) => l.name),
    })
  }
}
const motion = []
for (const r of runs.filter((r) => r.trace !== undefined)) {
  const rows = await read('trace-' + r.trace)
  assert.equal(rows.length, 720)
  for (const row of [...rows, ...r.shots]) {
    if (r.limit) assert.ok(row.mib - floor <= r.limit && row.reserved <= r.limit && row.peak <= r.limit)
  }
  const ms = rows.map((r) => r.ms)
  // Measure the entire contention episode, including the outgoing fade.
  // The waiting count is scene-wide, so finish only when all targets settle.
  const replacements = []
  let blocked
  for (const row of rows) {
    if (row.waiting) blocked ??= row.t
    else if (blocked !== undefined && !row.layers.some((l) => l.pending)) {
      replacements.push(row.t + row.ms - blocked)
      blocked = undefined
    }
  }
  const upgrades = []
  for (let i = 0; i < 5; i++) {
    for (let j = 1; j < rows.length; j++) {
      const l = rows[j].layers[i]
      if (l.target !== 'original' || rows[j - 1].layers[i].target === 'original') continue
      const end = rows
        .slice(j)
        .find((row) => row.layers[i].weight === 1 || row.layers[i].target !== 'original')
      upgrades.push({
        key: l.name,
        frame: j,
        ready: l.ready,
        ms: end?.layers[i].weight === 1 ? end.t + end.ms - rows[j].t : null,
      })
    }
  }
  const duration = rows.at(-1).t + rows.at(-1).ms
  motion.push({
    limit: r.limit,
    frames: rows.length,
    ms: median(ms),
    p95: percentile(ms, 0.95),
    max: Math.max(...ms),
    fps: (rows.length * 1000) / duration,
    avg: mean(rows.map((row) => row.mib)),
    peak: Math.max(...rows.map((row) => row.mib)),
    maxReserved: Math.max(...rows.map((row) => row.peak)),
    denied: rows.filter((r) => r.denied).length,
    waiting: rows.filter((r) => r.waiting).length,
    replacements,
    maxVisible: Math.max(...rows.map((r) => r.visible)),
    upgrades,
    jumps: r.shots
      .slice(1)
      .map((s) => ({ mark: s.mark, complete: s.stable, delay: s.stable - s.first })),
  })
}
const summary = [0, 192, 136].map((limit) => {
  const a = motion.filter((r) => r.limit === limit)
  const avg = (k) => mean(a.map((r) => r[k]))
  const jumps = a.flatMap((r) => r.jumps.map((j) => j.delay))
  const replacements = a.flatMap((r) => r.replacements)
  const transitions = a.flatMap((r) => r.upgrades).filter((e) => e.ms !== null)
  return {
    limit,
    ms: avg('ms'),
    p95: avg('p95'),
    fps: avg('fps'),
    scene: avg('avg'),
    dedicated: avg('avg') - floor,
    peak: Math.max(...a.map((r) => r.peak)),
    maxReserved: limit ? Math.max(...a.map((r) => r.maxReserved)) : null,
    replacement: replacements.length ? median(replacements) : null,
    jump: median(jumps),
    worstJump: Math.max(...jumps),
    completed: transitions.length,
    upgrade: transitions.length ? median(transitions.map((e) => e.ms)) : null,
  }
})
const round = (_, v) => (typeof v === 'number' ? +v.toFixed(5) : v)
console.table(summary)
console.table(quality.filter((s) => s.limit === 136))
console.log(motion.map((r) => [r.limit, r.denied, r.waiting, r.upgrades]))
const pressure = await read('../pressure')
await writeFile(
  'docs/measurements/texture-budget.json',
  JSON.stringify({ browser, floor, summary, quality, motion, pressure }, round, 2) + '\n',
)
const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><title>브림비크 · 스캔 재질 비교</title><style>
body{margin:3vw auto;width:min(1280px,94vw);font:16px system-ui;background:#14242a;color:white}button{cursor:pointer;background:#2e4146;color:white;border:none;border-radius:5px;padding:9px 16px;margin-right:6px}button[aria-pressed=true]{background:#8be5c8;color:#123}
figure{position:relative;margin:16px 0;aspect-ratio:16/9}img{width:100%;position:absolute}#left{clip-path:inset(0 50% 0 0)}i{position:absolute;left:50%;height:100%;border-left:2px solid white}input{width:100%;accent-color:#8be5c8}aside{display:flex;justify-content:space-between}p{color:#b2c9cf}
</style><h2>브림비크 · 2,927개 실사 배치</h2><nav></nav><p id="info"></p><aside>기존 고해상도 고정<span>예측 스트리밍 · 136 MiB 예산</span></aside>
<figure><img id="right" alt="예산 적용"><img id="left" alt="고해상도 고정"><i></i></figure><input aria-label="비교선" type="range" value="50">
<script>const rows=${JSON.stringify(
  quality.filter((q) => q.limit === 136),
  round,
)},get=s=>document.querySelector(s)
rows.forEach((row,k)=>{const b=document.createElement('button');b.innerText=row.mark;b.onclick=()=>{
get('#left').src='0-'+row.mark+'.png';get('#right').src='136-'+row.mark+'.png';get('#info').innerText='표시 후보 '+row.visible+'개 · 장면 텍스처 '+row.sceneMiB.toFixed(1)+' MiB · 평균 RGB 차이 '+row.mae.toFixed(4)+' / 255'
document.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',x===b))};get('nav').append(b)})
get('button').click();get('input').oninput=e=>{const x=+e.target.value; get('#left').style.clipPath='inset(0 '+(100-x)+'% 0 0)';get('i').style.left=x+'%'}</script></html>`
await writeFile(out + 'index.html', html)
