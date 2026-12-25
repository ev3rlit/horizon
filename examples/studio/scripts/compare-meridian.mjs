// Usage: node examples/studio/scripts/compare-meridian.mjs path/to/reference.png [output.html]
// Reference pixels are used only in this offline review file, never in the world.
import fs from 'node:fs'
import { dirname } from 'node:path'
import assert from 'node:assert/strict'
const [, , reference, output = 'dist/meridian-compare.html'] = process.argv
assert(reference, 'Provide the reference PNG or JPEG as the first argument')
const asset = (name) => 'docs/stills/meridian' + (name ? '-' + name : '') + '.jpg'
const data = [
  reference,
  ...[
    'before',
    'matched',
    '',
    'suit-prior',
    'suit',
    'deck-prior',
    'deck',
    'service-prior',
    'service',
    'nose-prior',
    'nose',
    'seam-prior',
    'seam',
    'track-prior',
    'track',
  ].map(asset),
].map((path) => {
  const bytes = fs.readFileSync(path)
  const png = bytes.readUInt32BE(0) === 0x89504e47
  assert(png || bytes.readUInt16BE(0) === 0xffd8, 'Expected PNG or JPEG')
  return 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + bytes.toString('base64')
})
fs.mkdirSync(dirname(output), { recursive: true })
fs.writeFileSync(
  output,
  `<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Meridian · 렌더링 비교</title><link rel="icon" href="data:,">
<style>
*{box-sizing:border-box}body{margin:auto;width:min(96%,139vh);padding:2.6vh 0;color:#efefec;background:#101718;font:14px/1.5 -apple-system,system-ui,sans-serif}header,nav,footer{display:flex;align-items:center;gap:7px;flex-wrap:wrap}h1{font-size:16px;letter-spacing:.19em;margin:0 auto 0 0}nav{margin-top:4px}button{font:inherit;color:#ccdbdb;background:transparent;border:1px solid #425456;border-radius:4px;cursor:pointer;padding:6px 9px}button[aria-pressed=true]{background:#f0ddc1;color:#141717;border-color:#f0ddc1}main{aspect-ratio:16/9;position:relative;overflow:hidden;margin:17px 0;--x:50%;background:#233334}img,input{position:absolute;width:100%;height:100%;inset:0;object-fit:cover;display:block}input{margin:0;opacity:0;cursor:ew-resize}main:has(input:focus-visible){outline:1px solid #e7cca1}#front{clip-path:inset(0 calc(100% - var(--x)) 0 0)}i{pointer-events:none;position:absolute;inset:0 auto 0 var(--x);width:2px;background:#fff;box-shadow:0 0 4px #222}i:after{content:'↔';font:22px system-ui;display:grid;place-items:center;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:37px;height:37px;background:#fff;color:#1b2b2d;border-radius:50%}footer{justify-content:space-between;color:#cbd7d4}p{color:#97a8a9;margin:10px 0}small{color:#e5a47a;letter-spacing:.12em}a{color:inherit}@media(max-width:720px){nav{margin-top:9px}button{font-size:12px;padding:6px}footer{font-size:12px}}
</style>
<header><h1>MERIDIAN <small> / 07</small></h1><nav aria-label="비교 장면"><button>레퍼런스와 비교</button><button>동일 카메라 전후</button><button>첫 장면 전후</button><button>작업자</button><button>전망대</button><button>정비소</button><button>차량</button><button>사다리</button><button>바퀴 자국</button></nav></header>
<main><img id="back"><img id="front"><i></i><input aria-label="좌우 비교 위치" type="range" min="0" max="100" step=".5" value="50"></main>
<footer><span id="left"></span><span id="right"></span></footer>
<p>경계선을 드래그하세요. 숫자 1–9로 장면을 바꿀 수 있습니다. <span id="detail"></span></p>
<script>
const data=${JSON.stringify(data)},names=['제공된 레퍼런스','수정 전','수정 후 · 기존 카메라','수정 후 · 새 카메라','작업자 · 중간 빌드','작업자 · 수정 후','전망대 · 중간 빌드','전망대 · 수정 후','정비소 · 중간 빌드','정비소 · 수정 후','차량 · 중간 빌드','차량 · 수정 후','사다리 · 중간 빌드','사다리 · 수정 후','주행 흔적 · 중간 빌드','주행 흔적 · 수정 후'],pairs=[[0,3],[1,2],[1,3],[4,5],[6,7],[8,9],[10,11],[12,13],[14,15]],details=['레퍼런스는 16:9에 맞춰 양옆 가장자리가 조금 잘립니다.','두 렌더는 위치와 눈높이, 방향, 화각이 같습니다.','광원과 재질, 배치, 렌즈 선택을 모두 반영한 두 버전의 시작 화면입니다.','3m 앞에서 본 우주복 주름, 손의 위치와 바이저 반사를 비교하세요.','높이 22m에서 금속 격자 바닥과 난간 모서리를 확인하세요.','같은 위치에서 창의 반사와 깊이, 바퀴, 기둥 아래 모래선을 비교하세요.','앞유리의 반사와 와이퍼, 라디에이터, 헤드램프와 타이어의 형태를 비교하세요.','벽에 비친 발판과 배선의 그림자, 배관의 연결부를 비교하세요.','타이어가 누른 홈과 옆으로 밀려난 모래의 높이 변화를 확인하세요.']
const $=id=>document.querySelector(id),buttons=[...document.querySelectorAll('button')]
const range=$('input')
range.oninput=()=>{$('main').style.setProperty('--x',range.value+'%');$('i').hidden=+range.value===0||+range.value===100}
buttons.forEach((b,i)=>b.onclick=()=>{
 const [x,y]=pairs[i]
 $('#front').src=data[x];$('#front').alt=names[x];$('#back').src=data[y];$('#back').alt=names[y]
 $('#left').textContent='← '+names[x];$('#right').textContent=names[y]+' →';$('#detail').textContent=details[i]
 buttons.forEach(o=>o.setAttribute('aria-pressed',o===b));range.value=50;range.oninput()
})
document.addEventListener('keydown',event=>{
 if(event.key>='1'&&event.key<='9')buttons[+event.key-1].click()
})
buttons[0].click()
</script></html>`,
)
