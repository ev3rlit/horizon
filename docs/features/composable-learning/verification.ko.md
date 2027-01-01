# Poly Haven 재질 그래프 검산

2027-01-01 · [첫 리뷰](review.ko.md) · [검산 당시 초안 §20](proposal-initial.ko.md#poly-haven) · [개정 제안서 §12](proposal.ko.md#poly-haven)

로컬 HEAD `d3a9ab0c`와 당시 작업 폴더에서 Node.js 22.16.0으로 실행했다. 카탈로그와 재질 코드는 저장소의 TypeScript 경로를 사용했다. 04B 재생에는 작업 폴더의 [검산 스크립트 · 02 작업본](../spatial-analysis/baseline.ko.md#L24) (`../composition-search/material-04b.mjs`)와 보관된 기록이 필요하다.

## 1. 현재 선언과 실행 결과

[카탈로그](../../../examples/rendering/materials/catalog/index.ts)의 Poly Haven 항목 878개를 읽었다. 608개에서 `pigmentGrain`과 `reliefGrain`이 모두 `field.detailBand@1`을 호출하고 `pores.amount`는 `reliefGrain`을 참조했다.

| 두 호출의 zone 참조 | normalDepthM 기본값이 양수 | 기본값이 0 | 합계 |
| --- | ---: | ---: | ---: |
| 같음 | 176 | 140 | 316 |
| 다름 | 266 | 26 | 292 |
| 합계 | 442 | 166 | 608 |

같은 그래프 안에서 참조 객체의 내용을 비교했다. 이 검사는 다른 그래프 사이의 함수 동등성이나 실제 픽셀 기여를 판정하지 않는다.

**다음 표는 CPU에서 원래 값과 달라진 법선 성분 수 / 높이 표본 수다.** 전체 타일을 128² 또는 1024² 격자로 지정해 중앙 32×32만 구웠다. 각 칸의 최댓값은 3,072 / 1,024다. 두 격자의 픽셀 간격과 잘라낸 영역의 물리 크기는 서로 다르다. 각 비교는 동일 격자 안에서 수행했다.

| 재질 | 격자 | 깊이를 0으로 | 호출 전개만 | 전개 후 안료 신호 공유 |
| --- | ---: | ---: | ---: | ---: |
| `concrete_debris` | 128 | 0 / 1,024 | 0 / 0 | 3,072 / 1,024 |
| `concrete_debris` | 1024 | 3,072 / 1,024 | 0 / 0 | 3,072 / 1,024 |
| `aerial_beach_03` | 128 | 3,072 / 1,024 | 0 / 0 | 3,072 / 1,024 |
| `aerial_beach_03` | 1024 | 3,072 / 1,024 | 0 / 0 | 3,072 / 1,024 |

- 모든 경우 밑색·거칠기·금속성 배열은 일치했다. 전개만 했을 때는 비교한 모든 채널이 같았다. 성분 수는 변화의 크기나 시각적 개선을 말해 주지 않는다.
- 두 재질에서 음수 깊이 편집은 명령 처리에 성공했지만 결과는 무효였고 이전 계획이 남았다. 원본 판본이 달라진 뒤 같은 편집을 제출하면 거절됐다. 공유형의 패키지 저장·복원과 편집 취소 후 1024 격자 중앙 표본은 각각 기대값과 일치했다.
- **탐색 연결 검사**에서는 공유형의 CPU 표본을 임시 정답으로 만들었다. 재질당 두 구조를 두 순서에서 총 네 번 평가했다. 양쪽 모두 `bestProxy.structure = shared`, `selected = null`이었다. 높이 기준과 조명 캡처가 없는 표본은 자기 자신과 비교해도 `incomplete`다. 이 실험에서는 사전에 지정한 두 구조 중 하나를 찾았다. 새 구조의 자동 발견이나 실제 스캔에 대한 정확도는 측정하지 않았다.

## 2. 재현 코드

저장소 루트에서 아래 블록을 실행한다. 에디터 상태나 카탈로그 파일을 변경하지 않는다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { isDeepStrictEqual as same } from 'node:util'
import * as material from '@everlight/rendering/material'
import * as catalog from './examples/rendering/materials/catalog/index.ts'

const ph = catalog.catalogEntries.filter(e => !e.family.startsWith('X'))
const counts = [0, 0, 0, 0]
for (const item of ph) {
  const root = catalog.openCatalogEntry(item.id).definitions.at(-1)
  if (!root.inputs.normalDepthM) continue
  const at = name => root.body.compose.find(c => c.options.as === name)
  const pigment = at('pigmentGrain'), relief = at('reliefGrain')
  assert.equal(pigment.use, 'field.detailBand@1')
  assert.equal(relief.use, pigment.use)
  assert.equal(at('pores').options.amount.ref, 'reliefGrain')
  const sharedZone = same(pigment.options.zone, relief.options.zone)
  counts[(sharedZone ? 0 : 2) + Number(root.inputs.normalDepthM.default === 0)]++
}
console.log(ph.length, counts)
assert.deepEqual([ph.length, ...counts], [878, 176, 140, 266, 26])

const depth = value => ({ op: 'set', as: 'material', input: 'normalDepthM', value })
const expand = { op: 'inline', as: 'material' }
const share = { op: 'connect', as: 'pores', input: 'amount',
  from: { ref: 'pigmentGrain', port: 'value' } }
const unwrap = result => {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
for (const id of ['concrete_debris', 'aerial_beach_03']) {
  const source = catalog.openCatalogEntry(id)
  const graph = material.createMaterialGraph({ ...catalog.catalogHost, source })
  const base = graph.read()
  const propose = commands => unwrap(graph.propose(commands, base.digest))
  const invalid = propose(depth(-1))
  assert.ok(!invalid.valid && invalid.plan === base.plan && invalid.digest !== invalid.lastGoodDigest)
  const extentM = base.catalog.extentM
  function sample(s, width) {
    assert.ok(s.valid && s.plan && s.lastGoodDigest === s.digest)
    assert.ok(s.plan.steps.every(step => !step.reads.length && step.op !== 'imageMask'))
    const tile = material.bakeMaterial(s.plan.surface, {
      width, height: width, extentM,
      region: { x: width / 2 - 16, y: width / 2 - 16, width: 32, height: 32 }
    })
    return material.materialSamples(tile, extentM.map(v => v * 32 / width))
  }
  const candidates = [propose(depth(0)), propose(expand), propose([expand, share])]
  for (const width of [128, 1024]) {
    const original = sample(base, width)
    const deltas = candidates.map((s, i) => {
      const c = sample(s, width)
      for (const key of ['color', 'roughness', 'metallic']) assert.deepEqual(original[key], c[key])
      if (i === 1) assert.deepEqual(original, c)
      const changed = k => original[k].reduce((n, x, j) => n + Number(x !== c[k][j]), 0)
      return [changed('normal'), changed('heightM')]
    })
    console.log(id, width, deltas)
    assert.equal(material.compareMaterial(original, original).status, 'incomplete')
  }
  const goal = sample(candidates[2], 1024)
  const search = await material.searchMaterials({
    sourceDigest: base.digest, structures: ['separate', 'shared'], seed: 7,
    parameters: {}, slotsPerOrder: 2
  }, trial => {
    const commands = trial.structure === 'shared' ? [expand, share] : [expand]
    const candidate = propose(commands)
    return { report: material.compareMaterial(goal, sample(candidate, 1024)),
      operations: candidate.plan.steps.length }
  })
  console.log(id, search.trials.length, search.evaluations, search.selected,
    search.bestProxy?.structure, search.trials.map(t => t.measurement?.report.diagnostics.angleQ))
  assert.equal(search.trials.length, 4)
  assert.equal(search.bestProxy?.structure, 'shared')
  assert.equal(search.selected, null)
  assert.ok(search.trials.every(t => t.reason === 'incomplete'))
  assert.equal(graph.read().digest, base.digest)
  const applied = unwrap(graph.apply([expand, share], base.digest))
  assert.ok(!graph.propose(depth(0), base.digest).ok)
  const pack = material.packMaterialGraph(graph.save(), catalog.catalogHost)
  const copy = material.restoreMaterialGraph(JSON.parse(JSON.stringify(pack)), catalog.catalogHost, pack.digest)
  assert.deepEqual(sample(copy.read(), 1024), sample(applied, 1024))
  assert.deepEqual(sample(unwrap(graph.undo()), 1024), sample(base, 1024))
}
JS
```

## 3. 이전 후보 재생과 기존 시험

```sh
node docs/features/composition-search/material-04b.mjs
node --import tsx --test \
  examples/rendering/materials/catalog/{art,library}.test.ts \
  packages/rendering/tests/{material-graph,procedural-research-search,procedural-research-quality,procedural-research-evidence}.test.ts \
  docs/features/procedural-material/catalog/microstructure/{combine,validation}.test.mjs
```

- **재생** — 5,460묶음에서 346묶음을 최종 비교에서 빼도 608개 선택이 모두 같았다. 선택 결과 중 273개는 128²·1K 모두 통과, 100개는 128² 미달·1K 통과, 39개는 128² 통과·1K 미달이었다. 나머지는 두 조건 모두 미달하거나 하나 이상 자료가 불완전했다. 과거에 이미 계산한 후보를 재판정했다. 다음 후보 생성에 쓰는 관측을 생략해도 된다는 근거는 없다.
- **기존 시험** — 8개 파일에서 36개 통과, 실패·건너뜀 0개. 그래프 편집·복원, 카탈로그, 참조 자료, 품질·탐색, 04B의 조합과 검증을 다뤘다.
- **미실행** — Poly Haven 원본 이미지 재취득과 새 대조 렌더링, 전체 1K 베이크, WebGPU·WebGL 2 실기, 블라인드 판정, 미사용 재질에 대한 학습 효과와 시간·메모리 개선 측정.
