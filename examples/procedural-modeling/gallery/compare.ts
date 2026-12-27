// Build an offline comparison from a complete gallery run. No browser or GPU is required.
import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ModelAssets } from '../../../packages/engine/src/modeling/index.js'
import { PNG } from 'pngjs'
import { catalog, firstSeries, secondSeries, recipeFor, type Name } from './catalog.js'

const notes: Record<Name, string> = {
  car: '차체와 뒷바퀴가 그대로인 동안 앞바퀴와 휠 장식 26개가 좌우 차축 끝을 중심으로 함께 회전합니다.',
  robot: '어깨를 들면 팔꿈치도 굽혀집니다. 두 집게 끝 사이의 간격과 양발의 위치는 그대로입니다.',
  interior:
    '방 폭에 맞춰 창과 러그가 넓어집니다. 탁자 위에는 첫 실험의 법랑 주전자를 그대로 옮겼습니다.',
  tree: '곁가지 네 개를 보태도 먼저 자란 가지와 새집은 움직이지 않습니다. 같은 형상을 여러 곳에 배치했습니다.',
  fox: '꼬리 뿌리는 그대로 두고 두 색의 경계가 벌어지지 않도록 두 조각에 같은 브러시를 적용했습니다.',
  lighthouse: '문과 계단은 제자리에 남고 난간과 등실, 지붕이 전망대와 함께 올라갑니다.',
  seaplane: '양쪽 날개 끝이 각각 1 m 늘어납니다. 동체의 지지대 뿌리와 날개 쪽 끝을 비교해 보세요.',
  camera:
    '몸체를 고정하고 두 렌즈를 10.4 mm씩 앞으로 옮겼습니다. 오른쪽에서 보이는 경통의 길이를 비교해 보세요.',
  lamp: '받침대와 전선이 고정된 채 팔꿈치에서 갓까지 함께 움직입니다. 스프링은 형상으로 표현했습니다.',
  kettle: '몸통이 넓어지면 양쪽 경첩이 벌어지고 손잡이와 주둥이의 부착점도 따라갑니다.',
  cactus:
    '기존 89개 부품을 유지한 채 앞뒤로 두 가지와 꽃을 더했습니다. 삼각형 수가 가장 크게 늘었습니다.',
}

export function changedPixels(a: PNG, b: PNG) {
  assert.equal(a.width, b.width)
  assert.equal(a.height, b.height)
  let changed = 0
  for (let i = 0; i < a.data.length; i += 4) {
    for (let k = i; k < i + 3; k++) {
      if (Math.abs(a.data[k] - b.data[k]) >= 8) {
        changed++
        break
      }
    }
  }
  return changed
}

export function compare(root: string) {
  const rows = JSON.parse(readFileSync(join(root, 'summary.json'), 'utf8'))
  const second = rows[0]?.label === secondSeries[0]
  const names = second ? secondSeries : firstSeries
  assert.equal(rows.length, names.length * 2)
  const changes = names.map((id, n) => {
    const spec = catalog[id]
    const pair = [spec.initial, spec.edited].map((value, i) => {
      const row = rows[2 * n + i]
      const label = id + (i ? '-edited' : '')
      assert.equal(row.label, label)
      assert.deepEqual(row.recipe, recipeFor(id, value))
      const path = label + '/' + label
      assert.equal(statSync(join(root, path + '.glb')).size, row.bytes)
      const assets: ModelAssets = JSON.parse(readFileSync(join(root, path + '.assets.json'), 'utf8'))
      const versions = new Set(Object.values(assets.shapes ?? {}).map((a) => a.version))
      assert.equal(versions.size, row.meshes)
      const bytes = readFileSync(join(root, path + '.png'))
      const png = PNG.sync.read(bytes)
      const state = i ? '변경형' : '기본형'
      const text = state + ' · ' + value + ' ' + spec.unit
      const count = (key: string) => {
        assert.ok(Number.isSafeInteger(row[key]) && row[key] > 0)
        return row[key].toLocaleString('ko-KR')
      }
      const figure = `<figure class="${i ? 'edited' : 'initial'}">
        <img width="${png.width}" height="${png.height}" src="data:image/png;base64,${bytes.toString('base64')}" alt="${spec.title} ${text}">
        <figcaption><strong>${text}</strong><a href="${path}.glb" download aria-label="${spec.title} ${state} GLB 받기">GLB ↓</a></figcaption>
        <p>부품 ${count('placements')} · 메시 ${count('meshes')} · 삼각형 ${count('triangles')}</p>
      </figure>`
      return { png, figure, versions }
    })
    const [a, b] = pair
    const pixels = a.png.width * a.png.height
    const changed = changedPixels(a.png, b.png)
    assert.ok(
      changed > 0 && changed < pixels,
      id + ' needs two distinct previews with a shared background',
    )
    const retained = [...a.versions].filter((key) => b.versions.has(key)).length
    const html = `<article><h2><small>0${n + 1}</small> ${spec.title}</h2>
      <p class="desc">${spec.label}　${spec.initial} → ${spec.edited} ${spec.unit}</p>
      <div class="frames">${a.figure}${b.figure}</div>
      <p class="note">${notes[id]}</p>
      <p class="desc">기본형의 형상 자산 ${a.versions.size}개 중 ${retained}개가 변경형에서도 동일합니다.</p></article>`
    return { id, pixels, changed, retained, html }
  })
  const data = changes.map(({ id, pixels, changed, retained }) => ({ id, pixels, changed, retained }))
  writeFileSync(
    join(root, 'changes.json'),
    JSON.stringify({ minChannelDifference: 8, pairs: data }, null, 2) + '\n',
    { flag: 'wx' },
  )
  writeFileSync(join(root, 'index.html'), page(changes.map((c) => c.html).join('\n'), second), {
    flag: 'wx',
  })
}

function page(items: string, second: boolean) {
  const title = second ? '다섯 가지 형태 실험' : '여섯 가지 형태 실험'
  return `<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · Everlight</title>
<style>
*{box-sizing:border-box}
body{margin:0 auto;max-width:1320px;padding:0 clamp(18px,4vw,60px) 42px;background:#fcfbf8;color:#202d36;font:16px/1.6 system-ui,sans-serif;word-break:keep-all;font-variant-numeric:tabular-nums}
header{padding:44px 0 22px}h1,h2,p,figure{margin:0}h1{font-size:clamp(30px,4.5vw,56px);line-height:1.2;letter-spacing:-.055em;margin:10px 0}
small,header b{font:600 13px/1.4 monospace;letter-spacing:.10em;color:#98603c}small{margin-right:.5em}
nav{display:flex;position:sticky;top:0;background:#fcfbf8;gap:6px;padding:12px 0;border-bottom:1px solid #c6cfce}
input{position:absolute;opacity:0;width:1px;height:1px}
label{cursor:pointer;padding:9px 18px;font-size:15px;font-weight:650;border-radius:30px}
#both:checked~nav [for=both],#before:checked~nav [for=before],#after:checked~nav [for=after]{background:#143f42;color:white}
#both:focus-visible~nav [for=both],#before:focus-visible~nav [for=before],#after:focus-visible~nav [for=after]{outline:3px solid #ce7040}
#before:checked~main .edited,#after:checked~main .initial{display:none}
main{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 34px}
article{padding:28px 0;border-bottom:1px solid #c6cfce}h2{font-size:23px;letter-spacing:-.04em}
.frames{display:flex;gap:6px;margin:18px 0}figure{min-width:0;flex:1}
img{width:100%;height:auto;display:block;border-radius:5px}
figcaption{display:flex;gap:4px;flex-wrap:wrap;justify-content:space-between;font-size:14px;margin:9px 0 3px}
a{color:#126765;text-underline-offset:3px}figure p{font-size:13px;color:#54636a}footer,.desc,header p{color:#496064;font-size:15px}
.note{max-width:58ch;margin-bottom:6px}footer{margin-top:26px}
@media(max-width:940px){main{grid-template-columns:1fr}}
@media(max-width:480px){label{padding:9px 13px}.note{font-size:15px}figure p{font-size:12px}}
</style>
<header><b>EVERLIGHT　/　MODEL STUDIES　${second ? '02' : '01'}</b><h1>${title}</h1>
<p>한 번에 하나의 값만 바꿨습니다. 같은 모델의 두 화면은 카메라 위치와 배율이 같습니다.</p></header>
<input type="radio" name="view" id="both" checked><input type="radio" name="view" id="before"><input type="radio" name="view" id="after">
<nav aria-label="비교할 형태"><label for="both">나란히</label><label for="before">기본형</label><label for="after">변경형</label></nav>
<main>${items}</main>
<footer>화면은 실제 모델의 삼각형을 CPU로 그린 미리보기입니다. GLB는 정적 배포본입니다. 다시 만들 때는 recipe.json을, 부품을 편집할 때는 source.json과 assets.json을 함께 사용하세요.</footer>
</html>\n`
}

if (import.meta.main) {
  const [root, ...extra] = process.argv.slice(2)
  if (!root || extra.length) throw Error('compare.ts <complete gallery directory>')
  compare(root)
}
