// Visualize frame intervals from examples/studio/tests/profile.mjs. Unlike the table's ratio
// of medians, each cell compares one pose against that pose in the first run.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir = process.argv[2] ?? 'artifacts/profile'
const { system, device, options, results } = JSON.parse(
  await readFile(join(dir, 'results.json'), 'utf8'),
)
const { first, frames, stride } = options
assert.ok(Number.isSafeInteger(frames) && frames > 0 && frames <= 721)
assert.ok(Number.isSafeInteger(stride) && stride > 0 && Number.isSafeInteger(first) && first >= 0)
assert.ok(first + (frames - 1) * stride <= 720)
const labels = new Map(
  Object.entries({
    half: '두 축 ½',
    'volume-off': '체적 구름 끔',
    'air-off': '대기 합성 끔',
    'shadows-off': '그림자 끔',
    'instances-half': '인스턴스 ½',
    'contact-off': '근접 그림자 끔',
    'reflection-off': '수면 반사 끔',
    'bloom-off': '블룸 끔',
    'cells-192': '지형 192칸',
    'shore-off': '물가 전이 생략',
    base: '기준 재측정',
  }),
)
const x0 = 242,
  x1 = 960,
  width = 1120
const dx = (x1 - x0) / frames
const number = (n, d = 0) =>
  n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d })
const sign = (n) => (n > 0 ? '+' : '') + number(n, 1) + '%'
const escape = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const shade = '#94a3af',
  ink = '#eef4f6',
  green = '#82dcc4',
  amber = '#ffbc79'
const parts = []
const text = (x, y, value, color = ink, size = 15, anchor = 'start', weight = 400) => {
  parts.push(
    `<text x="${x}" y="${y}" text-anchor="${anchor}" fill="${color}" font-size="${size}" font-weight="${weight}">${escape(value)}</text>`,
  )
}
const line = (x, y, x2, y2) => parts.push(`<path d="M${x} ${y} L${x2} ${y2}" stroke="#34414a"/>`)
const median = (values) => values.toSorted((a, b) => a - b)[Math.ceil(values.length / 2) - 1]
const xt = (i) => Number((x0 + dx * (i + 0.5)).toFixed(2))
const samples = Array.from({ length: frames }, (_, i) => first + i * stride)
const heading = '카메라 경로에 따른 프레임 시간'
assert.ok([system.version, device.api].every((s) => typeof s === 'string' && s.length <= 20))
const groups = Map.groupBy(results, (r) => r.id)
const baselines = [...groups.values()].map((g) => g.find((r) => r.variant === 'base'))
assert.ok(groups.size && baselines.every(Boolean), '각 월드에서 기준 측정을 먼저 실행하세요.')
for (const r of results) {
  assert.ok(/^[a-z0-9_-]{1,24}$/i.test(r.id) && labels.has(r.variant))
  assert.ok(r.intervals.length === frames && r.intervals.every((n) => Number.isFinite(n) && n > 0))
  assert.ok(r.calls.length === frames && r.triangles.length === frames && r.cpu.length === frames)
  assert.equal(median(r.intervals), r.summary.frame.p50)
}
const max = Math.max(...baselines.map((r) => Math.max(...r.intervals)))
const step = 10 ** Math.floor(Math.log10(max / 3))
const top = Math.ceil(max / step) * step
const tickDigits = step < 1 ? Math.min(4, -Math.round(Math.log10(step))) : 0
const ticks = samples.map((_, i) => i).filter((i) => i % Math.ceil(frames / 6) === 0)
if ((frames - 1 - ticks.at(-1)) * dx > 52) ticks.push(frames - 1)
const tooltip = (r, i) =>
  escape(
    '#' +
      samples[i] +
      ' · ' +
      number(r.intervals[i], 2) +
      ' ms · CPU ' +
      number(r.cpu[i], 2) +
      ' ms · 드로우콜 ' +
      number(r.calls[i]) +
      '회 · 삼각형 ' +
      number(r.triangles[i]) +
      '개',
  )
const software = device.software || device.fallback || system.emulated
text(30, 38, heading, ink, 22, 'start', 650)
text(1088, 36, 'EVERLIGHT ENGINE   /   ' + system.version, shade, 14, 'end', 600)
text(
  30,
  68,
  [
    device.api,
    software ? '소프트웨어 또는 대체 어댑터' : '장치 정보는 원본 참조',
    options.width + ' × ' + options.height + ' 기준',
    frames + '개 시점',
    '24 Hz 경로',
  ].join('   ·   '),
  shade,
)
let y = 95
for (const [id, series] of groups) {
  const base = series.find((r) => r.variant === 'base')
  line(30, y, 1090, y)
  y += 30
  text(30, y, id, ink, Math.min(17, 296 / id.length), 'start', 600)
  text(x0, y, '프레임 시간 (ms)', shade, 14)
  text(1088, y, 'p50  /  p95', shade, 14, 'end')
  y += 22
  const bottom = y + 130
  const level = (ms) => Number((bottom - (130 * ms) / top).toFixed(2))
  for (const v of [top, top / 2, 0]) {
    line(x0, level(v), x1, level(v))
    text(x0 - 12, level(v) + 5, number(v, Number.isInteger(v) ? 0 : tickDigits + 1), shade, 13, 'end')
  }
  text(1088, y + 46, number(base.summary.frame.p50, 2), green, 19, 'end', 600)
  text(1088, y + 76, number(base.summary.frame.p95, 2), ink, 19, 'end', 600)
  const points = base.intervals.map((ms, i) => xt(i) + ',' + level(ms))
  parts.push(
    `<path d="M${xt(0)},${bottom} L${points.join(' ')} L${xt(frames - 1)},${bottom} Z" fill="#214039"/><polyline fill="none" stroke="${green}" stroke-width="2.4" points="${points.join(' ')}"/>`,
  )
  for (const i of ticks) {
    const seconds = Number((samples[i] / 24).toFixed(2))
    text(xt(i), bottom + 24, seconds + '초', shade, 14, 'middle')
  }
  for (const [i, ms] of base.intervals.entries()) {
    parts.push(
      `<circle cx="${xt(i)}" cy="${level(ms)}" r="${Math.min(dx / 2, 3.6)}" fill="${green}"><title>${tooltip(base, i)}</title></circle>`,
    )
  }
  y = bottom + 50
  if (series.length === 1) continue
  text(30, y + 9, '한 가지 바꾸기', ink, 15, 'start', 600)
  text(x0, y + 9, '같은 시각의 기준 대비 증감률', shade, 14)
  text(x1 - 134, y + 9, '감소 ↓', green, 14)
  text(x1 - 52, y + 9, '증가 ↑', amber, 14)
  text(1088, y + 9, '중앙값', shade, 14, 'end')
  y += 38
  for (const r of series.filter((r) => r !== base)) {
    const deltas = r.intervals.map((ms, i) => 100 * (ms / base.intervals[i] - 1))
    text(30, y + 5, labels.get(r.variant))
    line(x0, y, x1, y)
    for (const [i, d] of deltas.entries()) {
      const size = Math.min(1, Math.abs(d) / 60) * 15
      const color = d < 0 ? green : amber
      const tip = tooltip(r, i) + ' · ' + sign(d)
      parts.push(
        `<rect x="${(xt(i) - dx * 0.39).toFixed(2)}" y="${(y - (d > 0 ? size : 0)).toFixed(2)}" width="${(dx * 0.78).toFixed(2)}" height="${size.toFixed(2)}" fill="${color}"/><rect x="${(xt(i) - dx * 0.5).toFixed(2)}" y="${y - 17}" width="${dx.toFixed(2)}" height="34" fill="transparent"><title>${tip}</title></rect>`,
      )
    }
    const p50 = median(deltas)
    text(1088, y + 5, sign(p50), p50 < 0 ? green : amber, 16, 'end', 600)
    y += 38
  }
  y += 6
}
line(30, y, 1090, y)
const legend =
  results.length > groups.size
    ? '막대 높이는 ±60%에서 자릅니다. 각 시각의 증감률 중앙값을 오른쪽에 표시합니다.'
    : '모든 월드에 같은 세로 눈금을 적용했습니다.'
text(30, y + 30, legend, shade, 14)
text(
  30,
  y + 55,
  'SVG를 직접 열고 점과 막대 위에 마우스를 올리면 해당 프레임의 시간과 제출량을 볼 수 있습니다.',
  shade,
  14,
)
const height = y + 82
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img">
<title>${heading}</title>
<rect width="100%" height="100%" fill="#11181e"/>
<g font-family="Inter,system-ui,Apple SD Gothic Neo,Malgun Gothic,sans-serif" style="font-variant-numeric:tabular-nums">
${parts.join('\n')}
</g>
</svg>
`
const out = join(dir, 'frames.svg')
await writeFile(out, svg)
console.log(out, groups.size, 'worlds', frames * results.length, 'intervals')
