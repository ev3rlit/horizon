import type { Basin } from './basin'
import type { Site } from './flood'
import { formation, decade, maxSupply } from './succession'
import source from './succession.ts?raw'

const ranges = [
  { key: 'rain', label: '강수량', max: 6, step: 0.25, unit: ' mm/일' },
  { key: 'wind', label: '바람', max: 3, step: 0.25, unit: '×' },
  { key: 'stage', label: '강 수위', max: 8, step: 0.25, unit: ' m' },
  { key: 'conifer', label: '침엽수 씨앗', max: 100 * maxSupply, step: 5, unit: '%' },
  { key: 'broadleaf', label: '활엽수 씨앗', max: 100 * maxSupply, step: 5, unit: '%' },
] as const
const ages = Array.from({ length: formation.years / decade + 1 }, (_, i) => i * decade)
const count = new Intl.NumberFormat('ko-KR')
export const formationPanel = `
<div class="formation" hidden>
  <div class="forest-head"><span>유역 전체</span><b data-population></b></div>
  <div class="forest-share"><i></i><i></i></div>
  <div class="forest-key"><span></span><span></span></div>
  <div class="forest-history"></div>
  <div class="ages" role="group" aria-label="숲이 형성된 기간">
   ${ages.map((t) => `<button data-years="${t}">${t}년</button>`).join('')}
  </div>
  <div class="history clock"><button data-grow>0년부터 보기</button><button data-defaults>기본 조건</button></div>
  <div class="regime">
    ${ranges
      .map(
        ({
          key,
          label,
          max,
          step,
        }) => `<div><label for="form-${key}">${label}<output for="form-${key}"></output></label>
      <input type="range" id="form-${key}" min="0" max="${max}" step="${step}"></div>`,
      )
      .join('')}
  </div>
  <div class="nearby"></div>
  <small>연도나 조건을 바꾸면 같은 지형에서 처음부터 다시 자랍니다. 기존 침수 이력과 벌목은 초기화됩니다.</small>
  <details><summary>succession.ts · formation</summary><pre></pre>
  <p>10년마다 비어 있는 곳에서 두 수종이 경쟁합니다. 먼저 자란 나무는 이웃에 씨앗을 공급하고 빛과 물을 나눠 씁니다. 씨앗 100%가 기본 유입량이며, 200%로 높이면 외부에서 두 배의 씨앗이 들어옵니다.</p></details>
</div>`

export function formationDesk(pane: HTMLElement, land: Basin, refresh: () => void) {
  const find = <T extends HTMLElement = HTMLElement>(s: string) =>
    pane.querySelector<T>('.formation ' + s)!
  const f = land.fields
  const inputs = ranges.map((r) => ({
    ...r,
    slider: find<HTMLInputElement>('#form-' + r.key),
    out: find<HTMLOutputElement>('output[for="form-' + r.key + '"]'),
  }))
  find('pre').textContent =
    source.match(/export const formation = \{[^}]+\}/)?.[0] ?? JSON.stringify(formation)
  let due = 0
  function replay(years: number, run = false) {
    const settings = { ...f.stand.plan, years }
    const climate = { ...f.stand.weather }
    for (const { key, slider } of inputs) {
      if (key === 'conifer' || key === 'broadleaf') settings[key] = slider.valueAsNumber / 100
      else climate[key] = slider.valueAsNumber
    }
    f.reform(settings, climate)
    due = run && years < formation.years ? performance.now() + 1000 : 0
    refresh()
  }
  for (const { slider, out, unit } of inputs) {
    slider.oninput = () => {
      due = 0
      out.value = slider.value + unit
      find('[data-grow]').textContent = '0년부터 보기'
    }
    slider.onchange = () => replay(f.stand.plan.years)
  }
  function update(at?: Site) {
    const { plan, weather, conifer, broadleaf, cohortSizes, local } = f.stand
    for (const { slider, out, key, unit } of inputs) {
      slider.value = String(key === 'conifer' || key === 'broadleaf' ? plan[key] * 100 : weather[key])
      out.value = slider.value + unit
    }
    find('[data-grow]').textContent = due ? '멈추기' : '0년부터 보기'
    find('[data-population]').textContent = count.format(land.population) + ' 그루'
    find('.forest-key span').textContent = '침엽수 ' + count.format(conifer)
    find('.forest-key span:last-child').textContent = '활엽수 ' + count.format(broadleaf)
    find('.forest-share i').style.width = (100 * conifer) / (land.population || 1) + '%'
    find('.forest-share i:last-child').style.width = (100 * broadleaf) / (land.population || 1) + '%'
    const total = cohortSizes.reduce((n, k) => n + k, 0)
    find('.forest-history').textContent = total
      ? `정착한 ${count.format(total)}그루 중 ${count.format(local)}그루는 이웃 나무에서 온 씨앗입니다.`
      : plan.years
        ? '이 조건에서 정착한 나무가 없습니다.'
        : '나무가 없는 들판에서 시작합니다.'
    pane
      .querySelectorAll<HTMLElement>('[data-years]')
      .forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.years) === plan.years)))
    const note = find('.nearby')
    if (!at) {
      note.textContent = '지면을 눌러 주변 58 m × 58 m의 숲을 조사하세요.'
      return
    }
    let pines = 0,
      leaves = 0
    for (const patch of land.patches) {
      if (Math.abs(patch.x - at.x) > patch.radius + 29 || Math.abs(patch.s - at.s) > patch.radius + 29)
        continue
      const a = patch.trees
      for (let t = 0; t < a.length; t += 4) {
        const dx = a[t] - at.x,
          ds = a[t + 2] - at.s
        if (dx < -29 || dx >= 29 || ds < -29 || ds >= 29) continue
        if (Math.floor(a[t + 3] / 32) % 32 >= 16) leaves++
        else pines++
      }
    }
    const site = f.sample(at)
    note.textContent = `58 m × 58 m · 침엽수 ${pines} · 활엽수 ${leaves}\n수분 ${Math.round(site.moisture * 100)}% · 일조 ${Math.round(site.light * 100)}% · 바람 ${site.wind.toFixed(2)}×`
  }
  return {
    update,
    stop() {
      due = 0
    },
    step() {
      if (due && performance.now() >= due) replay(f.stand.plan.years + decade, true)
    },
    action(key: DOMStringMap) {
      if (key.years !== undefined) replay(Number(key.years))
      else if (key.grow !== undefined) {
        if (due) {
          due = 0
          refresh()
        } else replay(0, true)
      } else if (key.defaults !== undefined) {
        due = 0
        f.reset()
        refresh()
      }
    },
  }
}
