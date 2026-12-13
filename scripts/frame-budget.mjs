// One sequence reports the 30 Hz goal at the measured raster. Use only
// consecutive 24 Hz camera samples to reason about streaks. An isolated
// sample every few seconds doesn't tell us how long a stall persists.
const budget = 33.3
export function intervalSummary(samples) {
  if (!samples.length || samples.some((x) => !Number.isFinite(x) || x <= 0))
    throw RangeError('완료된 프레임 간격이 필요합니다.')
  const sorted = samples.toSorted((a, b) => a - b)
  const p = (q) => sorted[Math.ceil(sorted.length * q) - 1]
  let missed = 0,
    streak = 0,
    longest = 0,
    first = null
  for (const [i, t] of samples.entries()) {
    if (t <= budget) {
      streak = 0
      continue
    }
    missed++
    streak++
    if (streak > longest) {
      longest = streak
      first = i + 1 - streak
    }
  }
  return { p95: p(0.95), p99: p(0.99), missed, longest, first }
}

export function walkBudget({ device, system, options, results }) {
  const authentic =
    device.software === false &&
    device.fallback === false &&
    system.emulated === false &&
    device.name &&
    device.name !== '기기 이름 비공개'
  const requested = new Map([
    ['native', 1],
    ['base', 0.75],
    ['draft', 0.5],
  ])
  const complete =
    options.width === 1920 &&
    options.height === 800 &&
    options.stride === 1 &&
    options.first === 0 &&
    options.frames === 817
  const rows = []
  if (!complete) return rows
  rows.push(
    '',
    '## 보행 경로와 33.3 ms 예산',
    '',
    '0~816프레임의 시점을 빠짐없이 그렸습니다. 최장 연속 초과는 예산을 넘긴 카메라 표본 수와 시작 프레임을 나타냅니다. 카메라 시각은 24 Hz 간격이며 실제 재생 시간은 장치에 따라 달라집니다.',
    '',
    '| 지역 | 내부 크기 | p95 | p99 | 초과 / 전체 | 최장 연속 초과 |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
  )
  const messages = []
  for (const id of options.ids) {
    const group = results.filter((r) => r.id === id && requested.has(r.variant))
    const measured = new Map()
    for (const r of group) {
      if (r.intervals.length !== options.frames) throw Error('누락된 프레임이 있습니다.')
      const { p95, p99, missed, longest, first } = intervalSummary(r.intervals)
      const span = first === null ? '0' : longest + '개 · #' + first + '부터'
      rows.push(
        '| ' +
          id +
          ' | ' +
          r.width +
          ' × ' +
          r.height +
          ' | ' +
          p95.toFixed(3) +
          ' | ' +
          p99.toFixed(3) +
          ' | ' +
          missed +
          ' / ' +
          r.intervals.length +
          ' | ' +
          span +
          ' |',
      )
      const scale = requested.get(r.variant)
      if (r.width !== 1920 * scale || r.height !== 800 * scale || r.render.bloom !== 0) continue
      // Take the slower repeated control, not the most favourable run.
      measured.set(scale, Math.max(p95, measured.get(scale) ?? 0))
    }
    if (!authentic || measured.size !== requested.size) continue
    const best = Math.max(0, ...Array.from(measured, ([scale, p95]) => (p95 <= budget ? scale : 0)))
    messages.push(
      '- ' +
        id +
        ' · ' +
        (best
          ? 'p95가 예산 안에 든 가장 높은 측정 배율은 ' + best * 100 + '%입니다.'
          : '세 배율 모두 p95가 예산을 넘었습니다.'),
    )
  }
  rows.push('', ...messages)
  if (!authentic) rows.push('소프트웨어 또는 확인되지 않은 장치의 결과라 배율을 추천하지 않습니다.')
  return rows
}
