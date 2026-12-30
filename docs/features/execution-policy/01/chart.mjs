// Regenerate from the audited arm totals. All durations in the chart are in ms.
import { readFileSync } from 'node:fs'
const [header, ...rows] = readFileSync(new URL('arms.tsv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
const data = rows.map((row) =>
  Object.fromEntries(header.split('\t').map((key, i) => [key, row.split('\t')[i]])),
)
const labels = [
  ['E2', '마을 17개', '직렬', '적응형 · 9개'],
  ['E3', '지형 16회 열기', '고정 2개', '적응형'],
  ['E4', '작업 편향 변화', '처리량 우선', '지연 우선'],
  ['E5', '가중치 배치', '순환', '균형'],
  ['E6', '공동 사용', '2 + 2', '4 + 직렬'],
]
const out = [
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1160 745" role="img" aria-labelledby="t d">
<title id="t">처음부터 종료까지의 시간과 그중 라운드에 쓴 시간</title>
<desc id="d">Node와 Chrome에서 각 조건을 한 쌍씩 측정했다. 각 행은 두 환경에 같은 가로축을 쓴다. 마을 17개의 라운드 합은 9워커가 짧지만 전체 시간은 직렬이 짧다. 반복 지형 계산은 두 환경 모두 적응형의 전체 시간이 짧다.</desc>
<rect width="1160" height="745" fill="#fafbfc"/>
<g font-family="system-ui, sans-serif" fill="#142537" style="font-variant-numeric:tabular-nums">`,
]
const label = (x, y, text, size = 16, weight = 450, color = '#142537', anchor = 'start') =>
  out.push(
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${text}</text>`,
  )
const rect = (x, y, w, h, color) =>
  out.push(`<rect x="${x}" y="${y}" width="${w.toFixed(2)}" height="${h}" fill="${color}"/>`)
const active = '#007467',
  other = '#c6d4e5'
label(32, 45, '실행 정책별 전체 소요 시간', 27, 720)
label(32, 76, '같은 행끼리 길이 비교   ·   숫자는 전체 시간(ms)   ·   환경별 한 쌍', 16, 450, '#3e576f')
rect(735, 34, 20, 16, active)
label(763, 48, '계산 라운드')
rect(881, 34, 20, 16, other)
label(909, 48, '열기 · 저장 · 종료 등')
label(250, 114, 'Node.js', 20, 700)
label(711, 114, 'Chrome', 20, 700)
for (const [i, [id, name, a, b]] of labels.entries()) {
  const y = 130 + i * 119
  rect(32, y, 1094, 1, '#d7dee4')
  label(32, y + 27, id + '   ' + name, 17, 700)
  const group = data.filter((r) => r.case === id)
  const scale = 341 / Math.max(...group.map((r) => +r.totalUs))
  for (const [j, side] of ['A', 'B'].entries()) {
    const baseline = y + 58 + j * 36
    label(48, baseline, side === 'A' ? a : b)
    for (const [k, host] of ['node', 'web'].entries()) {
      const row = group.find((r) => r.host === host && r.side === side)
      const x = 250 + k * 461
      rect(x, baseline - 16, row.totalUs * scale, 20, other)
      rect(x, baseline - 16, row.roundsUs * scale, 20, active)
      label(x + 411, baseline, (row.totalUs / 1000).toFixed(1), 16, 600, '#142537', 'end')
    }
  }
}
console.log([...out, '</g></svg>'].join('\n'))
