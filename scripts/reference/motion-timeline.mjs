/** Render the measured buffer envelopes on one timeline. All positions come from the trace. */
export function timeline({ control, metal }) {
  const index = control.rows.findIndex(
    (r) => r.nanoseconds > 1e6 * (Math.max(r.completionMs, r.collectionMs) + 0.35),
  )
  if (index < 0) throw Error('No out-of-range control')
  const { buffers, sumNs, unionNs, overlapNs } = metal.rows[index]
  const origin = Math.min(...buffers.map((b) => b.beginNs))
  const ms = (ns) => (ns / 1e6).toFixed(3)
  const x = (ns) => Number((172 + (100 * (ns - origin)) / 1e6).toFixed(3))
  const end = Math.max(...buffers.map((b) => b.endNs))
  if (end - origin !== unionNs || end - origin > 7000000 || buffers.length !== 4)
    throw Error('Unexpected control layout')
  const text = (x, y, label, style = 'label', anchor = 'start') =>
    `<text x="${x}" y="${y}" class="${style}" text-anchor="${anchor}">${label}</text>`
  const times = buffers.map(({ id, beginNs, endNs }, i) => {
    const y = 153 + i * 45
    return `<g><title>${id} · ${beginNs - origin}–${endNs - origin} ns</title>
 ${text(38, y + 20, '명령 버퍼 ' + (i + 1))}
 <rect x="${x(beginNs)}" y="${y}" width="${(x(endNs) - x(beginNs)).toFixed(3)}" height="28" rx="4" fill="#2864a8"/>
 ${text(990, y + 20, ms(endNs - beginNs) + ' ms', 'label', 'end')}</g>`
  })
  const ticks = Array.from(
    { length: 8 },
    (_, t) =>
      `<path d="M${172 + 100 * t} 138v232" stroke="#d2dce7"/>${text(172 + 100 * t, 125, t + '', 'muted', 'middle')}`,
  )
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="title detail" viewBox="0 0 1024 460" width="1024" height="460">
<title id="title">WebGL 2 단일 쿼리와 Metal 명령 버퍼의 중첩</title>
<desc id="detail">렌더 대상 ${control.rows[index].targets}개를 그린 명령 버퍼 ${buffers.length}개의 구간 합은 ${ms(sumNs)} ms, 합집합은 ${ms(unionNs)} ms입니다. 첫 버퍼의 GPU 시작을 0으로 놓았습니다.</desc>
<style>text{font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans CJK KR",sans-serif;fill:#182d44;font-variant-numeric:tabular-nums}.title{font-size:26px;font-weight:700}.label{font-size:16px;font-weight:600}.muted{fill:#425d74;font-size:15px}.note{font-size:18px;font-weight:600;fill:#184441}</style>
<rect width="1024" height="460" fill="white" rx="12"/>
${text(38, 47, 'WebGL 2 쿼리 한 번에 겹쳐 집계된 시간', 'title')}
${text(38, 81, 'Apple M1 Max   ·   렌더 대상 ' + control.rows[index].targets + '개   ·   첫 번째 GPU 구간 시작 기준', 'muted')}
${text(38, 125, '시간 (ms)', 'muted')}${text(990, 125, '구간 길이', 'muted', 'end')}
${ticks.join('\n')}
${times.join('\n')}
${text(38, 355, '구간 합집합')}
<rect x="172" y="335" width="${x(end) - 172}" height="28" rx="4" fill="#08776e"/>
${text(990, 355, ms(unionNs) + ' ms', 'label', 'end')}
<rect x="24" y="388" width="976" height="52" rx="8" fill="#e8f4f1"/>
${text(512, 420, '버퍼별 합 ' + ms(sumNs) + ' ms   −   한 번만 센 시간 ' + ms(unionNs) + ' ms   =   중복 ' + ms(overlapNs) + ' ms', 'note', 'middle')}
</svg>
`
}
