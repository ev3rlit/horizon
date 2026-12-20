// Run after the full native pass. Keep frame traces local, publish the
// individual events, settled-image deltas and reproducible aggregates.
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'

const folder = 'artifacts/matterhorn/pass/motion/'
const load = async (name) => JSON.parse(await readFile(folder + name + '.json', 'utf8'))
const results = await load('results')
assert.equal(results.runs.length, 8)
const frames = await Promise.all(results.runs.map((_, i) => load('route-' + i)))
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length
function median(a) {
  const s = [...a].sort((x, y) => x - y)
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2
}

const report = []
for (const speed of [2, 6, 'both']) {
  for (const mode of ['auto', 'predictive']) {
    const rows = results.runs.filter((r) => r.mode === mode && (speed === 'both' || speed === r.speed))
    const loads = rows.flatMap((r) => r.events.filter((e) => e.target !== 'far'))
    const near = loads.filter((e) => e.target === 'original')
    const blends = loads.filter((e) => e.target === 'original' || e.from === 'original')
    const jumps = rows.flatMap((r) => (r.jump ? [r.jump] : []))
    report.push({
      speed,
      mode,
      loads: loads.length,
      preloaded: loads.filter((e) => e.prefetched && e.ready === 0).length,
      wait: median(loads.map((e) => e.ready)),
      settled: median(loads.map((e) => e.done)),
      gpuComplete: median(loads.map((e) => e.displayed)),
      nearGPU: median(near.map((e) => e.displayed)),
      middleFrames: median(blends.map((e) => e.weights.filter((w) => w > 0 && w < 1).length)),
      avgMiB: mean(rows.map((r) => r.avg)),
      peakMiB: Math.max(...rows.map((r) => r.peak)),
      fps: mean(rows.map((r) => r.fps)),
      p95: mean(rows.map((r) => r.p95)),
      max: Math.max(...rows.map((r) => r.max)),
      jumpMs: speed === 'both' && jumps.length ? mean(jumps.map((j) => j.done)) : undefined,
    })
  }
}
const summary = JSON.parse(JSON.stringify(report, (_, v) => (typeof v === 'number' ? +v.toFixed(2) : v)))
console.table(summary)
await writeFile(
  'docs/measurements/matterhorn-prediction.json',
  JSON.stringify({ summary, ...results }, null, 2) + '\n',
)

// Compare the first 2 m/s approach, relative to each run's observed crossing.
const x = (t) => 100 + ((t + 800) / 1200) * 800
const colors = ['#c45b25', '#00756d']
const parts = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="550" viewBox="0 0 960 550">
<rect width="960" height="550" fill="#fafaf7"/><g font-family="system-ui,sans-serif" fill="#182c31">
<text x="34" y="40" font-size="21" font-weight="bold">고해상도 진입 · 2 m/s 첫 접근</text>
<text x="34" y="67" font-size="14">암반 1의 재질 전환 기준을 처음 통과한 프레임이 0 ms입니다.</text>
<text x="640" y="41" font-size="16" fill="${colors[0]}">━ 기존 자동</text>
<text x="780" y="41" font-size="16" fill="${colors[1]}">━ 예측 자동</text>`,
]
const panels = [
  ['장면 텍스처 (MiB)', [250, 375, 500], (r) => r.mib],
  [
    '암반 1의 고해상도 혼합 비율 (%)',
    [0, 50, 100],
    (r) => 100 * (r.scans[0].tier === 'original' ? 1 : (r.scans[0].weight ?? 0)),
  ],
  ['다음 프레임까지 (ms)', [0, 80, 160], (r, next) => next.t - r.t],
]
for (const [index, [title, ticks, read]] of panels.entries()) {
  const top = 110 + index * 140
  const y = (v) => top + 92 - (92 * (v - ticks[0])) / (ticks[2] - ticks[0])
  parts.push(`<text x="32" y="${top - 14}" font-size="15" font-weight="600">${title}</text>`)
  for (const tick of ticks)
    parts.push(
      `<path d="M100 ${y(tick)}H900" stroke="#d7dfde"/><text x="85" y="${y(tick) + 5}" font-size="13" text-anchor="end">${tick}</text>`,
    )
  parts.push(`<path d="M${x(0)} ${top - 5}v100" stroke="#50666a" stroke-dasharray="4 4"/>`)
  for (const [id, mode] of ['auto', 'predictive'].entries()) {
    const i = results.runs.findIndex((r) => r.speed === 2 && r.mode === mode)
    const zero = results.runs[i].events.find((e) => !e.i && e.target === 'original').t
    const rows = frames[i]
    let path = ''
    for (let j = 0; j < rows.length - 1; j++) {
      const time = rows[j].t - zero
      if (time < -800 || time > 400) continue
      const value = read(rows[j], rows[j + 1])
      const pos = x(time).toFixed(1),
        h = y(value).toFixed(1)
      path += !path ? 'M' + pos + ' ' + h : index === 2 ? 'L' + pos + ' ' + h : 'H' + pos + 'V' + h
    }
    parts.push(
      `<path d="${path}" stroke="${colors[id]}" stroke-width="2.8" stroke-linejoin="round" fill="none"/>`,
    )
  }
}
for (let t = -800; t <= 400; t += 200)
  parts.push(`<text x="${x(t)}" y="512" font-size="13" text-anchor="middle">${t}</text>`)
parts.push(
  '<text x="500" y="537" text-anchor="middle" font-size="14">전환 기준 통과 전후 시간 (ms)</text></g></svg>',
)
await writeFile('docs/stills/matterhorn-prediction.svg', parts.join('\n') + '\n')
