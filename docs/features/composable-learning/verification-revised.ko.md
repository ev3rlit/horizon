# Composable Learning 개정안 검산 · 참조에서 변경안까지

2027-01-01 · [개정안 리뷰](review-revised.ko.md) · [개정안 §12](proposal.ko.md#poly-haven) · [초안 검산](verification.ko.md)

저장소 루트에서 Node.js 22.16.0과 작업 폴더의 TypeScript 소스(HEAD `d3a9ab0c`)로 실행했다. 아래 코드는 이번 리뷰에서 선택한 편집과 대조군을 **재생**한다. 새로운 에이전트가 독립적으로 같은 가설을 세우는지는 시험하지 않는다. 저장소의 재질 선언과 참조 캐시는 읽기만 한다.

## 1. 함수 합성과 단위 검사

이 블록에는 Poly Haven 파일이 필요 없다. 2 m 폭을 기준으로 예시 주파수를 해석했다. 한 축을 왜곡하는 좌표장과 다중 옥타브 신호를 실제 포트에 연결한다. 마지막 연결은 의도적으로 단위 변환을 생략한다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import * as material from '@everlight/rendering/material'
import * as catalog from './examples/rendering/materials/catalog/index.ts'
const unwrap = r => {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const check = s => {
  assert.ok(s.valid && s.plan && s.lastGoodDigest === s.digest)
  assert.ok(s.plan.steps.every(step => !step.reads.length && step.op !== 'imageMask'))
  return s
}
const add = (use, as, options) => ({op: 'add', use, as, options})
const ref = (ref, port = 'value') => ({ref, port})
const stone = [
  add('point@1', 'p', {space: 'object'}),
  add('noise@1', 'bend', {at: ref('p'), sizeM: 0.5, octaves: 1, seed: 7}),
  add('distance@1', 'metres', {from: ref('bend'), scaleM: 0.06}),
  add('warp@1', 'w', {at: ref('p'), offsetM: [ref('metres'), 0, 0]}),
  add('cells@1', 'crystal', {at: ref('w'), sizeM: 0.25, seed: 7}),
  add('noise@1', 'grain', {at: ref('p'), sizeM: 2 / 24, octaves: 4, seed: 8}),
  add('remap@1', 'mask', {from: ref('grain'), source: [-1, 1], target: [0, 1]}),
  add('blend@1', 'density', {base: ref('mask'), top: ref('crystal', 'edge'), mode: 'alpha', opacity: 0.35}),
  add('pigment@1', 'tint', {mask: ref('density')}),
  add('surface@1', 'rock', {color: ref('tint'), roughness: 0.8}),
  {op: 'output', as: 'rock'},
]
const graph = material.createMaterialGraph({ ...catalog.catalogHost, finish: 'study' })
const study = check(unwrap(graph.propose(stone)))
const tile = material.bakeMaterial(study.plan.surface, { width: 32, height: 32, extentM: [2, 2] })
assert.equal(tile.planes[0].length, 4096)
const error = graph.propose([...stone, { op: 'connect', as: 'w', input: 'offsetM.0', from: ref('bend') }])
assert.equal(error.ok, false)
assert.deepEqual(error.error.path, ['w', 'offsetM.0'])
console.log('stone', study.plan.steps.length, error.error.code, error.error.path)
JS
```

실행 계획은 25단계였고 32² 베이크가 끝났다. 음성 대조군에서는 `render.material.graph`, 경로 `w.offsetM.0`을 받았다. 이 검사는 선언의 실행 가능성을 확인한다. 암석과의 유사도는 측정하지 않았다.

## 2. 고정 원본으로 구조와 높이 비교

[기존 카탈로그 04 자료](../procedural-material/catalog/improvement.ko.md)의 로컬 루트를 `PH04`에 지정한다. 그 아래 `reference/`, `grid/`, `authoring/`에 세 재질의 원본과 기존 전처리 결과가 있어야 한다. 이번에는 별도 작업 폴더의 캐시만 읽었다. 원본은 이 문서에 포함하지 않는다. 캐시가 없으면 1절과 4절을 독립적으로 실행할 수 있다.

| 개발용 원본 | [목록](../procedural-material/catalog/polyhaven-878.tsv)의 files_hash | 높이 영점 | 높이 배율(m) |
| --- | --- | ---: | ---: |
| concrete_debris | `5d84bb0ab4e9ed647dbcbb1d12a44a8db6ca32e2` | 0.5 | 0.119999997 |
| concrete_wall_009 | `aa0ca0dda97572dbc41eac0b2942320a9163d928` | 0.800000012 | 0.01 |
| aerial_beach_03 | `2deaf3ec2538aeb11993aa95ef89a979d2a7eb34` | 0.519999981 | 0.600000024 |

각 재질의 색·거칠기·OpenGL 법선·높이 원본 바이트의 SHA-256과 [근거 파일](../procedural-material/catalog/improvement/source.jsonl)의 기록을 대조한다. [기존 로더](../procedural-material/catalog/improvement/reference.mjs#L34)가 1K에서 미리 만든 128² 표본의 지문을 확인하고 색을 선형화하고 법선을 정규화한다. 높이는 제작 파일에서 읽은 영점과 배율을 쓴다. 이번에 원본 디코딩과 축소 과정을 새로 실행하지는 않았다.

`raw`와 `aligned`는 양쪽 모두 조명 캡처를 넣기 전의 `heightQ`(m)다. 후자에만 [절차적 표면의 중립면 변환](../procedural-material/catalog/improvement/observations.mts#L27)을 적용한다. `plane`과 `sphere`는 그 뒤 [같은 CPU 조명 세 조건](../procedural-material/catalog/improvement/light.mjs#L14)을 양쪽에 적용한 EMSS다. 점수 배열 순서는 외관, 주파수, 색, 구조, 요철, 거칠기, 조명이다. `components`는 참조의 높이 하위 20% 경계보다 낮은 영역의 연결 성분 수를 참조와 후보 순서로 표시한다.

아래 블록은 새 임시 폴더에 CLI 검산용 파일 세 개를 쓴다. 같은 셸에서 3절을 이어 실행한다.

```sh
export PH04="${PH04:-.worktrees/procedural-material-03/artifacts/catalog/04}"
export SCRATCH="$(mktemp -d)"
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { rows } from './docs/features/procedural-material/catalog/audit.mjs'
import { hash, lines, readReference } from './docs/features/procedural-material/catalog/improvement/reference.mjs'
import { evaluate, tileValues, describe } from './docs/features/procedural-material/catalog/improvement/observations.mts'
import { captures } from './docs/features/procedural-material/catalog/improvement/light.mjs'
import * as material from '@everlight/rendering/material'
import * as catalog from './examples/rendering/materials/catalog/index.ts'
const root = process.env.PH04
const dir = process.env.SCRATCH
const save = (file, value) => writeFileSync(join(dir, file),
  JSON.stringify(value, (_, v) => ArrayBuffer.isView(v) ? Array.from(v) : v), {flag: 'wx'})
const pinned = lines('source.jsonl')
const loadReference = id => {
  const source = readReference(root, rows.find(r => r.asset_id === id))
  const evidence = source.evidence
  const record = pinned.find(r => r.id === id)
  assert.deepEqual(evidence.pins, record.pins)
  assert.equal(evidence.revision, record.revision)
  assert.deepEqual(evidence.binding, record.binding)
  assert.deepEqual(evidence.extentM, record.extentM)
  assert.ok(evidence.physical)
  for (const key of [evidence.colorKey, 'Rough', 'nor_gl', 'heightPng']) {
    const file = key === 'heightPng' ? 'height.png' : key + '.jpg'
    assert.equal(hash(readFileSync(join(root,'reference',id,file))), record.pins[key][0])
  }
  return source
}
const unwrap = r => {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
const check = s => {
  assert.ok(s.valid && s.plan && s.lastGoodDigest === s.digest)
  assert.ok(s.plan.steps.every(step => !step.reads.length && step.op !== 'imageMask'))
  return s
}

function open(id) {
  const src = loadReference(id)
  const graph = material.createMaterialGraph({ ...catalog.catalogHost, source: catalog.openCatalogEntry(id) })
  const base = graph.read()
  const propose = commands => unwrap(graph.propose(commands, base.digest))
  const { extentM } = src.set
  assert.deepEqual(base.catalog.extentM, extentM)
  const measure = (s, tag) => {
    const tile = material.bakeMaterial(check(s).plan.surface, { width: 128, height: 128, extentM })
    const raw = material.compareMaterial(src.set, material.materialSamples(tile, extentM))
    const view = tileValues(tile, extentM)
    const aligned = material.compareMaterial(src.set, view.set)
    const score = evaluate(src.set, view.set, view.alpha, src.alpha)
    const delta = Number((describe(src.set).heightM[1] - describe(view.set).heightM[1]).toFixed(6))
    console.log(id, tag, s.digest, { delta, raw: raw.diagnostics.heightQ,
      aligned: aligned.diagnostics.heightQ, plane: score.emss, sphere: score.sphere,
      components: [score.diagnostics.referenceComponents,score.diagnostics.candidateComponents],
      scores: score.scores })
    return { view, score, delta, raw, aligned }
  }
  return { src, graph, base, propose, measure }
}
const { src, graph, base, propose, measure } = open('concrete_debris')
const before = measure(base, 'base')
const inline = {op: 'inline', as: 'material'}
const share = {op: 'connect', as: 'pores', input: 'amount', from: {ref: 'pigmentGrain', port: 'value'}}
assert.deepEqual(measure(propose([inline]), 'inline').view, before.view)
for (const seed of [7, 8, 9]) {
  const edits = seed === 7 ? [] : [{op: 'set', as: 'material', input: 'seed', value: seed}]
  const control = edits.length ? measure(propose(edits), seed) : before
  const shared = measure(propose([...edits, inline, share]), 'shared-' + seed)
  assert.deepEqual(shared.view.set.color, control.view.set.color)
  assert.equal(shared.score.emss > control.score.emss, seed === 7)
}
const correction = delta => [
  {op: 'add', use: 'displace@1', as: 'shift', options: { from: {ref:'material',port:'value'}, amplitudeM: 0, amount: 0.5, gain: 1, datumM: delta }},
  {op: 'output', as: 'shift'},
]
const reusable = delta => [...correction(delta),
  {op:'extract',as:'adjusted',use:'offsetHeight@1',calls:['shift'],inputs:{deltaM:{call:'shift',input:'datumM',unit:'m',min:-0.01,max:0.01}}}]

const request = graph.request('Keep color fixed and compare the relief.', ['material'])
const response = {kind: 'material.proposal', version: 1, title: 'Align median height',
  baseDigest: request.baseDigest, commands: reusable(before.delta)}
assert.equal(before.delta, -0.001336)
const candidate = unwrap(graph.review(response)).after
const after = measure(candidate, 'shift')
assert.equal(graph.read().digest, base.digest)
assert.equal(after.raw.status, 'incomplete')
assert.ok(Math.abs(before.raw.diagnostics.heightQ - after.raw.diagnostics.heightQ) < 1e-9)
assert.ok(after.aligned.diagnostics.heightQ < before.aligned.diagnostics.heightQ)
for (const k of ['color', 'normal', 'roughness', 'metallic'])
  assert.deepEqual(before.view.set[k], after.view.set[k])
for (const shape of ['plane', 'sphere']) {
  const image = v => captures(v.set, shape, v.alpha)
  assert.deepEqual(image(before.view), image(after.view))
}
save('response.json', response)
save('ref.json', src.set)
save('lit.json', {...src.set, captures: captures(src.set, 'plane', src.alpha)})
const definition = candidate.definitions.find(d => d.use === 'offsetHeight@1')
for (const id of ['concrete_wall_009', 'aerial_beach_03']) {
  const b = open(id)
  const original = b.measure(b.base, 'base')
  for (const deltaM of [before.delta, original.delta]) {
    const commands = [{op: 'define', definition}, {op: 'add', as: 'adjusted', use: definition.use,
      options: {deltaM, 'material.value': {ref: 'material', port: 'value'}}}, {op: 'output', as: 'adjusted'}]
    const result = b.graph.propose(commands, b.base.digest)
    if (Math.abs(deltaM) <= .01) b.measure(unwrap(result), 'reuse ' + deltaM)
    else {
      const issue = result.ok ? result.value.issues[0] : result.error
      assert.equal(issue.code, 'schema.invalid')
      console.log(id, deltaM, issue.code, issue.path)
    }
  }
}
JS
```

## 3. 동일 후보를 프로젝트 CLI로 비교

Bash 또는 Zsh에서 실행한다. 원본 그래프를 임시 폴더로 열고 `request`의 기준 식별자와 2절 제안의 식별자를 대조한다. 검토 결과에서 후보 파일만 별도로 꺼낸다. `author`는 미리보기로만 호출한다.

```sh
(
  set -eu
  : "${SCRATCH:?먼저 위의 실험을 실행하세요}"
  material_cli() {
    node --import tsx examples/rendering/materials/cli.ts "$1" material --project "$SCRATCH" --json "${@:2}"
  }
  inspect_debris() {
    material_cli "$1" -f base.json --finish catalog.ph.concrete_debris "${@:2}"
  }
  material_cli create --key concrete_debris -f base.json > "$SCRATCH/create.json"
  inspect_debris request --call material --prompt 'Keep color fixed and compare the relief.' > "$SCRATCH/request.json"
  inspect_debris graph --node material --port value --resolution 8 > "$SCRATCH/graph.json"
  inspect_debris author --proposal response.json --dry-run > "$SCRATCH/review.json"
  node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const path = name => process.env.SCRATCH + '/' + name + '.json'
const read = name => JSON.parse(readFileSync(path(name), 'utf8'))
const request = read('request').value.request
const review = read('review').value
assert.ok(review.dryRun && review.valid)
assert.equal(request.baseDigest, read('response').baseDigest)
assert.equal(read('graph').value.preview.linearRgba.length, 256)
writeFileSync(path('candidate'), JSON.stringify(review.proposal), {flag: 'wx'})
console.log(request.catalog.length, request.baseDigest, review.digest)
JS
  for action in bake render profile; do
    inspect_debris run --action "$action" --resolution 8 > "$SCRATCH/$action.json"
  done
  for file in base candidate; do
    material_cli run -f "$file.json" --finish catalog.ph.concrete_debris --resolution 128 \
      --action benchmark --reference ref.json > "$SCRATCH/$file-bench.json"
  done
  if inspect_debris run --resolution 128 --action benchmark --reference lit.json > "$SCRATCH/limit.json" 2>&1; then
    echo 'Unexpected success for lit.json'
    exit 1
  fi
  grep -q 'input.limit' "$SCRATCH/limit.json"
  node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const read = name => JSON.parse(readFileSync(process.env.SCRATCH + '/' + name + '.json', 'utf8')).value
assert.deepEqual(read('bake').planes, [256,256,256,256])
assert.deepEqual(read('render').preview, {width: 8, height: 8})
assert.equal(read('profile').gpuMs, null)
for (const name of ['base-bench', 'candidate-bench']) {
  const {digest, report} = read(name)
  assert.equal(digest, read(name === 'base-bench' ? 'create' : 'review').digest)
  assert.equal(report.status, 'incomplete')
  assert.equal(report.emss, null)
  assert.ok(report.reasons.includes('capture.missing'))
  assert.ok(Math.abs(report.diagnostics.heightQ - 0.05503648684) < 1e-9)
  console.log(name, digest, report.status, report.diagnostics.heightQ, report.reasons)
}
JS
)
```

기준 `0qcnjbsgrh60a2whzk2do8`, 후보 `27qulois50o1bjizklnu90`가 두 경로에서 일치했다. 양쪽 CLI 보고서 모두 `heightQ = 0.05503648683952633` m, `status = incomplete`, `emss = null`이었다. 누락 사유는 `capture.missing`, `appearance.missing`, `lighting.missing`이다. 캡처를 포함한 참조는 입력 단계에서 `arguments.reference`의 `input.limit`으로 거부됐다. 결과와 표본은 임시 폴더 `$SCRATCH`에만 남는다.

### 검토한 재질을 패키지로 복원하기

위에서 만든 후보 파일만 열어 [의존성 패키지](../../../packages/rendering/src/features/material/bundle.ts#L27)를 만들고 JSON으로 직렬화한 뒤 복원한다. 이 블록은 참조 텍스처를 읽지 않는다.

```sh
node --import tsx --input-type=module <<'JS'
import { catalogHost } from './examples/rendering/materials/catalog/index.ts'
import * as material from '@everlight/rendering/material'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const file = JSON.parse(readFileSync(process.env.SCRATCH + '/candidate.json', 'utf8'))
const bundle = material.packMaterialGraph(file, catalogHost)
const original = material.createMaterialGraph({...catalogHost, source: file}).read()
const restored = material.restoreMaterialGraph(JSON.parse(JSON.stringify(bundle)), catalogHost, bundle.digest).read()
const order = graph => [...graph.definitions].sort((a,b) => a.use.localeCompare(b.use))
assert.deepEqual({...file, definitions: order(file)}, {...bundle.graph, definitions: order(bundle.graph)})
const bake = s => {
  assert.ok(s.valid && s.lastGoodDigest === s.digest)
  assert.ok(s.plan.steps.every(step => !step.reads.length && step.op !== 'imageMask'))
  return material.bakeMaterial(s.plan.surface, {width: 128, height: 128, extentM: s.catalog.extentM})
}
assert.deepEqual(bake(original).planes, bake(restored).planes)
console.log(original.digest, restored.digest, bundle.digest, bundle.definitions.length, bundle.host.length)
JS
```

이 사례에서는 의존성 순으로 정의가 정렬됐다. 패키지에 재질 정의 6개와 호스트 함수 판 19개가 남았다. 번들 식별자는 `195zmuz5b8a2dtfy9adoig`, 복원 그래프는 `01o7nsz4x8v1qegach61dv`였다. 정의 순서를 맞춰 비교한 파일 내용과 128² 베이크 네 배열은 각각 일치했다. 이 검사는 같은 호스트에서 실행했다.

## 4. 기존 회귀 시험

저장소 루트에서 Bash 또는 Zsh로 실행했다. CLI의 저장·검토, 그래프와 변위, 품질·근거·조건 행렬, 예제 카탈로그 및 측정기를 포함한 12개 파일, 61개 테스트가 모두 통과했다. 이 실행에는 브라우저, 실제 GPU 캡처와 전체 카탈로그 재채점이 포함되지 않는다.

```sh
node --import tsx --test \
  packages/cli/tests/material{,-catalog,-graph}.test.ts \
  packages/rendering/tests/material-{graph,displacement}.test.ts \
  packages/rendering/tests/procedural-research-{quality,evidence,benchmark}.test.ts \
  examples/rendering/materials/tool.test.ts \
  examples/rendering/materials/catalog/{art,library}.test.ts \
  docs/features/procedural-material/catalog/improvement/measurement.test.mjs
```
