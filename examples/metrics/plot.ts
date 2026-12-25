import type { MetricPoint } from '../../packages/engine/src/metrics/index.js'

export const seconds = (tick: number) => (tick / 1e6).toFixed(1) + '초'
export const number = (n: number) => n.toLocaleString('ko-KR')

export function combatPlot(svg: SVGSVGElement, cursor: HTMLElement) {
  let points: readonly MetricPoint[] = []
  let forecast: readonly MetricPoint[] = []
  let from = 0,
    now = 0,
    left = 0,
    width = 0
  const span = 12e6
  function valueAt(t: number) {
    if (t > now)
      for (let i = forecast.length - 1; i >= 0; i--)
        if (forecast[i].tick <= t) return forecast[i].value ?? 0
    for (let i = points.length - 1; i >= 0; i--) if (points[i].tick <= t) return points[i].value ?? 0
    return 0
  }
  function draw(tick: number, source: readonly MetricPoint[], predicted: readonly MetricPoint[]) {
    now = tick
    points = source
    forecast = predicted
    const w = svg.clientWidth,
      h = svg.clientHeight
    if (!w || !h) return
    from = Math.max(0, now - span / 2)
    const visible = points.filter(
      (p, i) => p.tick > from && p.tick <= now && points[i + 1]?.tick !== p.tick,
    )
    const initial = valueAt(from)
    const scale = Math.max(
      10,
      Math.ceil(Math.max(initial, ...visible.map((p) => p.value ?? 0)) / 32) * 10,
    )
    left = 15 + String(scale * 4).length * 7
    width = w - left - 14
    const bottom = h - 26
    const x = (tick: number) => left + ((tick - from) / span) * width
    const y = (value: number) => bottom - (value / (scale * 4)) * (bottom - 10)
    const grid: string[] = []
    for (let i = 0; i <= 4; i++) {
      const level = i * scale
      grid.push(`<path d="M${left} ${y(level)} h${width}" stroke="#34484a" stroke-width=".8" stroke-dasharray="${i ? '3 5' : 'none'}"/>
        <text x="${left - 12}" y="${y(level) + 4}" text-anchor="end">${level}</text>`)
    }
    for (let t = Math.ceil(from / 2e6) * 2e6; t <= from + span; t += 2e6) {
      grid.push(`<text x="${x(t)}" y="${h - 4}" text-anchor="middle">${t / 1e6}s</text>`)
    }
    const last = x(tick),
      value = valueAt(tick)
    let line = `M${left} ${y(initial)}`,
      dots = ''
    for (const p of visible) {
      const px = x(p.tick),
        py = y(p.value ?? 0)
      line += ` H${px} V${py}`
      if (last - px > 9)
        dots += `<circle cx="${px}" cy="${py}" r="3.8" fill="#131d21" stroke="#6de0bc" stroke-width="2"/>`
    }
    line += ` H${last}`
    let preview = `M${last} ${y(value)}`
    for (const p of forecast) {
      if (p.tick <= now) continue
      const px = x(p.tick),
        py = y(p.value ?? 0)
      preview += ` H${px} V${py}`
      dots += `<circle cx="${px}" cy="${py}" r="3.5" fill="#131d21" stroke="#f4cb82" stroke-width="1.8"/>`
    }
    preview += ` H${x(now + 5e6)}`
    svg.innerHTML = `<defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#5bf4bb" stop-opacity=".27"/><stop offset="1" stop-color="#309a85" stop-opacity=".03"/></linearGradient></defs>
      ${grid.join('')}
      <path d="${line} V${bottom} H${left}Z" fill="url(#fill)"/>
      <path d="M${last} 8V${bottom}" stroke="#64d8b7" stroke-opacity=".52" stroke-width="1" stroke-dasharray="3 4"/>
      <path d="${line}" stroke="#6de0bc" stroke-width="2.65"/>
      <path data-preview d="${preview}" stroke="#f4cb82" stroke-width="2" stroke-dasharray="6 4"/>
      ${dots}<circle cx="${last}" cy="${y(value)}" r="10" fill="#6de0bc" opacity=".17"/>
      <circle cx="${last}" cy="${y(value)}" r="4.4" fill="#a5ffe0" stroke="#17312f" stroke-width="1.4"/>`
    svg.setAttribute(
      'aria-label',
      `최근 5초 피해량을 5로 나눈 값. ${seconds(tick)} 현재 ${number(value)} DPS.` +
        (forecast.length
          ? ' 추가 공격이 없을 때 ' +
            forecast.map((p) => seconds(p.tick) + '에 ' + number(p.value ?? 0) + ' DPS').join(', ') +
            '로 예상됩니다.'
          : ''),
    )
    cursor.hidden = true
  }
  svg.addEventListener('pointermove', (event) => {
    const offset = event.clientX - svg.getBoundingClientRect().left - left
    const tick = from + Math.round(((offset / width) * span) / 1e5) * 1e5
    if (offset < 0 || tick > now + 5e6) {
      cursor.hidden = true
      return
    }
    cursor.style.left = left + offset + 'px'
    cursor.classList.toggle('flip', offset > width / 2)
    cursor.querySelector('output')!.textContent =
      seconds(tick) + ' · ' + (tick > now ? '예상 ' : '') + number(valueAt(tick)) + ' DPS'
    cursor.hidden = false
  })
  svg.addEventListener('pointerleave', () => {
    cursor.hidden = true
  })
  const observer = new ResizeObserver(() => draw(now, points, forecast))
  observer.observe(svg)
  return { draw, dispose: () => observer.disconnect() }
}

// A static dusk landscape generated from a fixed seed. It never consumes the
// simulation's random stream or reads the world clock.
export function forest(svg: SVGSVGElement) {
  let seed = 4096
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
  function grove(color: string, y: number, size: number, gap: number) {
    const trees = []
    for (let x = -10; x < 455; x += gap * (0.55 + random())) {
      const height = size * (0.4 + 0.8 * random()) * (0.24 + Math.abs(x - 255) / 165)
      const base = y + Math.sin(x * 0.03) * 8 + random() * 8
      trees.push(
        `<use href="#fir" transform="translate(${x.toFixed(1)} ${base.toFixed(1)}) scale(${(height / 100).toFixed(2)})"/>`,
      )
    }
    return `<g fill="${color}"><path d="M0 ${y + 4} Q100 ${y + 18} 210 ${y + 5} T420 ${y + 6}V180H0Z"/>${trees.join('')}</g>`
  }
  const stars = Array.from(
    { length: 70 },
    () =>
      `<circle cx="${Math.round(random() * 420)}" cy="${Math.round(random() * 72)}" r="${(0.25 + random() * 0.65).toFixed(1)}" fill="#fcf5cc" opacity="${(0.25 + random() * 0.6).toFixed(1)}"/>`,
  )
  svg.innerHTML = `
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="#113037"/><stop offset=".56" stop-color="#58938a"/><stop offset="1" stop-color="#e6ba79"/>
      </linearGradient>
      <radialGradient id="light"><stop stop-color="#ffd891" stop-opacity=".46"/><stop offset="1" stop-color="#c4e69b" stop-opacity="0"/></radialGradient>
      <path id="fir" d="M0-100 -6-75 -3-76 -11-59 -6-61 -15-42 -8-46 -19-24 -10-29 -23-7 -2-12 -2 2 2 2 2-12 22-7 10-28 18-24 8-46 15-42 6-61 10-59 3-76 6-75Z"/>
    </defs>
    <path fill="url(#sky)" d="M0 0h420v165H0z"/>
    ${stars.join('')}
    <circle cx="284" cy="62" r="105" fill="url(#light)"/>
    <circle cx="284" cy="62" r="27" fill="#ffe1a5"/>
    <path fill="#fde7c5" opacity=".24" d="M220 51h42l15 2h-73zM302 63l50-2-9 3h-57z"/>
    <path fill="#477972" d="M0 61 38 44 84 73 101 69 170 90 194 76 207 81 251 52 288 78 316 67 328 69 367 45 420 59V165H0z"/>
    <path fill="#385f5e" d="M0 50 33 54 68 39 93 65 109 62 157 94 186 83 225 104 241 89 261 96 308 73 329 79 384 61 420 71V165H0z"/>
    <path fill="#85b4a0" opacity=".4" d="M102 109q51-25 134-9l144-22-52 43H102z"/>
    ${grove('#2c5652', 115, 42, 5)}
    ${grove('#1c403f', 132, 59, 8)}
    ${grove('#0f2b2e', 153, 77, 10)}
    <g fill="#0b2025">
      <use href="#fir" transform="translate(26 152) scale(1.72)"/>
      <use href="#fir" transform="translate(365 158) scale(1.4)"/>
      <use href="#fir" transform="translate(396 160) scale(1.88)"/>
    </g>`
}
