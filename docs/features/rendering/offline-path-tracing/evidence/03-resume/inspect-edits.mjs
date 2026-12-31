// Generate an offline, portable split view. Every displayed PNG is from edit-plates.mjs.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const [root, target] = process.argv.slice(2)
const rows = JSON.parse(readFileSync(join(root, 'evidence/edits.json')))
const stable = JSON.parse(readFileSync(join(root, 'evidence/stable-lights.json')))
const frames = {}
for (const [name, edits] of Object.entries(rows)) {
  for (const [id, shot] of Object.entries(edits)) {
    if (id === 'reset') continue
    const key = name + '-' + id
    const file = join(root, 'edits', key + (shot.warm ? '-print' : '') + '.png')
    const bytes = readFileSync(file)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), shot.warm ?? shot.image)
    assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], shot.frame.size)
    frames[key] = 'data:image/png;base64,' + bytes.toString('base64')
  }
}
assert.equal(Object.keys(frames).length, 9)
const { original, reverse, dark, flat, dust } = rows.detail
const number = (n) => n.toLocaleString('ko-KR', { maximumFractionDigits: 1 })
const shoulder = ({ means: m }) => number(m.left.radiance) + ' / ' + number(m.right.radiance)
const choices = [
  [
    'detail-reverse',
    '해 반전',
    'sunSide',
    '1 → −1',
    '좌우 어깨의 밝기가 뒤바뀝니다. 왼쪽과 오른쪽의 선형 휘도는 ' +
      shoulder(original) +
      '에서 ' +
      shoulder(reverse) +
      '로 바뀌었습니다.',
  ],
  [
    'detail-dark',
    '틈 소등',
    'seam',
    '6,500 → 0',
    '틈을 지나는 측정 영역에서 방출 휘도는 ' +
      number(original.means.seam.emission) +
      '에서 ' +
      number(dark.means.seam.emission) +
      '으로 줄었습니다. 하늘과 해는 그대로입니다.',
  ],
  [
    'detail-dust',
    '먼지',
    'dust',
    '0.18 → 0.60',
    '외장의 먼지 혼합량을 높였습니다. 표면까지의 거리는 그대로이고, 기본 표시에서 ' +
      number(dust.change.changedPixels) +
      '픽셀의 색이 달라졌습니다.',
  ],
  [
    'detail-flat',
    '마모 깊이',
    'depthM',
    '4 mm → 0 mm',
    '마모 무늬는 남겨 두고 굴곡만 제거했습니다. 중앙 광선 ' +
      number(flat.change.changedDepth) +
      '개의 적중 거리가 달라졌습니다. 상단 판의 모서리를 확대해 보세요.',
  ],
  [
    'structure-scanOff',
    '구조물 스캔',
    'gain',
    '1 → 0',
    '파동과 고리의 빛을 끄면 뒤의 벽이 드러납니다. 같은 삼각형에서 처음 보이는 물체가 바뀐 픽셀은 ' +
      number(rows.structure.scanOff.change.changedIDs) +
      '개입니다.',
  ],
  [
    'desert-scanOff',
    '사막 스캔',
    'gain',
    '1 → 0',
    '지표의 등고선과 눈금을 끕니다. 부유체의 틈에서 나온 빛은 남아 있습니다. 두 화면에서 같은 발광 표본을 확인한 픽셀은 ' +
      number(stable.desert.seam.pixels) +
      '개입니다.',
  ],
]
writeFileSync(
  target,
  `<!doctype html>
<html lang="ko">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Everlight · 같은 장면, 한 가지 편집</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#f2eee4;background:#171816;font:15px/1.7 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",sans-serif;word-break:keep-all}
main{width:min(1200px,100%);min-height:100dvh;margin:auto;display:grid;grid-template-columns: minmax(0,1.65fr) minmax(316px,1fr);align-items:center;gap:clamp(24px,4vw,68px);padding:24px}
section{min-width:0}figure{position:relative;margin:auto;overflow:hidden;width:min(100%,calc((100dvh - 104px)*var(--r)));aspect-ratio:var(--r);background:#24251f;isolation:isolate;--at:50%}
img{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;user-select:none}
#base{clip-path:inset(0 calc(100% - var(--at)) 0 0)}
#line{position:absolute;inset:0 auto 0 var(--at);width:1px;background:white;box-shadow:0 0 2px #111}
#line:after{content:'‹  ›';position:absolute;top:50%;left:0;transform:translate(-50%,-50%);padding:1px 9px 4px;background:#f8f6ef;color:#111;border-radius:30px;font:19px/1.4 system-ui;white-space:pre}
input{position:absolute;margin:0;inset:0;cursor:ew-resize;width:100%;height:100%;opacity:0;touch-action:pan-y}
figure:focus-within{outline:2px solid #f3c087;outline-offset:3px}
figcaption{position:absolute;top:15px;left:16px;right:16px;display:flex;justify-content:space-between;font:600 12px/1.8 system-ui;color:white}
figcaption span{background:#191916be;border-radius:2px;padding:2px 10px}
small,code,.tag{font:12px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.075em;color:#c7c1b6}
.tag{color:#f4c385}h1{letter-spacing:-.04em;font-size:clamp(24px,2.35vw,36px);line-height:1.25;font-weight:650;margin:16px 0}
p{color:#cac8c3;margin:8px 0 18px}
nav,footer{display:flex;gap:8px;flex-wrap:wrap}
footer{margin-top:12px;justify-content:center}
button,a{touch-action:manipulation;background:transparent;color:inherit;border:1px solid #53544e;text-decoration:none;padding:8px 14px;border-radius:5px;font:inherit;cursor:pointer}
button:hover,a:hover{border-color:#fae8c8}
button[aria-pressed=true]{background:#f4e4c5;color:#151613;border-color:transparent}
footer button,footer a{border:0;color:#cac8bf;font-size:13px;padding:4px 12px}
footer button:hover,footer a:hover{color:white}
article{margin:25px 0 16px;padding:23px 0 12px;border-block:1px solid #464842;min-height:175px}
article code{color:#ffce90;font-size:15px;letter-spacing:.025em}small{letter-spacing:0}
@media(max-width:740px){main{grid-template-columns:minmax(0,1fr);padding:16px;align-content:start;gap:16px}figure{width:min(100%,calc(60dvh * var(--r)))}h1{margin:6px 0 12px}p{font-size:14px}article{min-height:0;margin:14px 0;padding:12px 0 0}button{font-size:14px;padding:7px 12px}footer{gap:4px}}
</style>
<main>
<section>
<figure id="stage" style="--r:0.7142857142857143">
<img id="edited" alt="편집 후"><img id="base" alt="원본">
<figcaption><span id="left">원본</span><span id="right"></span></figcaption>
<div id="line"></div><input type="range" min="0" max="100" value="50" aria-label="원본이 보이는 비율" id="split">
</figure>
<footer><button data-at="100">원본</button><button data-at="50">반씩 보기</button><button data-at="0">편집본</button><a id="full" target="_blank" rel="noopener">크게 보기 ↗</a></footer>
</section>
<section>
<div class="tag">EVERLIGHT &nbsp; / &nbsp; CPU &nbsp;·&nbsp; 64 SPP</div>
<h1>같은 장면, 한 가지 편집</h1>
<p>화면을 좌우로 밀거나 화살표 키로 두 렌더링을 비교하세요.</p>
<nav id="nav" aria-label="편집 선택"></nav>
<article aria-live="polite"><code id="field"></code><p id="explain"></p></article>
<small id="data"></small>
</section>
</main>
<script>
const choices=${JSON.stringify(choices)}, frames=${JSON.stringify(frames)}
const el=id=>document.getElementById(id)
let current=0, large
function move(value){
 el('split').value=value
 el('stage').style.setProperty('--at',value+'%')
 el('left').style.visibility=value<18?'hidden':'visible'
 el('right').style.visibility=value>80?'hidden':'visible'
 el('line').hidden=value==0||value==100
 el('split').setAttribute('aria-valuetext','원본 '+value+'%')
 const [key]=choices[current]
 const link=el('full'),src=value==100?el('base').src:frames[key]
 if (link.dataset.key!==(value==100?'base'+key:key)) {
   if(large)URL.revokeObjectURL(large)
   large=URL.createObjectURL(new Blob([Uint8Array.from(atob(src.split(',')[1]),c=>c.charCodeAt(0))],{type:'image/png'}))
   link.href=large;link.dataset.key=value==100?'base'+key:key
   link.textContent=(value==100?'원본':'편집본')+' 확대 ↗'
 }
}
function select(i){
 current=i
 const [key,title,field,setting,observation]=choices[i]
 const shot=key.split('-')[0],detail=shot==='detail',wide=shot==='desert'
 el('stage').style.setProperty('--r',wide?1939/811:detail?950/1330:1024/1536)
 el('edited').src=frames[key]
 el('base').src=frames[shot+'-original']
 el('right').textContent=title
 el('field').textContent=field+'   '+setting
 el('explain').textContent=observation
 el('data').textContent='7.68 s  ·  Seed 1306  ·  '+(wide?'1939 × 811  ·  −4 EV, 발광 강조':detail?'950 × 1330  ·  −4 EV, 발광 강조':'1024 × 1536  ·  0 EV')
 Array.from(el('nav').children).forEach((b,k)=>b.setAttribute('aria-pressed',i===k))
 // Leave the bright vertical seam clear of the handle.
 move(detail ? (i === 0 ? 38 : 62) : 50)
}
choices.forEach((c,i)=>{const b=document.createElement('button');b.textContent=c[1];b.onclick=()=>select(i);el('nav').appendChild(b)})
document.querySelectorAll('[data-at]').forEach(b=>b.onclick=()=>move(+b.dataset.at))
el('split').oninput=e=>move(+e.target.value)
select(0)
</script>
</html>`,
)
