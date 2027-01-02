---
id: patterns/material-composition
kind: pattern
parent: patterns
title: 재질 함수 추출과 구조 보존형 재합성
summary: 타입이 맞는 포트를 연결하고 공통 형상과 조건을 공유한다. 변경 전후에 어떤 출력이 영향을 받았는지 확인한다.
keywords: [texture library, texture.definitions, fallenStem, curledBlade, mossCushions, 천, 헤링본, 박리, 잔가지, material composition, material primitives, 함수 합성, 구조 보존, 재합성, 조건부 PBR, 경계, 미세 형상, edgeBand, fineSlope, respond, extract]
related: [guides/procedural-material, guides/spatial-analysis, guides/composable-learning, verification/material-reconstruction]
guideRefs: [rendering/material#graph, rendering/material#iterate]
tests: [packages/rendering/tests/material-graph.test.ts, tests/everlight-skill-material.test.mjs, tests/spatial-analysis/conditional/material.test.mjs]
---

## 이미 검산한 텍스처 함수 고르기

`@everlight/rendering/texture`는 선택해서 쓰는 선언 모음이다. 이름 끝에는 판 번호 `@1`을 포함한다. 표에서 먼저 필요한 포트를 찾은 뒤 범위와 단위는 실제 카탈로그로 확인한다.

| 원하는 구조 | 고를 함수 | 조합할 때 확인할 점 |
|---|---|---|
| 입자와 퇴적 | `clastSection`, `deposit`, `reliefSurface`, `steepness` | 입자 실루엣과 접촉부를 공유한다. 간격과 반지름을 구분하고 가장자리 높이와 가림을 확인한다. |
| 판재와 나뭇결 | `periodicChart`, `herringboneFrame`, `oakFigure`, `wornJoints`, `arcWear` | 판재의 국소 좌표에서 결 방향을 정한다. 격자만 보이는 시편으로 불필요한 가로·세로선을 먼저 찾는다. |
| 박막과 균열 | `weatherFields`, `brittleFilm`, `paintLoss` 또는 `warpedFlakes`, `exposureIslands`, `paintCracks`, `paintRelief`, `porousRoughness`, `porousOcclusion` | 박리 면적, 조각의 연결과 경계 돌출을 분리한다. 균열 마스크를 거칠기와 가림에 공유한다. |
| 원단과 봉제 | `denimYarn`, `sewnSeam`, `clothDetail`, `cottonVariation`, `stitchGuides`, `pressedCreases`, `rolledEdge`, `diagonalWeft`, `foldedSurface`, `washedCotton` | 원단의 미세 결만 원하면 `clothDetail@1.detail`을 쓴다. 봉제선까지의 거리로 영향 범위를 제한하고 높이·법선 불변을 확인한다. |
| 유기물 산포 | `loopChart`, `litterFrame`, `curledBlade`, `fallenStem`, `mossCushions`, `leafLitter` | 국소 좌표 `along`·`across`와 `id`를 공유한다. 가지의 피복 `cover`, 단면 `round`, 표면 무늬 `stripe`를 따로 연결한다. |

```sh
node --import tsx --input-type=module -e "
import * as texture from '@everlight/rendering/texture'
import * as material from '@everlight/rendering/material'
const definitions = texture.definitions('litterFrame@1', 'fallenStem@1')
const graph = material.createMaterialGraph({ functions: material.materialPrimitives, definitions })
console.log(texture.names, graph.catalog('fallenStem@1')[0].inputs)
"
```

등록한 정의는 `op: 'add'`에서 같은 `use`로 호출한다. 입력은 호출의 `options`, 반환값은 `{ ref: 호출이름, port: 출력이름 }`으로 연결한다. 점이 있는 입력과 출력 이름도 문자열 하나로 취급한다. 저장된 그래프를 열 때 `definitions` 옵션은 기존 배열을 대체하므로 기존 정의와 중복·버전 충돌을 확인한 뒤 명시적으로 합친다. 원래 호출에서 조정한 값과 입력 단위가 다른 재질에는 그대로 맞지 않을 수 있다.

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
