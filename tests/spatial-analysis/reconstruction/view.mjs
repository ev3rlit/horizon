// Render only frozen Everlight graphs. Neither original samples nor directory access are needed.
import { asset } from './assets.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { captures } from '../../../docs/features/procedural-material/catalog/improvement/light.mjs'
import { decoded } from '../structure/score.mjs'
const d = 'docs/features/spatial-analysis/evidence-reconstruction'
const read = (x) => JSON.parse(readFileSync(d + '/' + x + '.json'))
const summary = read('summary')
const encode = (x) =>
  Math.round(255 * Math.min(1, Math.max(0, x < 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055)))
const contact = new PNG({ width: 6 * 132 - 4, height: 2 * 132 - 4 })
const names = ['모래', '진흙', '판재', '벽돌', '콘크리트', '암석']
const keys = ['B', 'S', 'new']
const labels = ['기존 B', '이전 골격 마감', '새 재합성']
const list = summary.results.filter((r) => r.seed === 101)
const images = []
function render(id, mode, n) {
  const doc = asset('base', id)
  const result = read(id + '-101')[mode]
  const { samples } = decoded(
    'artifacts/spatial-reconstruction/' + id + '-' + mode + '.f32',
    doc,
    result.sha256,
  )
  const plane = captures(samples),
    ball = captures(samples, 'sphere')
  const height = samples.heightM
  const mean = height.reduce((a, b) => a + b, 0) / height.length
  const sd = Math.sqrt(height.reduce((a, b) => a + (b - mean) ** 2, 0) / height.length)
  return [plane.diffuse, plane.directional, plane.hdri, ball.hdri, samples.color, null, null].map(
    (v, view) => {
      const png = new PNG({ width: 128, height: 128 })
      for (let i = 0; i < height.length; i++) {
        for (let c = 0; c < 3; c++) {
          const x = view === 5 ? 0.5 + (height[i] - mean) / (6 * sd) : samples.roughness[i]
          png.data[i * 4 + c] = v ? encode(v[i * 3 + c]) : Math.round(255 * Math.max(0, Math.min(1, x)))
        }
        png.data[i * 4 + 3] = view === 3 ? ball.mask[i] * 255 : 255
      }
      if (view === 0 && mode !== 'S')
        PNG.bitblt(png, contact, 0, 0, 128, 128, n * 132, mode === 'B' ? 0 : 132)
      return 'data:image/png;base64,' + PNG.sync.write(png).toString('base64')
    },
  )
}
const pct = (x) =>
  Math.abs(x) < 1e-7 ? '유지' : (Math.abs(x) * 100).toFixed(1) + '% ' + (x > 0 ? '감소' : '증가')
const namesByKey = { step: '높이 폭', axis: '방향 분포', pitch: '반복 상관', size: '입자 지름' }
const rows = list
  .map((r, n) => {
    const { id } = r
    images.push(keys.map((k) => render(id, k, n)))
    const all = summary.results.filter((x) => x.id === id)
    const lengths = ['size', 'step'].includes(r.metric)
    const fmt = (x) => (lengths ? (x * 1000).toFixed(4) + ' mm' : x.toFixed(5))
    const table = all
      .map(
        (x) =>
          '<tr><td>' +
          x.seed +
          '</td><td>' +
          fmt(x.primary[0]) +
          '</td><td>' +
          fmt(x.primary[2]) +
          '</td><td class="' +
          (x.retained ? '' : 'bad') +
          '">' +
          pct(x.fractions.primary) +
          '</td><td>' +
          pct(x.fractions.bands) +
          '</td><td>' +
          pct(x.fractions.relations) +
          '</td></tr>',
      )
      .join('')
    return `<section><header><h2>${names[n]} <small>${id}</small></h2><a href="../../../../libraries/materials/reconstructions/base/${id}.json">생성 IR ↗</a></header><div class="grid"><div class="strip">${keys.map((k, j) => '<figure><img alt="' + names[n] + ' ' + labels[j] + '"><figcaption>' + labels[j] + '</figcaption></figure>').join('')}</div><div class="details"><strong>${namesByKey[r.metric]} 오차</strong> · ${all.filter((z) => z.joint).length}/3 시드에서 네 조건 충족<div class="scroll"><table><thead><tr><th>시드</th><th>B</th><th>새 IR</th><th>주 오차</th><th>질감</th><th>PBR 관계</th></tr></thead><tbody>${table}</tbody></table></div><small>101의 구조 검사　${r.structure.map((s, j) => labels[j] + ' ' + { pass: '통과', need: '근거 부족', fail: '실패' }[s]).join(' · ')}</small></div></div></section>`
  })
  .join('')
const html = `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Everlight · 6종 재합성 비교</title>
<style>*{box-sizing:border-box}body{background:#101616;color:#e9ece5;font:15px/1.55 system-ui;margin:0}main,nav{max-width:1280px;margin:auto;padding:24px}h1{font-size:clamp(25px,4vw,43px);letter-spacing:-.04em;margin:12px 0}p,small,figcaption{color:#afbfbb}small{font-weight:400;font-size:13px}nav{position:sticky;top:0;background:#101616f7;padding:12px 0;display:flex;gap:6px;flex-wrap:wrap}button{border-radius:6px;border:1px solid #425453;background:#192523;color:inherit;padding:9px 14px;cursor:pointer}button[aria-pressed=true]{background:#a5edcc;color:#073326}section{border-top:1px solid #33413f;padding:8px 0 24px}header{display:flex;align-items:center;justify-content:space-between}h2{font-size:22px}a,strong{color:#a5edcc}.bad{color:#ffac89}.grid{display:grid;grid-template-columns:45% minmax(0,1fr);gap:22px;align-items:center}.strip{display:flex;gap:8px}figure{flex:1;margin:0;text-align:center}img{width:100%;aspect-ratio:1;display:block;margin-bottom:6px;border-radius:4px}table{font-variant-numeric:tabular-nums;font-size:13px;margin:10px 0;border-collapse:collapse;width:100%;white-space:nowrap;text-align:right}th,td{border-bottom:1px solid #283a36;padding:7px 5px}th{color:#9bada7}.scroll{overflow:auto}.details{min-width:0}@media(max-width:990px){.grid{grid-template-columns:100%}main{padding:16px}button{padding:7px 11px}}</style>
<main><small>EVERLIGHT　 /　 SPATIAL ANALYSIS　 /　 128 × 128</small>
<h1>Poly Haven 6종의 절차적 재합성</h1>
<p>시드 101의 절차적 표면 세 가지를 같은 조건에서 비교합니다. 원본은 평가에만 사용했습니다. 표는 각 시드에서 B 대비 오차가 얼마나 달라졌는지 나타냅니다. 구조 통과, 주 오차 유지 또는 개선, 질감과 PBR 관계 오차 각각 감소를 함께 확인했습니다.</p>
<nav>${['확산광', '사광', '스튜디오', '구 표면', '밑색', '상대 높이', '거칠기'].map((t) => '<button>' + t + '</button>').join('')}</nav>
<small>높이는 표면마다 평균 ±3표준편차를 흑백으로 표시합니다. 거칠기는 모든 표면에 0~1을 적용합니다. 점수는 지각 품질의 백분율이 아닙니다.</small>
${rows}<script>const data=${JSON.stringify(images)}; const buttons=Array.from(document.querySelectorAll('button'));function show(i){buttons.forEach((b,j)=>b.setAttribute('aria-pressed',j===i)); document.querySelectorAll('img').forEach((img,n)=>img.src=data[Math.floor(n/3)][n%3][i])}buttons.forEach((b,i)=>b.onclick=()=>show(i));show(0)</script></main></html>`
writeFileSync(d + '/comparison.html', html)
writeFileSync(d + '/comparison.png', PNG.sync.write(contact))
