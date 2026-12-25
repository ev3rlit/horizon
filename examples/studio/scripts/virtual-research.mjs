import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { strict as assert } from 'node:assert'
const dir = new URL('../artifacts/virtual/research/', import.meta.url)
mkdirSync(dir, { recursive: true })
const path = (name) => new URL(name, dir)
const index = JSON.parse(
  readFileSync(
    new URL('../../../docs/guides/studies/rendering/virtual-geometry-papers.json', import.meta.url),
  ),
)
for (const [name, { url, sha256 }] of Object.entries(index)) {
  assert.match(name, /^[A-Za-z0-9-]+\.pdf$/)
  assert.equal(new URL(url).protocol, 'https:')
  if (!existsSync(path(name)) && !process.argv.includes('--check')) {
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
    assert.ok(response.ok, url)
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, url)
    writeFileSync(path(name), bytes, { flag: 'wx' })
  }
}
const html = (s) =>
  String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const topics = {
  W: '강물',
  M: '재질',
  G: '지오메트리',
  T: '지형',
  S: '그림자와 차폐',
  R: '반사',
  H: '시간축',
  A: '대기',
  I: '간접광',
  C: '색과 노출',
  E: '엔진 구조',
}
const pages = Object.values(index).reduce((s, r) => s + r.pages, 0)
const list = Object.entries(index)
  .map(([name, r]) => {
    assert.equal(
      createHash('sha256')
        .update(readFileSync(path(name)))
        .digest('hex'),
      r.sha256,
    )
    assert.equal(new URL(r.url).protocol, 'https:')
    const ids = r.todo.split(', ').flatMap((range) => {
      const m = /^([A-Z])(\d{2})(?:–\1(\d{2}))?$/.exec(range)
      assert(m && topics[m[1]], range)
      const first = Number(m[2]),
        last = Number(m[3] || m[2])
      return Array.from(
        { length: last - first + 1 },
        (_, i) => m[1] + String(first + i).padStart(2, '0'),
      )
    })
    const tags = [...new Set(ids.map((s) => s[0]))]
    return `<li data-ids="${ids.join(' ')}" data-tags="${tags.join('')}">
 <div><span class="topic">${tags.map((k) => topics[k]).join(' · ')}</span><code>${html(r.todo)}</code></div>
 <div><h2><a href="${encodeURIComponent(name)}">${html(r.title)}</a></h2><small>${html(r.credit)}　·　${r.pages}쪽</small><p>${html(r.experiment)}</p>
 <details><summary>SHA-256</summary><code>${r.sha256}</code></details></div>
 <div class="actions"><a href="${encodeURIComponent(name)}">PDF 열기</a><a rel="noreferrer" href="${html(r.url)}">원문 출처 ↗</a></div></li>`
  })
  .join('\n')
writeFileSync(path('index.json'), JSON.stringify(index, null, 2) + '\n')
writeFileSync(
  path('index.html'),
  `<!doctype html>
<html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Everlight · 가상화 지오메트리와 하천 연구 자료</title><style>
*{box-sizing:border-box}
:root{color-scheme:light;--ink:#182923;--green:#165946;--line:#d4dad1;--mute:#526058}
body{font:16px/1.6 system-ui,'Apple SD Gothic Neo',sans-serif;color:var(--ink);margin:auto;padding:clamp(16px,4vw,48px);max-width:1216px;background:#faf9f4}
header{padding-bottom:26px;border-top:3px solid var(--green)}
nav,section,.tools,.actions{display:flex;flex-wrap:wrap;align-items:center;gap:14px}
nav,section{justify-content:space-between}nav{padding-top:16px;color:var(--green);font-size:13px;letter-spacing:.1em;font-weight:600}
nav a{letter-spacing:0}
h1{font-size:clamp(28px,4vw,42px);margin:28px 0 2px;letter-spacing:-.047em;font-weight:630}
h2{line-height:1.26;margin:0 0 6px;font-family:Georgia,serif;font-size:clamp(21px,2.35vw,27px);font-weight:500}
a{color:var(--green);text-underline-offset:4px}
h2 a{color:var(--ink);text-decoration:none}h2 a:hover{text-decoration:underline}
small,details,header p,output{color:var(--mute)}p{margin:6px 0;word-break:keep-all}section{border-block:1px solid var(--green);padding-block:14px}
input,select{font:inherit;color:var(--ink);background:#fffefa;border:1px solid #a3b2a9;border-radius:4px;padding:8px 13px;max-width:100%}
input{width:min(360px,77vw)}ol{margin:0;padding:0}li{display:grid;grid-template-columns:162px minmax(0,1fr) 115px;gap:28px;border-bottom:1px solid var(--line);padding:28px 0}
[hidden]{display:none}.topic{display:block;font-weight:650;color:var(--green)}code{font-size:13px;overflow-wrap:anywhere}details{font-size:12px;margin-top:12px}summary{cursor:pointer;width:fit-content}.actions{align-content:start;font-size:14px;justify-content:center;gap:8px}
.actions a:first-child{background:var(--green);color:#fff;padding:8px 15px;width:100%;text-align:center;border-radius:3px;text-decoration:none}
@media(max-width:750px){li{grid-template-columns:minmax(0,1fr);gap:12px} .actions{justify-content:start;gap:20px}.actions a:first-child{width:auto}.topic{display:inline-block;margin-right:14px} .tools{gap:8px}p{font-size:15px}}
</style></head><body>
<header><nav><span>EVERLIGHT　/　RESEARCH</span><a href="index.json">원본 색인 JSON</a></nav>
<h1>가상화 지오메트리와 하천 연구 자료</h1><p>논문과 발표 자료 ${Object.keys(index).length}건 · ${pages}쪽　각 원문에서 엔진에 적용할 실험을 정리했습니다.</p></header>
<main><section aria-label="자료 필터"><div class="tools"><select id="topic" aria-label="연구 분야"><option value="">전체 분야</option>${Object.entries(
    topics,
  )
    .map(([id, label]) => '<option value="' + id + '">' + label + '</option>')
    .join('')}</select>
<input id="search" aria-label="연구 자료 검색" type="search" placeholder="제목, 저자, 실험 또는 TODO 번호로 검색"></div>
<output aria-live="polite"></output></section><ol>${list}</ol><p hidden id="none">검색 결과가 없습니다. 다른 검색어나 분야를 선택해 보세요.</p></main>
<script>
const query=document.querySelector('input'),topic=document.querySelector('select'),rows=[...document.querySelectorAll('li')]
function apply(){
 const words=query.value.trim().toLocaleLowerCase().split(/\\s+/)
 let sum=0
 for (const item of rows){
  const haystack=(item.dataset.ids+' '+item.textContent).toLocaleLowerCase()
  item.hidden=!(item.dataset.tags.includes(topic.value)&&words.every(s=>haystack.includes(s)))
  if(!item.hidden) sum++
 }
 document.querySelector('output').textContent=sum+' / '+rows.length+'건'
 document.querySelector('#none').hidden=!!sum
}
query.oninput=topic.onchange=apply
apply()
</script></body></html>`,
)
console.log('sources', Object.keys(index).length, 'pages', pages)
