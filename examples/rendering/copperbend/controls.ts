import theme from './screen.css?raw'
import forest from './forest.ts?raw'
import { planting } from './forest'
import { fieldPanel } from './field-panel'

const paths = {
  play: 'M7 4 20 12 7 20Z',
  pause: 'M8 5v14m8-14v14',
  restart: 'M3 11a9 9 0 1 1 2 7M3 6v5h5',
  peak: 'M2 19 9 5l4 8 3-5 6 11ZM6 11l3 2 2-2',
  river: 'M2 7q2-3 5 0t5 0 5 0 5 0M2 12q2-3 5 0t5 0 5 0 5 0M2 17q2-3 5 0t5 0 5 0 5 0',
  pine: 'M12 2 6 10h3l-5 7h16l-5-7h3ZM12 17v5',
  high: 'M12 21 2 10l10-7 10 7ZM12 21V10m-10 0h20',
  meadow:
    'M12 22V12M12 21q-6-1-7-6 6 0 7 6Zm0-2q5-1 7-6-6 0-7 6ZM12 4C9-2 4 4 8 7 1 9 6 15 10 11c1 6 8 4 6-1 6 1 6-7 0-6 1-4-4-4-4 0Zm0 3v1',
  reeds:
    'M4 20h16M8 17Q8 7 4 6M12 17V9m4 8q0-5 4-11M10.5 4a1.5 1.5 0 0 1 3 0v4a1.5 1.5 0 0 1-3 0ZM16 9l3-6',
  grove: 'M4 20 16 8M6 18Q0 8 13 6q6-1 8-4c0 14-5 21-15 16ZM11 13h6m-6 0V9',
  field:
    'M2 20c7-7 13-9 20-8M10 21c4-3 8-5 12-5M2 12q5 0 8 3M7 3v6m-3-3 3 3 3-3M16 7a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  basin: 'M12 2C10 6 5 10 5 14a7 7 0 0 0 14 0c0-4-5-8-7-12ZM8 14c1-2 3-2 4 0s3 2 4 0',
  inspect:
    'M3 6h4m4 0h10M3 18h10m4 0h4M3 12h11m4 0h3M9 4a2 2 0 1 0 .001 4A2 2 0 0 0 9 4m7 6a2 2 0 1 0 .001 4A2 2 0 0 0 16 10m-1 6a2 2 0 1 0 .001 4A2 2 0 0 0 15 16',
  meter: 'M2 12h5l3-9 4 18 3-9h5',
  full: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4.5 2.6q-1.5.7-1.5 2.4m0 3v.1',
}
export type Action = keyof typeof paths
export function icon(name: Action) {
  return `<svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" stroke-width="${name === 'pause' ? 3.5 : 1.65}" stroke-linecap="round" stroke-linejoin="round" fill="${name === 'play' ? 'currentColor' : 'none'}" aria-hidden="true"><path d="${paths[name]}"/></svg>`
}
const actions: [Action, string][] = [
  ['play', '능선 비행 · Space'],
  ['restart', '초기화 · R'],
  ['peak', '굽이치는 강 · 1'],
  ['river', '물가 · 2'],
  ['pine', '침엽수 능선 · 3'],
  ['high', '계곡 상공 · 4'],
  ['meadow', '들꽃 비탈 · 5'],
  ['reeds', '물가 산책길 · 6'],
  ['grove', '강둑 숲길 · 7'],
  ['field', '강변 초원 하강 · 8'],
  ['basin', '유역 실험 · 9'],
  ['inspect', '식생 편집 · I'],
  ['meter', '실시간 측정 · G'],
  ['help', '조작 안내 · ?'],
  ['full', '전체 화면 · F'],
]
export const cameras: Action[] = ['peak', 'river', 'pine', 'high', 'meadow', 'reeds', 'grove', 'field']
export function controls(host: HTMLElement) {
  const root = document.createElement('main')
  root.id = 'copperbend'
  root.innerHTML = `
  <style>${theme}</style>
  <section class="landscape">
    <canvas tabindex="0" aria-label="산과 강을 따라 펼쳐진 숲. 드래그로 둘러보고 클릭하면 숲을 조사합니다."></canvas>
    <i class="pin" hidden></i>
    <span class="site-pin" hidden></span>
    <div class="loading" role="status" aria-label="지형과 숲을 준비하고 있습니다"><i></i></div>
  </section>
  <nav aria-label="장면 조작" hidden>
    ${actions.map(([id, label]) => `<button type="button" data-action="${id}" aria-label="${label}" title="${label}">${icon(id)}</button>`).join('')}
    <div class="progress"></div>
  </nav>
  <aside class="panel inspector" hidden>
    <header>숲 조사<button data-close aria-label="조사 닫기">×</button></header>
    <small class="region"></small>
    <div class="readings"></div>
    <label for="cover">나무 표시 비율 <output for="cover"></output></label>
    <input id="cover" type="range" min="0" max="100" step="1" value="${planting.density * 100}">
    <div class="layers">
      <label><input type="checkbox" data-grass>풀과 들꽃</label>
      <label><input type="checkbox" data-far-grass>원경의 풀</label>
      <label><input type="checkbox" data-detail>잔가지와 어린잎</label>
      <label><input type="checkbox" data-surface>나무껍질과 잎 결</label>
    </div>
    <div class="history"><button data-thin>25%로 비교</button><button data-undo>원복</button><button data-redo>재적용</button></div>
    <details><summary>forest.ts · planting</summary>
      <pre></pre><p class="live-value">현재 입력 <code></code></p>
      <p class="layer-values"><code></code></p>
      <p>고정한 시점에서 값 하나씩 비교합니다. 원경의 풀을 끄면 먼 비탈의 포기와 지표 무늬가 사라집니다. 잔가지와 어린잎은 가까운 나무에서 보입니다. 나무껍질과 잎 결은 같은 형상 위의 표면 질감과 빛 반응을 비교합니다. 원본 파일에는 저장되지 않습니다.</p>
    </details>
    <small>선택한 구역에서 수직으로 들어오는 빛의 비율은 수관을 복셀로 근사한 추정값입니다.</small>
  </aside>
  ${fieldPanel}
  <aside class="panel stats" hidden>
    <header>실시간 측정<button data-close aria-label="측정 닫기">×</button></header>
    <small></small><div class="traces"></div>
  </aside>
  <aside class="panel keys" hidden>
    <header>조작 안내<button data-close aria-label="안내 닫기">×</button></header>
    <div>
      <span>산책 또는 비행 · 일시 정지</span><kbd>Space</kbd>
      <span>강 · 물가 · 능선 · 상공</span><kbd>1 – 4</kbd>
      <span>들꽃 비탈 · 물가 · 강둑</span><kbd>5 – 7</kbd>
      <span>강변 초원 하강</span><kbd>8</kbd>
      <span>유역 실험 · 수위와 식생</span><kbd>9</kbd>
      <span>숲의 형성 · 씨앗과 수종</span><kbd>0</kbd>
      <span>화면 고정 · 원경의 풀 전환</span><kbd>V</kbd>
      <span>숲 조사 · 식생 편집</span><kbd>클릭 / I</kbd>
      <span>시선 이동</span><kbd>드래그 / 방향키</kbd>
      <span>이동</span><kbd>W A S D</kbd>
      <span>하강 · 상승 · 가속</span><kbd>Q E · Shift</kbd>
      <span>측정 · 조작 숨김</span><kbd>G · H</kbd>
      <span>시점과 식생 초기화</span><kbd>R</kbd>
    </div>
    <p>8에서 재생하면 15초 동안 같은 풀밭을 향해 내려갑니다. V로 멈춰 비교하고 Space로 이어 갑니다. 5~7은 숲길 산책, 1~4는 능선 비행입니다. 직접 움직이면 재생이 멈춥니다.</p>
  </aside>`
  host.replaceChildren(root)
  const q = <T extends HTMLElement = HTMLElement>(s: string) => root.querySelector<T>(s)!
  const panel = {
    inspect: q('.inspector'),
    meter: q('.stats'),
    help: q('.keys'),
    basin: q('.catchment'),
  }
  const button = (action: Action) => q<HTMLButtonElement>('[data-action="' + action + '"]')
  const bar = q('nav')
  const source =
    forest.match(/export const planting = \{[^}]+\}/)?.[0] ?? JSON.stringify(planting, null, 2)
  q('pre').textContent = source
  const canvas = q('canvas') as HTMLCanvasElement
  return { root, q, panel, button, bar, canvas }
}
