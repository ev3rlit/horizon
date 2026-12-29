// Static review sheet for the CPU profile run. This has no editor or external resources.
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  catalogEntries,
  catalogRevision,
} from '../../../../examples/rendering/materials/catalog/entries'
const dir = process.argv[2]
assert.ok(dir, 'Pass the output directory used by profiles.mts')
const interactive = existsSync(join(dir, 'sphere.html'))
const esc = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const families = Array.from(Map.groupBy(catalogEntries, (e) => e.family)).sort(([a], [b]) =>
  a.localeCompare(b),
)
const nav: string[] = []
const pages: string[] = []
let rendered = 0
for (const [family, entries] of families) {
  const label = esc(
    [...new Set(entries.map((x) => x.category.split('/').slice(0, 2).join(' / ')))].join(' · '),
  )
  nav.push(`<a href="#${family}">${family} ${label} <small>${entries.length}</small></a>`)
  const cards = entries.map(({ id, extentM }) => {
    assert.match(id, /^[A-Za-z0-9_-]+$/)
    let preview = '<div class="draft">폭 확인 대기</div>',
      extent = '편집 전용 초안'
    if (extentM) {
      const file = id + '.png'
      const bytes = readFileSync(join(dir, file))
      assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a')
      assert.equal(bytes.readUInt32BE(16), 128)
      assert.equal(bytes.readUInt32BE(20), 128)
      extent = extentM.map((n) => Number(n.toPrecision(5))).join(' × ') + ' m'
      preview = `<img loading="lazy" width="128" height="128" alt="${id}" src="${file}">`
      if (interactive)
        preview = `<a href="sphere.html?material=${id}" title="구체로 보기">${preview}</a>`
      rendered++
    }
    return `<figure>${preview}<figcaption>${id}</figcaption><small>${extent}</small></figure>`
  })
  pages.push(
    `<section id="${family}"><h2>${family}　${label} <a href="#top">목차 ↑</a></h2><div class="grid">${cards.join('')}</div></section>`,
  )
}
assert.equal(rendered, 903)
assert.equal(catalogEntries.length, 903)
assert.equal(families.length, 53)
const document = `<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Everlight · 표면 시편 903개</title>
<style>
*{box-sizing:border-box}html{background:#192022;color:#f4f0e8;font:15px/1.6 system-ui,sans-serif}
body{max-width:1460px;margin:auto;padding:4vw}h1{font-size:clamp(24px,4vw,48px);letter-spacing:-.04em;margin:.15em 0}
h2{border-top:1px solid #526364;padding-top:18px;margin-top:56px;font-size:20px}h2 a{float:right;font-size:14px}
a{color:#abd6c5;text-decoration:none}a:hover{text-decoration:underline}
nav{columns:260px;column-gap:2em}nav a{display:block;break-inside:avoid;font-size:13px;line-height:2.1}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(144px,1fr));gap:24px 12px}
figure{margin:0;text-align:center;overflow-wrap:anywhere;font-size:13px}
img,.draft{width:128px;height:128px;display:block;margin:0 auto .5em;border-radius:3px;background:#313d3e}
.draft{line-height:128px;color:#ffcf84}small,p{color:#bbcac7}nav small{float:right}
p{max-width:78ch}footer{margin-top:4em;overflow-wrap:anywhere;font-size:12px;color:#bbcac7}
</style>
<header id="top"><small>EVERLIGHT　 /　 MATERIALS　 /　 03</small>
<h1>표면 시편 903개</h1>
<p>Poly Haven 878개와 추가 재료 25개의 기본 선언을 모았다. 재료를 편집하려면 시편 아래 ID를 기존 에디터의 함수 라이브러리에서 검색한다.</p>
<p>각 재료의 전체 범위를 128 × 128에 담았다. 직사각형도 정사각형에 맞춰 보인다. 동일한 간이 조명에서 CPU로 계산한 표면만 표시한다. 굴절과 체적, 조명 변화는 이 표로 평가할 수 없다. 원본 사진과의 충실도는 별도 검증 대상이다.</p></header>
${interactive ? '<p><a href="sphere.html">3D 구체 미리보기 열기 →</a>　아래 시편을 누르면 해당 재질이 열립니다.</p>' : ''}
<nav>${nav.join('')}</nav><main>${pages.join('\n')}</main><footer>Catalog revision　${catalogRevision}</footer></html>`
writeFileSync(join(dir, 'index.html'), document, {
  flag: process.argv.includes('--replace-index') ? 'w' : 'wx',
})
console.log({ rendered, groups: families.length })
