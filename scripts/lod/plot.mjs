// Plot measured counts and the largest same-camera silhouette change
// at each boundary. Keep the numeric measurements beside this SVG.
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = process.env.OUT ?? 'artifacts/lod'
const read = async (name) => JSON.parse(await readFile(join(dir, name + '.json')))
const { segments, full, source } = await read('selection')
const { blocks, world } = await read('meridians')
assert.equal(source, world)
assert.equal(blocks.length, 3)
const width = 1120,
  height = 670
const lines = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
<title id="title">21 km 횡단 구간에 필요한 삼각형과 교체할 때의 능선 변화</title>
<desc id="desc">세 가지 오차 조건에서 60개 구간의 지형 삼각형과 같은 카메라에서 바꿔 본 59곳의 최대 윤곽 이동량.</desc>
<rect width="100%" height="100%" fill="#101718"/>
<g font-family="Noto Sans KR, Apple SD Gothic Neo, Malgun Gothic, sans-serif" font-size="15">`,
]
const text = (x, y, s, fill = '#aebfbd', size = 15, align = 'start') =>
  lines.push(
    `<text x="${x}" y="${y}" fill="${fill}" font-size="${size}" text-anchor="${align}">${s}</text>`,
  )
const line = (x, y, u, v, color = '#2b393b', w = 1, dash = '') =>
  lines.push(
    `<path d="M${x} ${y}L${u} ${v}" fill="none" stroke="${color}" stroke-width="${w}" ${dash}/>`,
  )
const x = (t) => 90 + (975 * t) / 120
const a = (n) => 320 - (175 * (n - 300000)) / 450000
const b = (p) => 586 - (146 * p) / 1.25
const colors = ['#79d4ba', '#f0bf82', '#bba8ed']
text(44, 51, '21 km 횡단 중 지형의 세밀도와 능선 변화', '#f2f5ef', 26)
text(44, 82, 'Krossá    /    1,920 × 800    /    2초마다 선택    /    24 Hz 기준 구간당 48프레임')
text(44, 125, '지형 삼각형 수', '#f2f5ef', 17)
text(44, 409, '재생 구간 경계에서 같은 구도를 유지할 때 능선의 최대 이동량', '#f2f5ef', 17)
for (const n of [300000, 400000, 500000, 600000, 700000]) {
  line(x(0), a(n), x(120), a(n))
  text(76, a(n) + 5, n / 10000 + '만', '#aebfbd', 14, 'end')
}
line(x(0), a(full), x(120), a(full), '#cad1cb', 1.1, 'stroke-dasharray="4 6"')
text(x(120), a(full) - 10, '원본 ' + full.toLocaleString('en-US'), '#d4dcd5', 14, 'end')
for (const n of [0, 0.25, 0.5, 0.75, 1, 1.25]) {
  line(x(0), b(n), x(120), b(n))
  text(76, b(n) + 5, n.toFixed(2), '#aebfbd', 14, 'end')
}
for (let k = 0; k <= 120; k += 20) {
  for (const base of [320, 586]) {
    line(x(k), base, x(k), base + 5, '#7e9390')
    text(x(k), base + 24, k + ' s', '#aebfbd', 14, 'middle')
  }
}
for (const [i, { pixels, rows }] of blocks.entries()) {
  const color = colors[i]
  const offset = 670 + i * 138
  line(offset, 63, offset + 22, 63, color, 3)
  text(offset + 31, 68, pixels + ' px', color, 16)
  assert.equal(rows.length, segments.length)
  const path = segments
    .map((s, j) => `${j ? 'L' : 'M'}${x(s.from)} ${a(s[pixels].triangles).toFixed(1)} H${x(s.to)}`)
    .join(' ')
  lines.push(`<path fill="none" stroke-width="2.3" stroke="${color}" d="${path}"/>`)
  for (const row of rows.slice(1)) {
    const cx = x(segments[row.i].from) + (i - 1) * 4
    const cy = b(row.atChange.max)
    line(cx, b(0), cx, cy, color, 1.55)
    lines.push(`<circle cx="${cx}" cy="${cy}" r="2" fill="${color}"/>`)
  }
}
text(
  44,
  646,
  '아래 그래프의 단위는 픽셀이다. 지형과 수면의 기하 윤곽을 비교했다. 그림자와 표면의 밝기 변화는 별도 측정한다.',
  '#aebfbd',
  14,
)
lines.push('</g></svg>')
await writeFile(join(dir, 'route.svg'), lines.join('\n') + '\n')
