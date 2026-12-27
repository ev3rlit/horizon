// Run only on a finished capture. Geometry and image evidence are checked before
// publishing. The HTML uses the original PNGs in place, including the default frame.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { comparisons } from './comparisons'
import { defaults } from './parameters'
import { shots } from './studio'

const root = resolve(process.argv[2])
const input = (name: string) => readFileSync(join(root, name))
const report = JSON.parse(input('report.json').toString('utf8'))
assert.equal(report.phase, 'complete')
assert.ok(report.env && report.adapter && report.browser)
assert.ok(['webgl2', 'webgpu'].includes(report.api))
assert.equal(report.resources.handles, 0)
assert.ok(Object.values(report.resources.live).every((n) => n === 0))
type Frame = {
  data: { name: string; matte: boolean; cam: unknown; input: unknown }
  samples: number[]
  sha256: string
}
const frames = new Map((report.frames as Frame[]).map((f) => [f.data.name, f]))
assert.equal(frames.size, report.frames.length)
for (const { key, view, trio } of comparisons) {
  const images = new Set<string>()
  for (const { name, value } of trio) {
    const frame = frames.get(name)
    assert.ok(frame, name)
    assert.equal(frame.data.matte, true)
    assert.deepEqual(frame.data.input, { ...defaults, [key]: value })
    const reference = frames.get(view)!.data.cam
    assert.deepEqual(frame.data.cam, reference, 'Camera drift in ' + name)
    assert.deepEqual((reference as { position: number[] }).position, shots[view].eye)
    assert.equal(frame.samples.length, 32)
    const bytes = input(name + '.png')
    assert.equal(bytes.readUInt32BE(16), 1440)
    assert.equal(bytes.readUInt32BE(20), 810)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), frame.sha256)
    images.add(frame.sha256)
  }
  assert.equal(images.size, 3, key)
}

const page = `<!doctype html>
<html lang="ko">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>TALUS · 치수별 형상 비교</title>
<style>
*{box-sizing:border-box}body{margin:0;color:#f2f4f6;background:#151719;font:15px/1.45 system-ui,sans-serif}
header,main{max-width:1430px;margin:auto;padding:18px 3vw}
header,.bar,nav,.tabs{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}
header{font-size:13px;border-bottom:1px solid #383b3f;color:#b5bac0}strong{letter-spacing:.16em;color:white;font-size:18px}
h1{font-size:clamp(19px,2vw,27px);letter-spacing:-.03em;margin:0}p{color:#c0c4ca;margin:8px 0 15px}
button,select{background:#24272b;border:1px solid #414449;padding:8px 13px;color:white;font:inherit;border-radius:5px;cursor:pointer}
button[aria-pressed=true]{background:#baf2c6;border-color:#baf2c6;color:#19261c;font-weight:650}
figure{aspect-ratio:16 / 9;position:relative;overflow:hidden;border-radius:9px;margin:0 auto 14px;background:#363638;max-height:66vh}
img,input{display:block;position:absolute;width:100%;height:100%;inset:0;margin:0}
#cover{clip-path:inset(0 calc(100% - var(--at)) 0 0)}
i{position:absolute;inset:0 auto 0 var(--at);border-left:1px solid #e0ffe5;filter:drop-shadow(0 0 4px #222)}
i:after{content:'↔';position:absolute;top:50%;transform:translate(-50%,-50%);border-radius:50%;background:#d6ffdb;color:#212624;padding:7px 10px;font-style:normal}
input{opacity:0;cursor:ew-resize}figure:focus-within{outline:2px solid #baf2c6}
b{position:absolute;top:15px;left:15px;background:#17191ce0;border-radius:5px;padding:5px 9px;font-size:13px}
#right{left:auto;right:15px}a{color:#baf2c6}small{color:#b4b9c0} [hidden]{display:none}
@media(max-width:680px){header,main{padding:12px} .tabs{gap:5px}button,select{font-size:13px;padding:7px 9px}b{font-size:11px;top:8px;left:8px}}
</style>
<header><strong>TALUS</strong><span>무광 형상 비교 · ${report.api === 'webgl2' ? 'WebGL 2' : 'WebGPU'} · 1440 × 810 · 32 프레임</span></header>
<main><div class="bar"><h1></h1><select aria-label="비교할 파라미터"></select></div><p id="text"></p>
<figure style="--at:50%"><img id="base"><img id="cover"><i></i><b></b><b id="right"></b>
<input aria-label="최소와 최대 비교 경계" type="range" value="50"></figure>
<nav><div class="tabs"></div><small>비교선을 좌우로 움직이거나 한 장을 선택하세요. <a href="report.json">촬영 기록</a></small></nav>
</main>
<script>
const rows=${JSON.stringify(comparisons)}, q=s=>document.querySelector(s)
const select=q('select'), range=q('input')
rows.forEach((r,i)=>select.add(new Option(r.group+' · '+r.label,i)))
function show(index) {
 const r=rows[select.selectedIndex], split=index===3
 const title=i=>r.trio[i].title+' '+r.trio[i].value+' '+r.unit
 const base=split?2:index, left=split?0:index
 q('#base').src=r.trio[base].name+'.png'
 q('#base').alt=r.label+' '+title(base)
 q('#cover').src=r.trio[left].name+'.png'
 q('#cover').alt=r.label+' '+title(left)
 q('b').textContent=title(left)
 q('#right').textContent=title(2)
 for(const s of ['i','#cover','#right','input']) q(s).hidden=!split
 q('.tabs').replaceChildren(...[0,1,2,3].map(i=>{
  const b=document.createElement('button')
  b.textContent=i===3?'겹쳐 보기':title(i)
  b.setAttribute('aria-pressed',String(index===i));b.onclick=()=>show(i);return b
 }))
}
function load(){
 const row=rows[select.selectedIndex]
 q('h1').textContent=row.label+' · '+(select.selectedIndex+1)+' / '+rows.length
 q('#text').textContent=row.description+' 나머지 치수와 카메라, 조명은 고정했습니다.'
 show(3)
}
range.oninput=()=>q('figure').style.setProperty('--at',range.value+'%')
select.onchange=load
load()
</script></html>`
writeFileSync(join(root, 'index.html'), page)
console.log('Checked all ' + comparisons.length + ' parameter comparisons in ' + root)
