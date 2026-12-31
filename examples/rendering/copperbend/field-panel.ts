import type { Basin } from './basin'
import { formationPanel, formationDesk } from './formation-panel'
import { banks, reach, type Site } from './flood'
import { autumn, succession } from './growing-season'
import declarations from './growing-season.ts?raw'
import { ray } from './probe'
import type { Pose } from './route'
import { distance, grid, sampleAt } from './terrain'

const lenses = [
  ['풍경', '', '', ''],
  ['수분', '건조', '포화', '#116c9d'],
  ['일조', '그늘', '양지', '#efa02d'],
  ['바람', '고요', '3배', '#5c44b0'],
  ['수관', '빈터', '울창', '#0e5539'],
  ['풀', '맨땅', '가득', '#478325'],
  ['수종', '침엽수', '활엽수', '#ed8e30'],
]
const percent = (n: number) => Math.round(100 * n) + '%'
export const fieldPanel = `
  <aside class="panel catchment" hidden aria-label="유역 실험">
    <header>유역 실험 <b data-day></b><button data-close aria-label="실험 닫기">×</button></header>
    <div class="modes"><button data-mode="forest">숲의 형성</button><button data-mode="river">강변의 변화</button></div>
    <div class="lenses" role="group" aria-label="필드 보기">
      ${lenses.map(([label], id) => `<button data-lens="${id}">${label}</button>`).join('')}
    </div>
    <div class="ramp" hidden><span></span><i></i><span></span></div>
    <div class="river-study">
    <div class="sites"><button data-site="A">A · 강둑</button><button data-site="B">B · 웅덩이</button><button data-site="picked" disabled>선택 지점</button></div>
    <div class="field-values"></div>
    <div class="cause" aria-live="polite"></div>
    <label for="stage">강 수위 <output for="stage"></output></label>
    <input id="stage" type="range" min="0" max="${reach.max}" step="${reach.step}">
    <div class="history"><button data-low>평수위</button><button data-high>6 m</button><button data-cut>B 물길 열기</button></div>
    <div class="forcing">
      <div><label for="rain">비 <output for="rain"></output></label><input id="rain" type="range" min="0" max="40" step="1"></div>
      <div><label for="wind">바람 <output for="wind"></output></label><input id="wind" type="range" min="0" max="3" step=".25"></div>
    </div>
    <div class="history clock"><button data-next="1">하루 뒤</button><button data-next="7">7일 뒤</button><button data-reset>초기화</button></div>
    <button data-gap>여기에 숲 틈 만들기 · 반경 ${succession.gapRadius} m</button>
    <small>지면을 클릭해 조사하세요. 강물과 그늘은 바로, 토양과 풀은 날짜를 넘길 때 바뀝니다.</small>
    <details><summary>지점별 토양과 씨앗</summary>
      <div class="site-values"></div>
      <p>흙이 머금은 물과 저장 한도는 수심으로 환산합니다. 씨앗 공급은 이곳과 주변 네 곳에 자란 풀의 피복으로 추정합니다.</p>
    </details>
    <details><summary>growing-season.ts · autumn</summary>
      <pre></pre>
      <p>수위는 처음 강의 수면 기준입니다. 비는 지형에 따라 달라지는 하루 기준량입니다. 개체 수명과 흙의 저장량은 가상의 값입니다. 초기화하면 수목과 날짜까지 복원합니다.</p>
    </details>
    </div>
    ${formationPanel}
  </aside>`

// Intersect the ground under a selected canopy. Snap the probe to a survey
// vertex so the level and all daily quantities refer to the exact same site.
function groundAt(land: Basin, pose: Pose, u: number, v: number) {
  const [dx, dy, ds] = ray(pose, u, v).direction
  for (let t = 0; t < 8500;) {
    const x = pose.x + dx * t,
      s = pose.s + ds * t
    const above = pose.y + dy * t - land.fields.floor(x, s)
    if (above <= 0.04) {
      const i = Math.round(sampleAt(x)),
        j = Math.round(sampleAt(s - grid.center))
      if (i < 1 || i >= grid.side - 1 || j < 1 || j >= grid.side - 1) return
      return { x: distance(i), s: grid.center + distance(j) }
    }
    t += Math.max(0.1, Math.min(3, above * 0.23))
  }
}

export function fieldDesk(
  root: HTMLElement,
  land: Basin,
  redraw: () => void,
  focus: (at?: Site) => void,
) {
  const pane = root.querySelector<HTMLElement>('.catchment')!
  const pin = root.querySelector<HTMLElement>('.site-pin')!
  const find = <T extends HTMLElement = HTMLElement>(s: string) => pane.querySelector<T>(s)!
  const f = land.fields
  const positions: { A: Site; B: Site; picked?: Site } = { ...banks }
  let selected: keyof typeof positions = 'B'
  let lens = 0
  let notice = ''
  let remaining = 0
  let forest = false
  const growth = formationDesk(pane, land, () => apply())
  const at = () => positions[selected]!
  const forcing = ['stage', 'rain', 'wind'] as const
  const print = (x: number) => Number(x.toFixed(4))
  const metric = (k: string, v: string) => `<div class="metric"><span>${k}</span><b>${v}</b></div>`
  find('pre').textContent =
    declarations.match(/export const autumn = \{[^}]+\}/)?.[0] ?? JSON.stringify(autumn)
  function refresh() {
    if (pane.hidden) return
    const site = at(),
      p = f.sample(site),
      weather = f.weather
    pin.textContent = selected === 'picked' ? '＋' : selected
    pane.dataset.mode = forest ? 'forest' : 'river'
    find('.formation').hidden = !forest
    find('.river-study').hidden = forest
    find('[data-mode="forest"]').setAttribute('aria-pressed', String(forest))
    find('[data-mode="river"]').setAttribute('aria-pressed', String(!forest))
    find('[data-day]').textContent = f.day + '일째' + (remaining ? ' · ' + remaining + '일 진행 중' : '')
    pane.querySelectorAll<HTMLButtonElement>('[data-next]').forEach((b) => (b.disabled = remaining > 0))
    pane
      .querySelectorAll<HTMLElement>('[data-lens]')
      .forEach((b, i) => b.setAttribute('aria-pressed', String(i === lens)))
    pane
      .querySelectorAll<HTMLElement>('[data-site]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.site === selected)))
    const [, low, high, color] = lenses[lens]
    find('.ramp').hidden = !lens
    find('.ramp i').style.background =
      lens === 6
        ? 'linear-gradient(90deg,#0c4c42,#eae1bf,#ed8e30)'
        : `linear-gradient(90deg,#f0e0bd,${color})`
    find('.ramp span').textContent = low
    find('.ramp span:last-child').textContent = high
    pane.dataset.lens = String(lens)
    if (forest) {
      find('[data-day]').textContent = f.stand.plan.years + '년'
      growth.update(selected === 'picked' ? site : undefined)
      return
    }
    find('.field-values').innerHTML = [
      metric(
        '지표고 / 연결 수위',
        print(p.height) + ' / ' + (Number.isFinite(p.threshold) ? print(p.threshold) : '> 8') + ' m',
      ),
      metric('강물 깊이 / 침수 이력', print(p.depth) + ' m · ' + p.days + '일'),
      metric('뿌리층 수분 / 표면 잔류수', percent(p.moisture) + ' · ' + p.surface.toFixed(1) + ' mm'),
      metric('일조 / 바람 노출', percent(p.light) + ' · ' + p.wind.toFixed(2) + '×'),
      metric('수관 / 초본 피복', percent(p.crown) + ' · ' + percent(p.grass)),
    ].join('')
    find('.site-values').innerHTML = [
      metric('좌표 (x, s)', site.x.toFixed(2) + ', ' + site.s.toFixed(2)),
      metric('이곳의 강수량', p.rain.toFixed(1) + ' mm/일'),
      metric('저장량 / 한도', p.soil.toFixed(1) + ' / ' + p.capacity.toFixed(1) + ' mm'),
      metric('초본 씨앗 공급 지수', percent(p.seeds)),
    ].join('')
    find('.cause').textContent =
      notice ||
      (p.connected
        ? p.depth === 0
          ? '강물이 지면에 막 닿았습니다.'
          : '강물이 닿았습니다. 날짜를 넘겨 침수 영향을 확인하세요.'
        : weather.stage >= p.height
          ? '수면보다 낮지만 강으로 이어지는 길이 막혀 있습니다.'
          : p.days
            ? '물이 빠진 자리입니다. 침수 이력과 토양 수분이 남아 있습니다.'
            : selected === 'B' && land.key === 703
              ? '수위를 6 m로 올린 뒤 B 물길을 열어 보세요.'
              : '지표가 현재 강 수위보다 높습니다.')
    for (const key of forcing) {
      find<HTMLInputElement>('#' + key).value = String(weather[key])
      find<HTMLOutputElement>('output[for="' + key + '"]').value =
        print(weather[key]) + { stage: ' m', rain: ' mm/일', wind: '×' }[key]
    }
    find('[data-cut]').textContent = weather.open ? 'B 물길 닫기' : 'B 물길 열기'
    find('[data-cut]').setAttribute('aria-pressed', String(weather.open))
    find<HTMLButtonElement>('[data-cut]').disabled = land.key !== 703
    find<HTMLButtonElement>('[data-site="picked"]').disabled = !positions.picked
    pane.dataset.site = selected
    pane.dataset.connected = String(p.connected)
    pane.dataset.day = String(f.day)
  }
  function apply(message = '') {
    notice = message
    refresh()
    redraw()
  }
  function locate(key: keyof typeof positions) {
    if (!positions[key]) return
    selected = key
    focus(at())
    apply()
  }
  for (const key of forcing) {
    const control = find<HTMLInputElement>('#' + key)
    control.oninput = () => {
      f.set({ [key]: control.valueAsNumber })
      apply()
    }
  }
  function open(showForest = false) {
    pane.hidden = false
    forest = showForest
    remaining = 0
    growth.stop()
    lens = 0
    if (forest) {
      selected = 'B'
      focus()
      apply()
    } else locate('B')
  }
  pane.onclick = (e) => {
    const key = (e.target as HTMLElement).closest('button')?.dataset
    if (!key) return
    if (key.mode) return open(key.mode === 'forest')
    if (forest && key.lens === undefined) return growth.action(key)
    if (key.site) return locate(key.site as keyof typeof positions)
    if (key.lens !== undefined) lens = Number(key.lens)
    else if (key.high !== undefined) f.set({ stage: 6 })
    else if (key.low !== undefined) f.set({ stage: 0 })
    else if (key.cut !== undefined) f.set({ open: !f.weather.open })
    else if (key.next) remaining = Number(key.next)
    else if (key.gap !== undefined) {
      const n = f.clearGap(at())
      return apply(
        n
          ? `나무 ${n}그루를 걷어 냈습니다. 하루 뒤 풀의 변화를 살펴보세요.`
          : '이 반경에 남은 나무가 없습니다.',
      )
    } else if (key.reset !== undefined) {
      remaining = 0
      f.reset()
      lens = 0
    } else return
    apply()
  }
  function place(pose: Pose) {
    if (pane.hidden || (forest && selected !== 'picked')) {
      pin.hidden = true
      return
    }
    const { x, s } = at()
    const dx = x - pose.x,
      ds = s - pose.s,
      dy = f.floor(x, s) - pose.y
    const front = dx * Math.sin(pose.yaw) + ds * Math.cos(pose.yaw)
    const z = front * Math.cos(pose.pitch) + dy * Math.sin(pose.pitch)
    const span = 2 * z * Math.tan(pose.fov / 2)
    const u = 0.5 + ((dx * Math.cos(pose.yaw) - ds * Math.sin(pose.yaw)) * 9) / (16 * span)
    const v = 0.5 - (dy * Math.cos(pose.pitch) - front * Math.sin(pose.pitch)) / span
    pin.hidden = z < 0.1 || u < 0 || u > 1 || v < 0 || v > 1
    pin.style.left = u * 100 + '%'
    pin.style.top = v * 100 + '%'
  }
  return {
    get mode() {
      return pane.hidden ? 0 : lens
    },
    open,
    step() {
      if (pane.hidden) return
      if (forest) return growth.step()
      if (!remaining) return
      f.advance(1)
      remaining--
      apply()
    },
    close() {
      growth.stop()
      remaining = 0
      pane.hidden = pin.hidden = true
      lens = 0
    },
    place,
    select(pose: Pose, u: number, v: number) {
      const point = groundAt(land, pose, u, v)
      if (!point) return apply('지형 위의 한 곳을 선택하세요.')
      positions.picked = point
      selected = 'picked'
      apply()
    },
  }
}
