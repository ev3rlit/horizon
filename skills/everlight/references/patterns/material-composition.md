---
id: patterns/material-composition
kind: pattern
parent: patterns
title: 재질 함수 추출과 구조 보존형 재합성
summary: 타입이 맞는 포트를 연결하고 공통 형상과 조건을 공유한다. 변경 전후에 어떤 출력이 영향을 받았는지 확인한다.
keywords: [material composition, material primitives, 함수 합성, 구조 보존, 재합성, 조건부 PBR, 경계, 미세 형상, edgeBand, fineSlope, respond, extract]
related: [guides/procedural-material, guides/spatial-analysis, guides/composable-learning, verification/material-reconstruction]
guideRefs: [rendering/material#graph, rendering/material#iterate]
tests: [packages/rendering/tests/material-graph.test.ts, tests/everlight-skill-material.test.mjs, tests/spatial-analysis/conditional/material.test.mjs]
---

## 호출과 정의 구분하기

`graph.compatible(as, input)`에서 연결할 수 있는 포트를 찾고 `graph.trace(as)`에서 의존하는 호출과 영향을 받는 호출을 확인한다. 한 출력을 여러 곳에서 읽으려면 같은 `{ ref, port }`를 연결한다. 여러 번 쓸 부분은 `extract`로 이름을 붙이고 바꿀 인자만 노출한다.

```sh
node --import tsx --input-type=module <<'JS'
import * as m from '@everlight/rendering/material'
import { sample } from './skills/everlight/scripts/material.mjs'
const { bundle } = sample()
const graph = m.createMaterialGraph({
  functions: m.materialPrimitives, palette: m.materialPalette, source: bundle.graph
})
console.log(graph.compatible('film', 'roughness'), graph.trace('level'))
const edit = graph.apply({
  op: 'extract', use: 'signalSource@1', as: 'generator', calls: ['signal'],
  inputs: { seed: { call: 'signal', input: 'seed', unit: 'seed', min: 0, max: 1000 } }
})
if (!edit.ok || !edit.value.valid) throw Error(JSON.stringify(edit.ok ? edit.value.issues : edit.error))
console.log(graph.catalog('signalSource@1')[0].inputs)
JS
```

여기서 `generator`는 한 호출이고 `signalSource@1`은 새 호출에서도 쓸 수 있는 정의다. `inline`으로 다시 펼칠 수 있다. 추출 전후 같은 격자에서 `graph.inspect`로 결과가 보존되는지 확인한다. 인자만 바꾸면 `set`, 참조를 바꾸면 `connect`를 쓴다. `propose`로 먼저 검사하고 같은 초안 판에서 `apply`한다.

## 수정할 물리량 고르기

| 유지할 것과 바꿀 것 | 확인할 연산과 한계 |
|---|---|
| 영역의 모양을 유지하고 가장자리 폭 변경 | `contourDistance@1`은 등치선까지의 거리를 국소 기울기로 근사한다. `edgeBand@1`의 `rangeM`으로 전이 폭을 정하고 `value`와 `outside`를 나눠 쓴다. 평탄한 곳의 거리 오차를 확인한다. |
| 높이를 유지하고 법선 세기 변경 | `scaleSlope@1`으로 표면 기울기와 미해상 분산을 조절한다. 형상 변위가 필요하면 높이 자체를 바꾼다. |
| 특정 부위에만 미세한 음영 추가 | `fineSlope@1`에 표면 `from`, 미세 `relief`, `depthM`, `mask`를 준다. 마스크 경계에 의도하지 않은 능선이 생기는지 확인한다. |
| 같은 영역에서 색과 거칠기 반응 조절 | `respond@1`에 공유 `mask`와 표면을 연결한다. 마스크 안팎의 색·거칠기 분포와 기울기에 따른 차이를 따로 확인한다. |

관측에서 선택한 조건과 생성에 쓰는 마스크의 의미를 대조한다. 원본을 분석용으로만 쓴다면 마스크도 생성 IR에서 다시 계산한다. [시각 검증](../verification/material-reconstruction.md)에서 실루엣과 음영을 분리해 확인한다.
